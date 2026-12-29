/**
 * Prints transactions for you to send with your own wallet. It holds no key and sends nothing.
 *   npm run deploy                      the shared contracts, with their addresses
 *   npm run carry -- JOBS [2026-11-01, or a report's hash]  one signed number, and the feed that reads it
 */
import { encodeFunctionData, type Abi } from "viem";
import { filedUnder, signed, updateData, type Envelope } from "./carry";
import { contract } from "./build.mjs";
import { deployments, feed, RECOUNT } from "./deploy";

const [what, ticker, which] = process.argv.slice(2);
const shared = deployments();
if (what === "deploy") console.log(JSON.stringify(shared, null, 2));
else if (what === "carry" && ticker) {
  const numbers = shared.find((d) => d.name === "TickerzNumbers")!.address;
  const get = async (query: string) => {
    const url = `https://tickerz.com/api/indices/${encodeURIComponent(ticker.toLowerCase())}/evm${query}`;
    const res = await fetch(url, { headers: { "User-Agent": "tickerz-open-evm" } });
    if (!res.ok) throw new Error(`${url} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return (await res.json()) as { report: Envelope; provisional: Envelope | null };
  };
  const { report, provisional } = await get(!which ? "" : /^[0-9a-f]{64}$/.test(which) ? `?hash=${which}` : `?period=${encodeURIComponent(which)}`);
  // Built here from the signed text. A changed byte fails its hash now, or its signature in the contract.
  const s = signed(report, RECOUNT, provisional ?? undefined);
  const r = report.report as { ticker: string; period: string; value: string; decimals: number; status: string; corrects: string | null };
  const rule = await filedUnder(report, async (hash) => (await get(`?hash=${hash}`)).report);
  console.log(JSON.stringify({
    ticker: r.ticker, period: r.period, value: r.value, decimals: r.decimals, status: r.status, recounted: !!provisional,
    // A correction is taken only after the report it corrects.
    ...(r.corrects ? { carry_first: r.corrects } : {}),
    carry: { to: numbers, data: encodeFunctionData({ abi: contract("TickerzNumbers").abi as Abi, functionName: "carry", args: [s] }) },
    pyth_style_update: updateData(s),
    feed: feed(numbers, r.ticker, rule, !!provisional),
  }, null, 2));
} else {
  console.error("npm run deploy, or npm run carry -- TICKER [PERIOD or REPORT_HASH]");
  process.exitCode = 1;
}
