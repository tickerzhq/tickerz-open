/**
 * Prints transactions for you to send with your own wallet. It holds no key and sends nothing.
 *   npm run deploy                      the shared contracts, with their addresses
 *   npm run carry -- JOBS [2026-11-01, or a report's hash]  one signed number, and the feed that reads it
 * --recount KEY means the contracts that hold that recount key in place of Tickerz's own. carry reads its signature from
 * the files npm run own-recount wrote (--recounts DIR, ../recounts if left out).
 */
import { parseArgs } from "node:util";
import { encodeFunctionData, type Abi } from "viem";
import { filedUnder, signed, signs, updateData, type Envelope } from "./carry";
import { contract } from "./build.mjs";
import { deployments, feed, PUBLISHER } from "./deploy";
import { COSIGN, recountKey, TICKERZ, withRecount } from "./recounts";

function usage(): never {
  console.error("npm run deploy [-- --recount KEY]\nnpm run carry -- TICKER [PERIOD or REPORT_HASH] [--recount KEY --recounts DIR]");
  process.exit(1);
}
function readArgs() {
  try {
    return parseArgs({ allowPositionals: true, options: { recount: { type: "string", multiple: true, default: [] }, recounts: { type: "string", default: "../recounts" } } });
  } catch { return usage(); } // Never the error: it repeats what was typed, and that can be a secret.
}
const { values, positionals: args } = readArgs(), keys = new Set(values.recount.map(recountKey)), dir = values.recounts;
if (keys.size > 1) {
  console.error("One set of contracts holds one recount key. Print each set on its own");
  process.exit(1);
}
const [what, ticker, which] = args, [mine] = keys, key = mine ?? TICKERZ;
// A word left over can be a key typed without --recount, and the contracts printed would then hold Tickerz's.
if (args.length > (what === "carry" ? 3 : 1) || (which !== undefined && !/^([0-9a-f]{64}|\d{4}-\d\d-\d\d(T\d\d)?)$/.test(which))) usage();
const shared = deployments(PUBLISHER, key);
if (what === "deploy") console.log(JSON.stringify(shared, null, 2));
else if (what === "carry" && ticker) {
  const numbers = shared.find((d) => d.name === "TickerzNumbers")!.address;
  const get = async (query: string) => {
    const url = `https://tickerz.com/api/indices/${encodeURIComponent(ticker.toLowerCase())}/evm${query}`;
    const res = await fetch(url, { headers: { "User-Agent": "tickerz-open-evm" } });
    if (!res.ok) throw new Error(`${url} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    // Never a signed text beside other fields: what is printed is what is signed.
    const { text: _, ...report } = ((await res.json()) as { report: Envelope }).report;
    return { report };
  };
  const { report: served } = await get(!which ? "" : /^[0-9a-f]{64}$/.test(which) ? `?hash=${which}` : `?period=${encodeURIComponent(which)}`);
  const report = mine ? withRecount(served, mine, dir) : served;
  // Built here from the signed text. A changed byte fails its hash or its signature here, and again in the contract.
  if (!signs(PUBLISHER, "tickerz-report-v1:", report.hash, report.signature)) throw new Error("not_signed_by_tickerz");
  const s = signed(report), recounted = signs(key, COSIGN, report.hash, report.final_cosignature);
  const r = report.report as { ticker: string; period: string; value: string; decimals: number; status: string; corrects: string | null };
  const rule = await filedUnder(report, async (hash) => (await get(`?hash=${hash}`)).report);
  console.log(JSON.stringify({
    ticker: r.ticker, period: r.period, value: r.value, decimals: r.decimals, status: r.status, recounted, ...(mine ? { recount_key: mine } : {}),
    // A correction is taken only after the report it corrects.
    ...(r.corrects ? { carry_first: r.corrects } : {}),
    carry: { to: numbers, data: encodeFunctionData({ abi: contract("TickerzNumbers").abi as Abi, functionName: "carry", args: [s] }) },
    pyth_style_update: updateData(s),
    // The feed of recounted numbers only. It can be deployed once a number of this ticker and rule is there with the recount's signature.
    feed: feed(numbers, r.ticker, rule),
  }, null, 2));
} else usage();
