/**
 * The parts of npm run receipt that use the network: reading a receipt from tickerz.com, and three checks that need
 * more than the receipt holds. Each is tied to a hash the receipt's record is signed over, so what a server answers
 * is compared, never believed:
 *
 *   rule_text     the published rule hashes to the signed rule hash
 *   source_bytes  the response Tickerz kept behind a factory count hashes to the signed one and gives the count
 *   recount_now   the period, counted again from its source by the code that co-signs (oracle/)
 *
 * Run them only on a receipt verifyReceipt accepted.
 */
import { verifyReading } from "../oracle/src/lib/crawler/verifyReading";
import { INDICES } from "../oracle/src/lib/indices/registry";
import { canonicalHash } from "../oracle/src/lib/oracle/canonical";
import { recount } from "../oracle/src/lib/oracle/cosign";
import { PUBLIC_COSIGNED } from "../oracle/src/lib/oracle/coverage";
import { forecastStamps, holdsForecast, RECEIPT_SCHEMA, type Check, type FactoryReceipt, type ForecastReceipt, type PrintReceipt, type Receipt, type SignedForecast } from "./receipt";
import { sha256Hex } from "./seal";

const BASE = "https://tickerz.com";

async function get(path: string): Promise<Response> {
  const res = await fetch(`${BASE}${path}`, { headers: { "user-agent": "tickerz-open/receipt" }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${BASE}${path} answered ${res.status}`);
  return res;
}

/** An index's print receipt, as tickerz.com serves it. No period: the newest. */
export async function readPrint(ticker: string, period?: string): Promise<unknown> {
  const body = (await (await get(`/api/indices/${ticker.toLowerCase()}/receipt${period ? `?period=${period}` : ""}`)).json()) as { receipt?: unknown };
  return body.receipt;
}

type ServedSeal = NonNullable<Receipt["anchors"]["seal"]>;

/** The seal of `day`, or the newest, with the forecasts file it stamps. Null when it stamps none or either cannot be read: then nothing dates the forecast. */
async function readForecastSeal(day?: string): Promise<ServedSeal | null> {
  const seal = (await (await get(`/api/indices/proof${day ? `?day=${day}` : ""}`)).json()) as ServedSeal;
  if (!forecastStamps(seal.canonical_json).length) return null;
  const forecasts = await (await get(`/api/virgil/sealed?day=${seal.day}`)).text();
  return { day: seal.day, digest_sha256: seal.digest_sha256, canonical_json: seal.canonical_json, ots_proof_base64: seal.ots_proof_base64, bitcoin_height: seal.bitcoin_height, forecasts };
}

/**
 * The receipt of an index's forecast, built from the signed forecast as the format says. No day: the next forecast, with
 * the newest seal when that seal stamps this very forecast. With a day: the forecast that day's seal stamped, whatever
 * has come in since.
 */
export async function readForecast(ticker: string, day?: string): Promise<ForecastReceipt> {
  const { receipt: f, hash, signature, signature_pq } = (await (await get(`/api/virgil/receipt/${ticker.toLowerCase()}${day ? `?day=${day}` : ""}`)).json()) as SignedForecast;
  const found = day ? await readForecastSeal(day) : await readForecastSeal().catch(() => null);
  // The forecast is made anew each day, before that day's seal: until then the newest seal holds the one before it.
  const seal = found && (day || holdsForecast(found, f)) ? found : null;
  return {
    schema: RECEIPT_SCHEMA,
    kind: "forecast",
    subject: { ticker: f.ticker, period: f.period, cadence: f.period_kind },
    // The unit is not in the signed forecast: it is the index's own, from the registry.
    value: { scaled: f.output.p50, decimals: f.output.decimals, unit: INDICES.find((d) => d.ticker === f.ticker)?.unit[1] ?? "" },
    rule: { version: f.inputs.rule.version, hash: f.inputs.rule.hash },
    vintage: { status: "forecast", first_recorded: null, first_published: null, revisions: 0, corrects: null, finalizes: null },
    source: { reads: [], run_root: null, recount: null },
    proof: { virgil: { receipt: f, hash, signature, ...(signature_pq ? { signature_pq } : {}) } },
    anchors: { seal, factory_close: null },
  };
}

type ServedClose = FactoryReceipt["proof"]["factory"] & { run: { root: string | null } | null; digest_sha256: string; opentimestamps: string | null; bitcoin_height: number | null };

/** The receipt of one found series' count (its symbol or dataset id) in the close of `day`, or the newest close. */
export async function readFactoryCount(series: string, day?: string): Promise<FactoryReceipt> {
  const q = new URLSearchParams({ series, ...(day ? { day } : {}) });
  const c = (await (await get(`/api/crawler/close?${q}`)).json()) as ServedClose;
  return {
    schema: RECEIPT_SCHEMA,
    kind: "factory_count",
    subject: { ticker: c.leaf.code ?? c.leaf.id, period: c.leaf.period, cadence: "day" },
    value: { scaled: String(c.leaf.value), decimals: 0, unit: "rows" },
    rule: { version: 1, hash: c.leaf.rule_sha256 },
    vintage: { status: "counted", first_recorded: null, first_published: null, revisions: 0, corrects: null, finalizes: null },
    source: { reads: [], run_root: c.run?.root ?? null, recount: c.leaf.recount },
    proof: { factory: { canonical: c.canonical, pq: c.pq, leaf: c.leaf, proof: c.proof } },
    anchors: { seal: null, factory_close: { digest_sha256: c.digest_sha256, opentimestamps: c.opentimestamps, bitcoin_height: c.bitcoin_height } },
  };
}

const answer = (id: string, ok: boolean, yes: string, no: string): Check => ({ id, status: ok ? "pass" : "fail", detail: ok ? yes : no });
const skipped = (id: string, detail: string): Check => ({ id, status: "skip", detail });
const reason = (e: unknown) => (e instanceof Error ? e.message : "no answer");

/** The rule in words, once its text hashes to the signed hash. */
export async function checkRuleText(r: Receipt): Promise<Check> {
  const id = "rule_text";
  const differs = "the published rule does not hash to the signed rule hash";
  if (r.kind === "factory_count") {
    const { rule } = r.proof.factory.leaf;
    return rule === undefined ? skipped(id, "this close carries the rule's hash and not its text") : answer(id, sha256Hex(rule) === r.rule.hash, `the signed rule: ${rule}`, differs);
  }
  try {
    const { current } = (await (await get(`/api/indices/${encodeURIComponent(r.subject.ticker.toLowerCase())}/rule`)).json()) as { current: { version: number; counts: string } };
    if (current.version !== r.rule.version) return skipped(id, `the published rule is version ${current.version}, and this was counted under version ${r.rule.version}`);
    return answer(id, canonicalHash(current) === r.rule.hash, `the signed rule: ${current.counts}`, differs);
  } catch (e) {
    return skipped(id, `the published rule could not be read (${reason(e)})`);
  }
}

/** Whether the publisher's response, as Tickerz kept it, hashes to the signed hash and gives the count. */
export async function checkSourceBytes(r: FactoryReceipt): Promise<Check> {
  const id = "source_bytes";
  const { factory } = r.proof;
  const { leaf } = factory;
  if (!leaf.source) return skipped(id, "the signed count names no source response");
  if (!/^[0-9a-f]{64}$/.test(leaf.source.sha256)) return answer(id, false, "", "the signed source hash is not a SHA-256");
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await (await get(`/api/crawler/source/${leaf.source.sha256}`)).arrayBuffer());
  } catch (e) {
    return skipped(id, `the source response could not be read (${reason(e)})`);
  }
  const stamp = r.anchors.factory_close;
  const v = await verifyReading({ schema: "", day: "", series_root: "", digest_sha256: "", canonical: factory.canonical, pq: null, opentimestamps: stamp?.opentimestamps ?? null, bitcoin_height: null, leaf, proof: factory.proof }, bytes);
  const bad = v.checks.find((c) => ["source_bytes", "source_url", "extract"].includes(c.link) && c.status !== "pass");
  return answer(id, !bad, `the response Tickerz kept from ${leaf.domain}, read ${leaf.source.fetched_at}, hashes to the signed one and gives this count`, bad?.detail ?? "");
}

/**
 * The period counted again from its source, now. Another count does not show the receipt was altered: many sources
 * revise their numbers after they are first published. So a difference is "differs", apart from a refusal.
 */
export async function recountNow(r: PrintReceipt, solanaRpc = process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com"): Promise<{ check: Check; differs: boolean }> {
  const id = "recount_now";
  const { ticker } = r.subject;
  if (!PUBLIC_COSIGNED.includes(ticker)) return { check: skipped(id, `$${ticker} is not recounted in public`), differs: false };
  const c = await recount(r.proof.envelope.report, { solanaRpc }).catch((e: unknown) => ({ value: null, how: "", error: reason(e) }));
  if (c.value === null) return { check: skipped(id, `the source gave no count now (${c.error ?? "no answer"})`), differs: false };
  if (c.value === r.value.scaled) return { check: answer(id, true, `the same number from ${c.how}`, ""), differs: false };
  const now = (Number(c.value) / 10 ** r.value.decimals).toLocaleString("en-US", { maximumFractionDigits: r.value.decimals });
  return { check: skipped(id, `the source now gives ${now} ${r.value.unit}: it may have been revised since (${c.how})`), differs: true };
}
