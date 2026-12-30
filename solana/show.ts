/**
 * Prints the instructions that carry one signed number, for you to send with your own wallet. It holds no key and sends nothing.
 *   npm run carry -- JOBS <your address> [2026-11-01, or a report's hash] [rule hash]
 * The rule is only for a correction, and only when the report it corrects cannot be read: the rule that number is filed under.
 */
import { COSIGN, LIMITS, PUBLISHER, RECOUNT, carry, filedUnder, newestAddress, periodAddress, signedBy, type Envelope, type Ix } from "./carry.ts";

const [ticker, payer, which, rule] = process.argv.slice(2);
if (ticker && payer) {
  const get = async (query: string) => {
    const url = `https://tickerz.com/api/indices/${encodeURIComponent(ticker.toLowerCase())}/evm${query}`;
    const res = await fetch(url, { headers: { "User-Agent": "tickerz-open-solana" } });
    if (!res.ok) throw new Error(`${url} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return (await res.json()) as { report: Envelope };
  };
  const { report } = await get(!which ? "" : /^[0-9a-f]{64}$/.test(which) ? `?hash=${which}` : `?period=${encodeURIComponent(which)}`);
  if (!signedBy(PUBLISHER, report.hash, report.signature)) throw new Error("not_signed_by_tickerz");
  const show = (ixs: Ix[]) => ixs.map((i) => ({ ...i, data: Buffer.from(i.data).toString("base64") }));
  const r = report.report;
  const ruleHash = r.corrects && rule ? rule : await filedUnder(report, async (hash) => (await get(`?hash=${hash}`)).report);
  const key = { ticker: r.ticker, ruleHash, periodStart: r.period_start };
  console.log(JSON.stringify({
    ticker: r.ticker, period: r.period, value: r.value, decimals: r.decimals, status: r.status, recounted: r.status === "final" && signedBy(RECOUNT, report.hash, report.final_cosignature, COSIGN),
    // A correction is taken only after the report it corrects.
    ...(r.corrects ? { carry_first: r.corrects } : {}),
    accounts: { period: periodAddress(key), newest: newestAddress(key) },
    // One transaction. Over 1,232 bytes it has to be a version 1 transaction with these limits.
    limits: LIMITS,
    transaction: show(carry(report, payer, 0, ruleHash === r.rule.hash ? undefined : ruleHash)),
  }, null, 2));
} else {
  console.error("npm run carry -- TICKER YOUR_ADDRESS [PERIOD or REPORT_HASH] [RULE_HASH]");
  process.exitCode = 1;
}
