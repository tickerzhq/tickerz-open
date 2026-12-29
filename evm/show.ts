/**
 * Prints transactions for you to send with your own wallet. It holds no key and sends nothing.
 *   npm run deploy                      the shared contracts, with their addresses
 *   npm run carry -- JOBS [2026-11-01]  one signed number, and the feed that reads it
 */
import { encodeFunctionData, type Abi } from "viem";
import { signed, updateData, type Envelope } from "./carry";
import { contract } from "./build.mjs";
import { deployments, feed, RECOUNT } from "./deploy";

const [what, ticker, period] = process.argv.slice(2);
const shared = deployments();
if (what === "deploy") console.log(JSON.stringify(shared, null, 2));
else if (what === "carry" && ticker) {
  const numbers = shared.find((d) => d.name === "TickerzNumbers")!.address;
  const url = `https://tickerz.com/api/indices/${encodeURIComponent(ticker.toLowerCase())}/evm${period ? `?period=${encodeURIComponent(period)}` : ""}`;
  const res = await fetch(url, { headers: { "User-Agent": "tickerz-open-evm" } });
  if (!res.ok) throw new Error(`${url} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const { report, provisional } = (await res.json()) as { report: Envelope; provisional: Envelope | null };
  // Built here from the signed text. A changed byte fails its hash now, or its signature in the contract.
  const s = signed(report, RECOUNT, provisional ?? undefined);
  const r = report.report as { ticker: string; period: string; value: string; decimals: number; status: string; rule: { hash: string } };
  console.log(JSON.stringify({
    ticker: r.ticker, period: r.period, value: r.value, decimals: r.decimals, status: r.status, recounted: !!provisional,
    carry: { to: numbers, data: encodeFunctionData({ abi: contract("TickerzNumbers").abi as Abi, functionName: "carry", args: [s] }) },
    pyth_style_update: updateData(s),
    feed: feed(numbers, r.ticker, r.rule.hash, !!provisional),
  }, null, 2));
} else {
  console.error("npm run deploy, or npm run carry -- TICKER [PERIOD]");
  process.exitCode = 1;
}
