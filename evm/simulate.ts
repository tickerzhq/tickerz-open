/**
 * The whole path on a real chain, without sending anything: deploy, carry the real $JOBS number, deploy its feed and
 * read it three ways, in one eth_simulateV1 call against the chain's latest state.
 *   npx tsx simulate.ts https://mainnet.base.org
 */
import { readFileSync } from "node:fs";
import { decodeFunctionResult, encodeFunctionData, type Abi, type Hex } from "viem";
import { signed } from "./carry";
import { contract } from "./build.mjs";
import { deployments, feed, RECOUNT } from "./deploy";

const rpc = process.argv[2] ?? "https://mainnet.base.org";
const jobs = JSON.parse(readFileSync(new URL("test/fixtures/jobs-2026-11-01.json", import.meta.url), "utf8"));
const abi = (n: string) => contract(n).abi as Abi;
const shared = deployments(), at = (n: string) => shared.find((d) => d.name === n)!.address;
const { ticker, rule } = jobs.final.report;
const f = feed(at("TickerzNumbers"), ticker, rule.hash);
const carry = { to: at("TickerzNumbers"), data: encodeFunctionData({ abi: abi("TickerzNumbers"), functionName: "carry", args: [signed(jobs.final, RECOUNT, jobs.provisional)] }) };
const from = "0x00000000000000000000000000000000000000aa";

async function call(method: string, params: unknown[]) {
  const res = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const { result, error } = (await res.json()) as { result: any; error?: { message: string } };
  if (error) throw new Error(`${method}: ${error.message}`);
  return result;
}
const simulate = async (calls: { to: Hex; data: Hex }[]) => {
  // One block per call: together they pass the gas some nodes allow a simulated block.
  const blocks = await call("eth_simulateV1", [{ blockStateCalls: calls.map((c) => ({ calls: [{ from, to: c.to, input: c.data, gas: "0xf42400" }] })) }, "latest"]);
  return blocks.map((b: any, i: number) => {
    const [r] = b.calls;
    if (r.status !== "0x1") throw new Error(`call ${i}: ${JSON.stringify(r.error)}`);
    return { data: r.returnData as Hex, gas: BigInt(r.gasUsed) };
  });
};

const id = (await simulate([...shared.slice(0, 2).map((d) => d.transaction), carry]))[2].data;
const out = await simulate([
  ...shared.map((d) => d.transaction), carry, f.transaction,
  { to: f.address, data: encodeFunctionData({ abi: abi("TickerzFeed"), functionName: "latestRoundData" }) },
  { to: at("TickerzPull"), data: encodeFunctionData({ abi: abi("TickerzPull"), functionName: "getPriceUnsafe", args: [id] }) },
]);
const n = shared.length;
const round = decodeFunctionResult({ abi: abi("TickerzFeed"), functionName: "latestRoundData", data: out[n + 2].data }) as bigint[];
const price = decodeFunctionResult({ abi: abi("TickerzPull"), functionName: "getPriceUnsafe", data: out[n + 3].data }) as { price: bigint };
if (String(round[1]) !== jobs.final.report.value || String(price.price) !== jobs.final.report.value) throw new Error("the number came back changed");
const gasPrice = BigInt(await call("eth_gasPrice", []));
const cost = (gas: bigint) => ({ gas: Number(gas), eth: Number(gas * gasPrice) / 1e18 });
console.log(JSON.stringify({
  rpc, chain: Number(await call("eth_chainId", [])), number: `${ticker} ${jobs.final.report.period} = ${round[1]}`,
  deploy: cost(out.slice(0, n).reduce((a: bigint, r: { gas: bigint }) => a + r.gas, 0n)), carry: cost(out[n].gas), feed: cost(out[n + 1].gas),
}));
