/**
 * Prints the instructions that carry one signed number, for you to send with your own wallet. It holds no key and sends nothing.
 *   npm run carry -- JOBS <your address> [2026-11-01]
 */
import { LIMITS, carry, newestAddress, periodAddress, recount, type Envelope, type Ix } from "./carry.ts";

const [ticker, payer, period] = process.argv.slice(2);
if (ticker && payer) {
  const url = `https://tickerz.com/api/indices/${encodeURIComponent(ticker.toLowerCase())}/evm${period ? `?period=${encodeURIComponent(period)}` : ""}`;
  const res = await fetch(url, { headers: { "User-Agent": "tickerz-open-solana" } });
  if (!res.ok) throw new Error(`${url} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const { report, provisional } = (await res.json()) as { report: Envelope; provisional: Envelope | null };
  const show = (ixs: Ix[]) => ixs.map((i) => ({ ...i, data: Buffer.from(i.data).toString("base64") }));
  const r = report.report;
  const key = { ticker: r.ticker, ruleHash: r.rule.hash, periodStart: r.period_start };
  console.log(JSON.stringify({
    ticker: r.ticker, period: r.period, value: r.value, decimals: r.decimals, status: r.status, recounted: !!provisional,
    accounts: { period: periodAddress(key), newest: newestAddress(key) },
    // One transaction each, in this order. Over 1,232 bytes it has to be a version 1 transaction with these limits.
    limits: LIMITS,
    transactions: [show(carry(report, payer)), ...(provisional ? [show(recount(provisional))] : [])],
  }, null, 2));
} else {
  console.error("npm run carry -- TICKER YOUR_ADDRESS [PERIOD]");
  process.exitCode = 1;
}
