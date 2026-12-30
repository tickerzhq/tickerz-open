/**
 * The public recount, run by Tickerz with its own recount key. It runs outside Tickerz's servers (a GitHub Actions job in the public tickerz-open repo,
 * with its own key in that repo's secrets: TICKERZ_COSIGNER_KEY), fetches each new signed report, counts the period
 * again from the public source with the code in recount.ts, and co-signs the report hash only when it gets exactly the
 * signed value. A different count is written down as a dispute when the recount ran in time, and as a late recount
 * when it ran past the limit on a source that moves (late.ts). Either keeps the print provisional.
 *
 * The co-signer's public address goes in ORACLE_COSIGNERS on the Tickerz side and in /.well-known/tickerz-signer.json.
 */
import { isMisread } from "../indices/misreads";
import { indexByTicker, withdrawnOf } from "../indices/registry";
import { scaled } from "./canonical";
import { blsValue, BLS_FLAT_FILE, readBlsFlatFile, readBlsSeries, readDolClaims, readPeriod, recountSolanaDay } from "./recount";
import { RECOUNT } from "./coverage";
import { decideRecount, lateRecount, recountIsLate, type LateRecount } from "./late";
import { compareParts, partsOk, type Parts, type RowsCompared } from "./parts";
import { renewalOf } from "./renew";
import { ruleHash, signedRule } from "./rules";
import { periodStartOf } from "./solanaFeed";
import { cosign, DISPUTE_WINDOW_MS, recountIsOf, verifyEnvelope, verifySigned, COSIGN_PREFIX, type ReportEnvelope, type Signed, type Renewal } from "./report";

/** `parts`: the rows the recount read, when the index is a sum or an average of named rows (parts.ts; $LAYOFFS, $MODBOT). */
export type RecountResult = { value: string | null; how: string; error?: string; parts?: Parts };

/**
 * Count a report's period again from its public source: the Solana signature counts, the BLS series, the Labor
 * Department claims file, and every index of the generic path (coverage.ts RECOUNT) through readPeriod.
 */
export async function recount(r: ReportEnvelope["report"], opts: { solanaRpc?: string; solanaHeaders?: Record<string, string>; solanaStopAt?: number; fetchImpl?: typeof fetch; now?: number } = {}): Promise<RecountResult> {
  const def = indexByTicker(r.ticker);
  if (!def) return { value: null, how: "unknown_ticker", error: "unknown_ticker" };
  const f = def.fetch;
  if (f.kind === "solana_sigs") {
    if (!opts.solanaRpc) return { value: null, how: "solana", error: "no_rpc" };
    const read = await recountSolanaDay(opts.solanaRpc, f.account, r.period, { fetchImpl: opts.fetchImpl, headers: opts.solanaHeaders, now: opts.now, stopAt: opts.solanaStopAt });
    return { value: read.value == null ? null : scaled(read.value, r.decimals), how: `getSignaturesForAddress ${f.account}, ${read.rows} rows`, error: read.error };
  }
  if (f.kind === "bls") {
    const month = r.period.slice(0, 7);
    const year = Number(month.slice(0, 4));
    const bls = await readBlsSeries(f.series, { fetchImpl: opts.fetchImpl, startyear: year - 1, endyear: year });
    let v = blsValue(bls.levels, month, f.transform);
    let how = `BLS API v1 ${f.series}`;
    if (v == null && BLS_FLAT_FILE[f.series]) {
      // The keyless BLS API allows 25 queries a day per address; the Bureau's flat file has no cap.
      const flat = await readBlsFlatFile(f.series, { fetchImpl: opts.fetchImpl, fromYear: year - 1 });
      v = blsValue(flat.levels, month, f.transform);
      how = `BLS flat file ${f.series}`;
    }
    return { value: v == null ? null : scaled(v, r.decimals), how, error: v == null ? bls.error ?? "month_missing" : undefined };
  }
  if (f.kind === "dol_claims") {
    const since = new Date(Date.parse(`${r.period}T00:00:00Z`) - 70 * 864e5).toISOString().slice(0, 10);
    const dol = await readDolClaims({ fetchImpl: opts.fetchImpl, since });
    const v = dol.weeks.get(r.period);
    const parts = v == null ? null : dol.parts(r.period);
    return { value: v == null ? null : scaled(v, r.decimals), how: "Labor Department ar539.csv, initial claims summed over the states", error: v == null ? dol.error ?? "week_missing" : undefined, ...(parts ? { parts } : {}) };
  }
  if (r.ticker in RECOUNT) {
    const read = await readPeriod(def, r.period, { now: opts.now ?? Date.now(), fetchImpl: opts.fetchImpl });
    return { value: read.value == null ? null : scaled(read.value, r.decimals), how: `${def.source.name}, read again (${f.kind})`, error: read.error, ...(read.parts ? { parts: read.parts } : {}) };
  }
  return { value: null, how: f.kind, error: "recount_not_supported" };
}

export type CosignOutcome =
  | { status: "cosigned"; cosignature: Signed; how: string }
  | { status: "dispute"; recounted: string | null; signed: string; how: string; error?: string; rows?: RowsCompared }
  | { status: "late"; file: LateRecount & { rows?: RowsCompared } }
  | { status: "rejected"; reason: string };

/**
 * Verify the envelope and that the report is the published rule's (offRule), recount, and co-sign only on an exact match. Another count is a dispute when the recount is in
 * time, and a late recount when it is not (late.ts decideRecount). `earlier` is this recount's own file for the report
 * that this one signs again under a new key (renew.ts), when it has one. Either one names the rows that differ when the
 * recount read rows (rowsCompared).
 */
export async function recountAndCosign(env: ReportEnvelope, secret: string, opts: Parameters<typeof recount>[1] & { publisher?: string; earlier?: CountFile | null; renewals?: readonly Renewal[] } = {}): Promise<CosignOutcome> {
  const v = verifyEnvelope(env, { publisher: opts.publisher });
  if (!v.ok) return { status: "rejected", reason: v.reason ?? "invalid" };
  // A final report is signed by cosignFinal alone, which has its own conditions.
  const off = env.report.status === "provisional" ? offRule(env.report) : "not_provisional";
  if (off) return { status: "rejected", reason: off };
  // The publisher's key was replaced and the number signed again. This recount already counted it, and only the key and the
  // date differ: the hash says so. Its source may have moved on, so counting again could refuse a number that was right.
  const e = opts.earlier, was = renewalOf(env.report, opts.renewals);
  if (e && was?.hash === e.report_hash) {
    const mine = cosign(env.hash, secret);
    if (e.by === mine.by && verifySigned(e.report_hash, e, COSIGN_PREFIX)) return { status: "cosigned", cosignature: mine, how: `the number this recount signed on ${e.at.slice(0, 10)}, under the publisher's new key` };
  }
  const r = await recount(env.report, opts);
  // The time is read after the count: a Solana day can take minutes, and the file states when the source was read.
  const now = opts.now ?? Date.now();
  // A number signed again has a new date, but its source was read when the old key signed it: the limit counts from then.
  const read = was ? { ...env.report, published_at: was.published_at } : env.report;
  const decision = decideRecount(r.value, env.report.value, recountIsLate(read, now));
  if (decision === "cosigned") return { status: "cosigned", cosignature: cosign(env.hash, secret), how: r.how };
  const rows = rowsCompared(env.report, r);
  if (decision === "late") return { status: "late", file: { ...lateRecount(env.hash, read, env.report.value, r.value as string, r.how, now), ...(rows ? { rows } : {}) } };
  return { status: "dispute", recounted: r.value, signed: env.report.value, how: r.how, error: r.error, ...(rows ? { rows } : {}) };
}

/**
 * The rows a different count is settled by: the recount's own rows, and the ones that differ from the rows the report
 * signed. The signed rows are the read's that gave the signed value (checked again here, so a malformed report gives no
 * comparison, never a wrong one). Undefined when the recount read no rows.
 */
export function rowsCompared(report: ReportEnvelope["report"], r: RecountResult): RowsCompared | undefined {
  if (!r.parts || r.value == null || !partsOk(r.parts, r.value)) return undefined;
  const signed = report.sources.map((s) => s.parts).find((p) => partsOk(p, report.value));
  return compareParts(signed, r.parts);
}

/** What the recount wrote when it co-signed a provisional report (cosigns/<report hash>.json). No publisher: the first one (FIRST_PUBLISHER). */
export type CountFile = Signed & { publisher?: string; report_hash: string; ticker: string; period: string; value: string; at: string };
/** What it writes when it signs the final report too (finals/<report hash>.json). */
export type FinalFile = Signed & { publisher?: string; report_hash: string; finalizes: string; ticker: string; period: string; value: string; at: string };

/**
 * Whether the report starts where its period does, and names the period in its one spelling. "2026-11" and "2026-11-01"
 * start together, and under two names one period could get two signatures. A period that cannot be read has no start.
 */
function startsItsPeriod(r: ReportEnvelope["report"]): boolean {
  try {
    const named = new Date((r.period_start + (r.cadence === "week" ? 6 * 86_400 : 0)) * 1000).toISOString();
    return r.period === named.slice(0, r.cadence === "hour" ? 13 : 10) && r.period_start === periodStartOf(r.period, r.cadence);
  } catch { return false; }
}

/**
 * Why a report is not the index's published rule applied to its period, or null when it is. An equal count says the
 * amount is right, not what it is an amount of: a report can carry the right digits under another unit or rule.
 */
export function offRule(r: ReportEnvelope["report"]): string | null {
  if (!startsItsPeriod(r)) return "not_the_start_of_the_period";
  const def = indexByTicker(r.ticker), rule = def ? signedRule(def, r.period, r.rule.version) : null;
  if (!rule || ruleHash(rule) !== r.rule.hash) return "not_the_rule_published_here";
  return rule.cadence !== r.cadence || rule.unit !== r.unit || rule.decimals !== r.decimals || rule.settleable !== r.settleable ? "not_what_the_rule_says" : null;
}

/**
 * The recount's signature on a final report itself. A co-signature on the provisional report says the count agreed on
 * that day. It cannot say which final report is the real one: whoever holds the publisher's key can sign another final
 * for the same provisional, one that was corrected or withdrawn since. This signature says it. The recount gives one a
 * period under each publisher's key, only for a number it counted itself in an earlier run, once the dispute time has passed, with the period's
 * own dates and the index's own rule. Returns the reason when it does not sign.
 *
 * @param counted this recount's own file for the provisional report, read back from the public repo
 * @param opts.disputed whether the recount has a dispute or a late recount on file for that report
 */
export function cosignFinal(env: ReportEnvelope, counted: CountFile | null, secret: string, opts: { now: number; disputed?: boolean; publisher?: string }): { ok: true; file: FinalFile } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  const r = env.report, v = verifyEnvelope(env, { publisher: opts.publisher });
  if (!v.ok) return no(v.reason ?? "invalid");
  if (r.status !== "final" || !r.finalizes) return no("not_final");
  if (!recountIsOf(env) || !env.provisional_at) return no("not_the_number_it_finalizes");
  const signed = cosign(env.hash, secret);
  if (!counted || counted.report_hash !== r.finalizes || counted.by !== signed.by || !verifySigned(r.finalizes, counted, COSIGN_PREFIX)) return no("not_counted_here");
  // A run finds the periods it has signed by the count's own words, so those have to be the report's.
  if (counted.ticker !== r.ticker || counted.period !== r.period || counted.value !== r.value) return no("not_counted_here");
  if (opts.disputed) return no("disputed");
  if (isMisread(r.ticker, r.period, Number(r.value) / 10 ** r.decimals)) return no("misread");
  if (withdrawnOf(r.ticker).some((w) => w.period === r.period)) return no("withdrawn");
  const at = Date.parse(r.published_at), first = Date.parse(env.provisional_at);
  if (!(at <= opts.now)) return no("signed_later_than_now");
  if (!(at - first >= DISPUTE_WINDOW_MS[r.cadence])) return no("dispute_time_not_over");
  const off = offRule(r);
  if (off) return no(off);
  return { ok: true, file: { report_hash: env.hash, finalizes: r.finalizes, ticker: r.ticker, period: r.period, value: r.value, publisher: r.publisher, ...signed, at: new Date(opts.now).toISOString() } };
}
