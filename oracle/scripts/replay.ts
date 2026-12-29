/*
 * Kept in tickerz as scripts/oracle/replay.ts and copied to tickerz-open (scripts/oracle/open-sync.mts).
 * Count a signed Tickerz number again from what the source answered on the day, without asking the source. It works
 * after the source has changed its file.
 *
 *   npm run replay -- TENTS                the newest signed $TENTS report
 *   npm run replay -- JOBS 2026-12-01      one period (the first day of the month for a monthly index)
 *
 * It reads the signed report and the kept files from tickerz.com, checks the publisher's signature, and runs the reader
 * that produced the number on the files alone: a request that was not kept fails. The number and the hash it must reach
 * come from the signed report. Files are kept from Dec 30 2026, where the source's terms allow a copy.
 * Exits 0 when every kept file gives the signed number and hash, 1 when one does not or the signature fails, and 2 when
 * no file was kept, which shows nothing wrong. To ask the source again instead: npm run recount.
 */
import { INDICES } from "../src/lib/indices/registry";
import { replayReport } from "../src/lib/oracle/evidence";
import { SOLANA_PUBLISHER, verifyEnvelope, type ReportEnvelope } from "../src/lib/oracle/report";

const base = process.env.TICKERZ_BASE ?? "https://tickerz.com";
const [tickerArg, period] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const def = INDICES.find((d) => d.ticker === (tickerArg ?? "").toUpperCase().replace(/^\$/, ""));
if (!def || (period != null && !/^\d{4}-\d{2}-\d{2}$/.test(period))) {
  console.error("Usage: npm run replay -- TICKER [YYYY-MM-DD]   (the tickers: https://tickerz.com/x)");
  process.exit(2);
}

const get = async (url: string) => {
  const res = await fetch(url, { headers: { "user-agent": "tickerz-open/replay" }, signal: AbortSignal.timeout(60_000) });
  if (res.status !== 200) throw new Error(`${url} answered ${res.status}`);
  return res;
};

(async () => {
  const at = `${base}/api/indices/${def.slug}`;
  const env = (await (await get(`${at}/report${period ? `?period=${period}` : ""}`)).json()) as ReportEnvelope;
  const r = env.report;
  if (r.ticker !== def.ticker || (period && r.period !== period)) throw new Error("the report is for another index or period");
  console.log(`$${r.ticker} ${r.period}, ${r.status}: ${(Number(r.value) / 10 ** r.decimals).toLocaleString("en-US", { maximumFractionDigits: r.decimals })} ${r.unit}`);
  const signed = verifyEnvelope(env, { publisher: SOLANA_PUBLISHER });
  console.log(`  signed    ${signed.ok ? "publisher signature valid" : `FAILED (${signed.reason})`}`);

  const listed = (await (await get(`${at}/evidence?period=${r.period}`)).json()) as { sources: { snapshot_sha256: string; file?: string; why?: string }[] };
  const reads = await replayReport(def, r, listed.sources, async (url) => new Uint8Array(await (await get(url)).arrayBuffer()));
  for (const x of reads) {
    console.log(`  ${x.provider.padEnd(9)} ${x.ok ? "gives the signed number and hash" : x.ok === null ? `no file: ${x.why}` : `DOES NOT MATCH (${x.why})`}`);
    if (x.ok) for (const c of x.head.calls.slice(0, 5)) console.log(`            ${c.url}`);
  }
  const bad = !signed.ok || reads.some((x) => x.ok === false);
  const some = reads.some((x) => x.ok);
  console.log(`\n${bad ? "NO MATCH." : some ? "Match: counted from the kept files alone." : "Nothing to count: no file was kept for this report. This is not a mismatch."}`);
  process.exit(bad ? 1 : some ? 0 : 2);
})().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
