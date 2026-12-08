/**
 * The independent recount, as run by the public tickerz-open repo (oracle/tickerz-open/cosign.yml, copied there as
 * oracle/scripts/cosign.ts by scripts/oracle/open-sync.mts). It reads the list of signed numbers once
 * (/api/oracle/signed), and for each one still waiting for its recount, on an index the Oracle signs (coverage.ts), it
 * fetches the signed report, checks the publisher's signature, counts the period again from the public source, and
 * when the count is exactly the signed value writes a co-signature to cosigns/<report hash>.json. A different count is
 * written to disputes/<report hash>.json, which keeps the print provisional. Tickerz reads cosigns/ from the public repo
 * (src/lib/oracle/run.ts).
 *
 *   TICKERZ_COSIGNER_KEY=<solana-keygen JSON or base58> [SOLANA_RPC_URL=<Helius or dRPC URL>] \
 *     npx tsx scripts/oracle/cosign.ts --out <dir> [--base https://tickerz.com]
 *
 * The key never prints. A report already co-signed or disputed is skipped. One read of the list, then each waiting
 * report and each signed index's newest report not in the list, one at a time with a pause: tickerz.com is never swept.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { recountAndCosign } from "../src/lib/oracle/cosign";
import { RECOUNTED } from "../src/lib/oracle/coverage";
import { indexByTicker } from "../src/lib/indices/registry";
import type { ReportEnvelope } from "../src/lib/oracle/report";

const arg = (n: string, d?: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const out = arg("out", ".")!;
const base = arg("base", "https://tickerz.com")!;
const UA = { "user-agent": "tickerz-open/cosign" };

/**
 * Report URLs in the list are relative to the site ("/api/indices/..."), or absolute.
 */
const abs = (u: string) => (u.startsWith("/") ? `${base}${u}` : u);

/**
 * A Solana day further back than this is not recounted: about seven days of $MINTS signatures fit under the recount's
 * page cap, paging back from now (Nov 2026). Its report stays provisional; nothing else is held by age.
 */
const CHAIN_LOOKBACK_DAYS = 7;

type Waiting = { t: string; period: string; url: string };

/** A pause between reads of tickerz.com: one request at a time, never a burst. */
const PAUSE_MS = 300;

/** The signed numbers still waiting for a recount (recount_status "signed": provisional, not co-signed, not disputed). */
async function waiting(now: number): Promise<Waiting[]> {
  const r = await fetch(`${base}/api/oracle/signed?limit=200`, { headers: UA, signal: AbortSignal.timeout(30_000) });
  if (r.status !== 200) throw new Error(`/api/oracle/signed answered ${r.status}`);
  const j = (await r.json()) as { numbers?: { ticker: string; period: string; recount_status: string; report_url: string | null }[] };
  const list: Waiting[] = [];
  for (const n of j.numbers ?? []) {
    if (n.recount_status !== "signed" || !n.report_url || !RECOUNTED.includes(n.ticker)) continue;
    const chain = indexByTicker(n.ticker)?.fetch.kind === "solana_sigs";
    if (chain && now - Date.parse(`${n.period}T00:00:00Z`) > CHAIN_LOOKBACK_DAYS * 864e5) continue;
    list.push({ t: n.ticker, period: n.period, url: abs(n.report_url) });
  }
  // The list holds the newest 200 numbers only, so a report left provisional behind many newer ones would drop out of
  // it. Each signed index's newest report is asked for too, one at a time; one that is not provisional is skipped below.
  const seen = new Set(list.map((w) => w.t));
  for (const t of RECOUNTED) if (!seen.has(t)) list.push({ t, period: "newest", url: `${base}/api/indices/${t.toLowerCase()}/report` });
  return list;
}

async function main() {
  const secret = process.env.TICKERZ_COSIGNER_KEY;
  if (!secret) throw new Error("TICKERZ_COSIGNER_KEY is not set");
  const rpc = process.env.SOLANA_RPC_URL;
  for (const d of ["cosigns", "disputes"]) mkdirSync(path.join(out, d), { recursive: true });
  const list = await waiting(Date.now());
  console.log(`${list.length} reports to look at`);
  for (const { t, url } of list) {
    await new Promise((done) => setTimeout(done, PAUSE_MS));
    const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30_000) });
    if (r.status !== 200) { if (r.status !== 404) console.log(`${t}: no report (${r.status})`); continue; }
    const env = (await r.json()) as ReportEnvelope;
    if (env.report.status !== "provisional") { console.log(`${t} ${env.report.period}: ${env.report.status}, nothing to co-sign`); continue; }
    // A number signed from the record (the daily seal, not a read of the source) is never recounted or co-signed: it
    // stands as first published, and a later revision at the source is no dispute of it.
    if (env.report.agreement === "record") { console.log(`${t} ${env.report.period}: signed from the record, not recounted`); continue; }
    const done = ["cosigns", "disputes"].some((d) => existsSync(path.join(out, d, `${env.hash}.json`)));
    if (done) { console.log(`${t} ${env.report.period}: already handled`); continue; }
    // One index's failure is that index's: the run goes on to the next.
    const res = await recountAndCosign(env, secret, { solanaRpc: rpc }).catch((e) => ({ status: "dispute" as const, recounted: null, signed: env.report.value, how: "error", error: String(e).slice(0, 80) }));
    if (res.status === "cosigned") {
      writeFileSync(path.join(out, "cosigns", `${env.hash}.json`), JSON.stringify({ report_hash: env.hash, ticker: t, period: env.report.period, value: env.report.value, ...res.cosignature, how: res.how, at: new Date().toISOString() }, null, 2) + "\n");
      console.log(`${t} ${env.report.period}: co-signed ${env.report.value}`);
    } else if (res.status === "dispute" && res.recounted == null) {
      // A read that could not finish (Nov 6 2026: the 400,000 row page cap, paging back to a day over a week old) is not
      // a different count. It writes nothing, so the report stays provisional and a later run can try again; a dispute
      // is only ever a recount that finished and got another number.
      console.log(`${t} ${env.report.period}: could not recount (${res.error ?? "no count"}), left for a later run`);
    } else if (res.status === "dispute") {
      writeFileSync(path.join(out, "disputes", `${env.hash}.json`), JSON.stringify({ report_hash: env.hash, ticker: t, period: env.report.period, signed: res.signed, recounted: res.recounted, how: res.how, error: res.error ?? null, at: new Date().toISOString() }, null, 2) + "\n");
      console.log(`${t} ${env.report.period}: DISPUTE signed ${res.signed}, recounted ${res.recounted}`);
    } else {
      console.log(`${t} ${env.report.period}: rejected (${res.reason})`);
    }
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
