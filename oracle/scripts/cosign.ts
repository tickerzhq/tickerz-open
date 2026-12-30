/**
 * The independent recount, as run by the public tickerz-open repo (oracle/tickerz-open/cosign.yml, copied there as
 * oracle/scripts/cosign.ts by scripts/oracle/open-sync.mts). It reads the list of signed numbers once
 * (/api/oracle/signed), and for each one still waiting for its recount, on an index the Oracle signs (coverage.ts), it
 * fetches the signed report, checks the publisher's signature, counts the period again from the public source, and
 * when the count is exactly the signed value writes a co-signature to cosigns/<report hash>.json. A different count is
 * written to disputes/<report hash>.json when the recount ran in time, and to late/<report hash>.json when it ran past
 * the limit on a source that moves (src/lib/oracle/late.ts): a late read measures the source's later state, not the
 * number at signing. Either keeps the print provisional. Tickerz reads cosigns/ from the public repo
 * (src/lib/oracle/run.ts).
 *
 * Once a number it co-signed is final, it signs the final report too, one a period, in finals/<report hash>.json
 * (cosign.ts cosignFinal): that signature says which final report is the real one.
 *
 *   TICKERZ_COSIGNER_KEY=<solana-keygen JSON or base58> [SOLANA_RPC_URL=<Helius or dRPC URL>] \
 *     npx tsx scripts/oracle/cosign.ts --out <dir> [--base https://tickerz.com]
 *
 * The key never prints. A report already co-signed or disputed is skipped. One read of the list, then each waiting
 * report and each signed index's newest report not in the list, one at a time with a pause: tickerz.com is never swept.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cosignFinal, recountAndCosign, type CountFile, type FinalFile } from "../src/lib/oracle/cosign";
import { CHAIN_LOOKBACK_DAYS, chainInReach, RECOUNTED } from "../src/lib/oracle/coverage";
import { indexByTicker } from "../src/lib/indices/registry";
import type { ReportEnvelope } from "../src/lib/oracle/report";
import { shuffled, turn } from "../src/lib/oracle/turn";

const arg = (n: string, d?: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const out = arg("out", ".")!;
const base = arg("base", "https://tickerz.com")!;
const UA = { "user-agent": "tickerz-open/cosign" };

/**
 * Report URLs in the list are relative to the site ("/api/indices/..."), or absolute.
 */
const abs = (u: string) => (u.startsWith("/") ? `${base}${u}` : u);

/**
 * After this long, no further Solana day is started: the job is stopped at 20 minutes (cosign.yml), and a stopped job
 * commits nothing. The days left wait for the next run, which starts with the oldest.
 */
const CHAIN_BUDGET_MS = 10 * 60_000;
/** And a day already started is given up here, with no count, so the files of the run are still committed. */
const CHAIN_STOP_MS = 15 * 60_000;
/** Whether a report is left for the next run: a Solana day once the budget is spent. The others are quick and go on. */
export const leftForNextRun = (t: string, elapsedMs: number) => isChain(t) && elapsedMs > CHAIN_BUDGET_MS;

export type Waiting = { t: string; period: string; url: string };
export type SignedNumber = { ticker: string; period: string; recount_status: string; report_url: string | null };

const isChain = (t: string) => indexByTicker(t)?.fetch.kind === "solana_sigs";

/** The folders the job writes: a co-signature, a dispute, or a late recount, one file per report hash. */
export const RECOUNT_DIRS = ["cosigns", "disputes", "late"] as const;

/** "TICKER|period" of every number with a co-signature, a dispute or a late recount on file. */
export function handled(out: string): Set<string> {
  const files = RECOUNT_DIRS.filter((d) => existsSync(path.join(out, d))).flatMap((d) => readdirSync(path.join(out, d)).filter((f) => f.endsWith(".json")).map((f) => path.join(out, d, f)));
  return new Set(files.map((f) => JSON.parse(readFileSync(f, "utf8")) as { ticker: string; period: string }).map((x) => `${x.ticker}|${x.period}`));
}

/** The rows that differ, for the job log: ", rows that differ: CA TX" or nothing when the report signed no rows. */
export const rowsLine = (rows?: { differ: { key: string }[] | null }) => (rows?.differ?.length ? `, rows that differ: ${rows.differ.map((d) => d.key).join(" ")}` : "");

/** A pause between reads of tickerz.com: one request at a time, never a burst. */
const PAUSE_MS = 300;

/** The signed numbers still waiting for a recount (recount_status "signed": provisional, not co-signed, not disputed). */
async function waiting(now: number): Promise<Waiting[]> {
  const r = await fetch(`${base}/api/oracle/signed?limit=200`, { headers: UA, signal: AbortSignal.timeout(30_000) });
  if (r.status !== 200) throw new Error(`/api/oracle/signed answered ${r.status}`);
  const j = (await r.json()) as { numbers?: SignedNumber[] };
  return pickReports(j.numbers ?? [], handled(out), now);
}

/** The reports to look at, in order, from the list of signed numbers and the numbers that already have a file. */
export function pickReports(numbers: readonly SignedNumber[], done: ReadonlySet<string>, now: number): Waiting[] {
  const list: Waiting[] = [];
  const listed = new Set(numbers.map((n) => `${n.ticker}|${n.period}`));
  for (const n of numbers) {
    if (n.recount_status !== "signed" || !n.report_url || !RECOUNTED.includes(n.ticker)) continue;
    if (isChain(n.ticker) && !chainInReach(n.period, now)) continue;
    list.push({ t: n.ticker, period: n.period, url: abs(n.report_url) });
  }
  // The list holds the newest 200 numbers only, so a report left provisional behind many newer ones would drop out of
  // it. Each signed index's newest report is asked for too, one at a time; one that is not provisional is skipped below.
  const seen = new Set(list.map((w) => w.t));
  for (const t of RECOUNTED) if (!seen.has(t)) list.push({ t, period: "newest", url: `${base}/api/indices/${t.toLowerCase()}/report` });
  // The same list can end before the Solana reach does. Each day in reach that it does not hold and that has no file
  // here is asked for by its period; a day never signed answers 404.
  for (const t of RECOUNTED.filter(isChain)) {
    for (let back = CHAIN_LOOKBACK_DAYS; back >= 1; back--) {
      const period = new Date(now - back * 864e5).toISOString().slice(0, 10);
      if (!chainInReach(period, now) || listed.has(`${t}|${period}`) || done.has(`${t}|${period}`)) continue;
      list.push({ t, period, url: `${base}/api/indices/${t.toLowerCase()}/report?period=${period}` });
    }
  }
  // Solana days last, oldest first: they are the slow ones, and the oldest is the first to leave the reach.
  return [...list.filter((w) => !isChain(w.t)), ...list.filter((w) => isChain(w.t)).sort((a, b) => (a.period < b.period ? -1 : 1))];
}

/** Where the recount's signatures on final reports go, one file per report hash. */
export const FINALS_DIR = "finals";
/** Final reports asked for in one run, one at a time: the newest counts, and each older one once a week on its own day. */
const FINALS_NEWEST = 50, FINALS_WITHIN_DAYS = 7;
/** Each is given up after this long, and all of them after five minutes, so the counting still has its time. The newest fit in that even when none answers. */
const FINAL_WAIT_MS = 5_000, FINALS_BUDGET_MS = 5 * 60_000;
/** A number counted this long ago that never became final (replaced, withdrawn) is no longer asked for. */
const FINAL_WITHIN_MS = 120 * 864e5;

/** The numbers this recount co-signed whose period has no signed final report yet: the newest counts first, then the older ones whose day it is, in another order each day. */
export function owedFinals(out: string, now: number): CountFile[] {
  const read = <T>(dir: string): T[] => (existsSync(path.join(out, dir)) ? readdirSync(path.join(out, dir)).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(path.join(out, dir, f), "utf8")) as T) : []);
  const done = new Set(read<FinalFile>(FINALS_DIR).map((f) => `${f.ticker}|${f.period}`));
  const owed = read<CountFile>("cosigns").filter((c) => !done.has(`${c.ticker}|${c.period}`) && now - Date.parse(c.at) < FINAL_WITHIN_MS)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || (a.report_hash < b.report_hash ? -1 : 1));
  const day = Math.floor(now / 864e5), mine = turn(owed, day, FINALS_NEWEST, FINALS_WITHIN_DAYS, (c) => c.report_hash);
  return [...mine.slice(0, FINALS_NEWEST), ...shuffled(mine.slice(FINALS_NEWEST), day, (c) => c.report_hash)];
}

/** Signs each final report it owes (cosignFinal). `get` reads the period's newest report, null when there is none. None is started after `until`. */
export async function signFinals(out: string, secret: string, now: number, get: (c: CountFile) => Promise<ReportEnvelope | null>, log: (line: string) => void, publisher?: string, until = Infinity): Promise<number> {
  mkdirSync(path.join(out, FINALS_DIR), { recursive: true });
  const taken = new Set<string>();
  let n = 0, left = 0;
  for (const c of owedFinals(out, now)) {
    if (Date.now() > until) { left++; continue; }
    // One report that cannot be read, or is not one at all, is that report's: the run goes on, and the next run asks again.
    try {
      const env = await get(c);
      if (env?.report?.status !== "final" || taken.has(`${c.ticker}|${c.period}`)) continue;
      const disputed = ["disputes", "late"].some((d) => existsSync(path.join(out, d, `${c.report_hash}.json`)));
      const r = cosignFinal(env, c, secret, { now, disputed, publisher });
      if (!r.ok) { log(`${c.ticker} ${c.period}: final report not signed (${r.reason})`); continue; }
      writeFileSync(path.join(out, FINALS_DIR, `${env.hash}.json`), JSON.stringify(r.file, null, 2) + "\n");
      taken.add(`${c.ticker}|${c.period}`);
      n++;
    } catch (e) {
      log(`${c.ticker} ${c.period}: final report not read (${e instanceof Error ? e.message.slice(0, 80) : "failed"})`);
    }
  }
  log(`${n} final reports signed${left ? `, ${left} not asked for, out of time` : ""}`);
  return n;
}

async function main() {
  const secret = process.env.TICKERZ_COSIGNER_KEY;
  if (!secret) throw new Error("TICKERZ_COSIGNER_KEY is not set");
  const rpc = process.env.SOLANA_RPC_URL;
  for (const d of RECOUNT_DIRS) mkdirSync(path.join(out, d), { recursive: true });
  const started = Date.now();
  // First, from the counts of earlier runs: a number is never counted and called final in the same run.
  await signFinals(out, secret, started, async (c) => {
    await new Promise((done) => setTimeout(done, PAUSE_MS));
    const r = await fetch(`${base}/api/indices/${c.ticker.toLowerCase()}/report?period=${encodeURIComponent(c.period)}`, { headers: UA, signal: AbortSignal.timeout(FINAL_WAIT_MS) });
    return r.status === 200 ? ((await r.json()) as ReportEnvelope) : null;
  }, console.log, undefined, started + FINALS_BUDGET_MS);
  const list = await waiting(started);
  console.log(`${list.length} reports to look at`);
  for (const { t, period, url } of list) {
    if (leftForNextRun(t, Date.now() - started)) { console.log(`${t} ${period}: left for the next run, out of time`); continue; }
    await new Promise((done) => setTimeout(done, PAUSE_MS));
    const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30_000) });
    if (r.status !== 200) { if (r.status !== 404) console.log(`${t}: no report (${r.status})`); continue; }
    const env = (await r.json()) as ReportEnvelope;
    // The list is not signed, the report is: one filed under another name would be counted, and kept, as that other number.
    if (env.report.ticker !== t || (period !== "newest" && env.report.period !== period)) { console.log(`${t} ${period}: the report is of ${env.report.ticker} ${env.report.period}, left alone`); continue; }
    if (env.report.status !== "provisional") { console.log(`${t} ${env.report.period}: ${env.report.status}, nothing to co-sign`); continue; }
    // A number signed from the record (the daily seal, not a read of the source) is never recounted or co-signed: it
    // stands as first published, and a later revision at the source is no dispute of it.
    if (env.report.agreement === "record") { console.log(`${t} ${env.report.period}: signed from the record, not recounted`); continue; }
    const done = RECOUNT_DIRS.some((d) => existsSync(path.join(out, d, `${env.hash}.json`)));
    if (done) { console.log(`${t} ${env.report.period}: already handled`); continue; }
    // One index's failure is that index's: the run goes on to the next.
    const res = await recountAndCosign(env, secret, { solanaRpc: rpc, solanaStopAt: started + CHAIN_STOP_MS }).catch((e) => ({ status: "dispute" as const, recounted: null, signed: env.report.value, how: "error", error: String(e).slice(0, 80) }));
    if (res.status === "cosigned") {
      writeFileSync(path.join(out, "cosigns", `${env.hash}.json`), JSON.stringify({ report_hash: env.hash, ticker: t, period: env.report.period, value: env.report.value, ...res.cosignature, how: res.how, at: new Date().toISOString() }, null, 2) + "\n");
      console.log(`${t} ${env.report.period}: co-signed ${env.report.value}`);
    } else if (res.status === "late") {
      // Read past the limit, and the source gives another number now. Both numbers and both times are written down; it
      // is not a dispute, because it does not say what the source held when the number was signed.
      writeFileSync(path.join(out, "late", `${env.hash}.json`), JSON.stringify(res.file, null, 2) + "\n");
      console.log(`${t} ${env.report.period}: LATE signed ${res.file.signed}, source now ${res.file.recounted}, ${res.file.hours_after_signing}h after signing${rowsLine(res.file.rows)}`);
    } else if (res.status === "dispute" && res.recounted == null) {
      // A read that could not finish (the page cap, a node whose history ends inside the day) is not
      // a different count. It writes nothing, so the report stays provisional and a later run can try again; a dispute
      // is only ever a recount that finished and got another number.
      console.log(`${t} ${env.report.period}: could not recount (${res.error ?? "no count"}), left for a later run`);
    } else if (res.status === "dispute") {
      writeFileSync(path.join(out, "disputes", `${env.hash}.json`), JSON.stringify({ report_hash: env.hash, ticker: t, period: env.report.period, signed: res.signed, recounted: res.recounted, how: res.how, error: res.error ?? null, at: new Date().toISOString(), ...(res.rows ? { rows: res.rows } : {}) }, null, 2) + "\n");
      console.log(`${t} ${env.report.period}: DISPUTE signed ${res.signed}, recounted ${res.recounted}${rowsLine(res.rows)}`);
    } else {
      console.log(`${t} ${env.report.period}: rejected (${res.reason})`);
    }
  }
}

// Run as a script only: cosignPick.test.ts imports the selection above.
if (path.basename(process.argv[1] ?? "") === "cosign.ts") main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
