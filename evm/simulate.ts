/**
 * The whole path on a real chain, without sending anything: deploy, carry a real number the recount signed ($UNEMP,
 * October 2026), deploy its feed and read it both ways, in one eth_simulateV1 call against the chain's latest state.
 *   npx tsx simulate.ts https://mainnet.base.org
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decodeFunctionResult, encodeFunctionData, keccak256, encodeAbiParameters, type Abi, type Hex } from "viem";
import { signed, tickerBytes, type Envelope } from "./carry";
import { contract } from "./build.mjs";
import { deployments, feed, PUBLISHER, RECOUNT } from "./deploy";

export type Call = { to: Hex; data: Hex };
/** Sends the calls in order, each in a block of its own, and gives back what each returned and the gas it took. Throws when one fails. */
export type Send = (calls: Call[]) => Promise<{ data: Hex; gas: bigint }[]>;
const abi = (n: string) => contract(n).abi as Abi;

/** Every step, from nothing deployed to the number read back. test/simulate.test.ts runs it in the EVM on your machine. */
export async function wholePath(report: Envelope, send: Send, publisher = PUBLISHER, recount = RECOUNT) {
  if (!report.final_cosignature) throw new Error("the feed and the price reader take recounted numbers only, and this report has no signature of the recount");
  const { ticker, rule, value } = report.report as { ticker: string; rule: { hash: string }; value: string };
  const shared = deployments(publisher, recount), at = (n: string) => shared.find((d) => d.name === n)!.address, f = feed(at("TickerzNumbers"), ticker, rule.hash);
  const id = keccak256(encodeAbiParameters([{ type: "string" }, { type: "bytes20" }, { type: "bytes32" }], ["tickerz", tickerBytes(ticker), `0x${rule.hash}`]));
  const n = shared.length, out = await send([
    ...shared.map((d) => d.transaction),
    { to: at("TickerzNumbers"), data: encodeFunctionData({ abi: abi("TickerzNumbers"), functionName: "carry", args: [signed(report)] }) },
    f.transaction,
    { to: f.address, data: encodeFunctionData({ abi: abi("TickerzFeed"), functionName: "latestRoundData" }) },
    { to: at("TickerzPull"), data: encodeFunctionData({ abi: abi("TickerzPull"), functionName: "getPriceUnsafe", args: [id] }) },
  ]);
  const round = decodeFunctionResult({ abi: abi("TickerzFeed"), functionName: "latestRoundData", data: out[n + 2]!.data }) as bigint[];
  const price = decodeFunctionResult({ abi: abi("TickerzPull"), functionName: "getPriceUnsafe", data: out[n + 3]!.data }) as { price: bigint };
  if (String(round[1]) !== value || String(price.price) !== value) throw new Error("the number came back changed");
  return { value: round[1]!, deploy: out.slice(0, n).reduce((a, r) => a + r.gas, 0n), carry: out[n]!.gas, feed: out[n + 1]!.gas };
}

/** A real final report with the recount's real signature on it: $UNEMP for October 2026, 4.1 percent. */
export const unemployment = () => JSON.parse(readFileSync(new URL("test/fixtures/unemp-2026-10-01.json", import.meta.url), "utf8")) as Envelope;

/** Asks a node, and throws what it says went wrong. */
export const rpcCall = (rpc: string) => async (method: string, params: unknown[]) => {
  const res = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const { result, error } = (await res.json()) as { result: any; error?: { message: string } };
  if (error) throw new Error(`${method}: ${error.message}`);
  return result;
};

async function main(rpc: string) {
  const call = rpcCall(rpc), report = unemployment();
  const gas = await wholePath(report, async (calls) => {
    // One block per call: together they pass the gas some nodes allow a simulated block.
    const blocks = await call("eth_simulateV1", [{ blockStateCalls: calls.map((c) => ({ calls: [{ from: "0x00000000000000000000000000000000000000aa", to: c.to, input: c.data, gas: "0xf42400" }] })) }, "latest"]);
    return blocks.map((b: any, i: number) => {
      const [r] = b.calls;
      if (r.status !== "0x1") throw new Error(`call ${i}: ${JSON.stringify(r.error)}`);
      return { data: r.returnData as Hex, gas: BigInt(r.gasUsed) };
    });
  });
  const price = BigInt(await call("eth_gasPrice", [])), cost = (g: bigint) => ({ gas: Number(g), eth: Number(g * price) / 1e18 });
  console.log(JSON.stringify({ rpc, chain: Number(await call("eth_chainId", [])), number: `${report.report.ticker} ${report.report.period} = ${gas.value}`, deploy: cost(gas.deploy), carry: cost(gas.carry), feed: cost(gas.feed) }));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv[2] ?? "https://mainnet.base.org");
