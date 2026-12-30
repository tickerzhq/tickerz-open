/**
 * A whole market on a real chain, without sending anything: "was the US unemployment rate for October 2026 above 4.0?"
 *   npx tsx market.ts https://mainnet.base.org        # above 4.0: yes
 *   npx tsx market.ts https://mainnet.base.org 4.1    # above 4.1: no, the number is equal
 * It deploys the contracts, opens the market on a Conditional Tokens contract already there, puts one wrapped coin behind
 * it, carries the number Tickerz and the recount really signed, is refused a payout before a day has passed, moves the
 * clock on, resolves, and redeems both sides. It throws unless the right side pays the whole coin and the other nothing.
 * One eth_simulateV1 call against the chain's latest state: the account, its coin and the later clock are made up there.
 */
import { decodeErrorResult, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, encodePacked, keccak256, parseAbi, type Abi, type Hex } from "viem";
import { signed, tickerBytes } from "./carry";
import { contract } from "./build.mjs";
import { deployments } from "./deploy";
import { rpcCall, unemployment } from "./simulate";

/**
 * A copy of Gnosis's Conditional Tokens and the wrapped coin, by chain. Ethereum: Gnosis's own (its networks.json).
 * Base: the one Limitless lists. Polygon: the one Polymarket lists for its first protocol; its new markets use another.
 */
const MARKETS: Record<number, { name: string; tokens: Hex; coin: Hex }> = {
  1: { name: "Ethereum", tokens: "0xC59b0e4De5F1248C1140964E0fF287B192407E0C", coin: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2" },
  137: { name: "Polygon", tokens: "0x4D97DCd97eC945f40cF65F87097ACe5EA0476045", coin: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270" },
  8453: { name: "Base", tokens: "0xC9c98965297Bc527861c898329Ee280632B76e18", coin: "0x4200000000000000000000000000000000000006" },
};
const TOKENS = parseAbi([
  "function prepareCondition(address oracle, bytes32 questionId, uint256 outcomeSlotCount)",
  "function splitPosition(address collateralToken, bytes32 parentCollectionId, bytes32 conditionId, uint256[] partition, uint256 amount)",
  "function redeemPositions(address collateralToken, bytes32 parentCollectionId, bytes32 conditionId, uint256[] indexSets)",
]) as Abi;
const COIN = parseAbi(["function deposit() payable", "function approve(address spender, uint256 amount) returns (bool)", "function balanceOf(address) view returns (uint256)"]) as Abi;
const FROM: Hex = "0x00000000000000000000000000000000000000aa", ONE = 10n ** 18n, DAY = 86_400, NONE: Hex = `0x${"00".repeat(32)}`;
/** The index sets of the first outcome and the second. */
const YES = 1n, NO = 2n;
const hex = (n: bigint | number): Hex => `0x${n.toString(16)}`;
const abi = (n: string) => contract(n).abi as Abi;

type Step = { name: string; to: Hex; data: Hex; value?: bigint; time?: number };
type Result = { status: Hex; returnData: Hex; gasUsed: Hex; error?: { data?: Hex; message?: string } };

export async function market(rpc: string, above: number) {
  const call = rpcCall(rpc), chain = Number(await call("eth_chainId", [])), on = MARKETS[chain];
  if (!on) throw new Error(`no Conditional Tokens contract is listed for chain ${chain}`);
  const now = Number((await call("eth_getBlockByNumber", ["latest", false])).timestamp);
  const report = unemployment(), { ticker, rule, value, decimals } = report.report as { ticker: string; rule: { hash: string }; value: string; decimals: number };
  const shared = deployments(), at = (n: string) => shared.find((d) => d.name === n)!.address, resolver = at("TickerzResolver");
  const id = keccak256(encodeAbiParameters([{ type: "string" }, { type: "bytes20" }, { type: "bytes32" }], ["tickerz", tickerBytes(ticker), `0x${rule.hash}`]));
  const scaled = Number((above * 10 ** decimals).toFixed(6));
  if (!Number.isInteger(scaled)) throw new Error(`the number has ${decimals} decimals, so the line can have no more`);
  const q = { id, periodStart: Date.UTC(2026, 9, 1) / 1000, periodEnd: Date.UTC(2026, 10, 1) / 1000, above: BigInt(scaled), decimals, deadline: now + 7 * DAY };
  const asked = abi("TickerzResolver").find((x) => x.type === "function" && x.name === "questionId") as { inputs: readonly any[] };
  const question = keccak256(encodeAbiParameters(asked.inputs, [q]));
  const condition = keccak256(encodePacked(["address", "bytes32", "uint256"], [resolver, question, 2n]));

  const steps: Step[] = shared.map((d) => ({ name: `deploy ${d.name}`, ...d.transaction }));
  const add = (name: string, to: Hex, a: Abi, functionName: string, args: unknown[], more: { value?: bigint; time?: number } = {}) => steps.push({ name, to, data: encodeFunctionData({ abi: a, functionName, args }), ...more });
  const balance = (name: string) => add(name, on.coin, COIN, "balanceOf", [FROM]);
  const resolve = (name: string, more = {}) => add(name, resolver, abi("TickerzResolver"), "resolve", [on.tokens, q], more);
  balance("before");
  add("wrap", on.coin, COIN, "deposit", [], { value: ONE });
  add("allow", on.coin, COIN, "approve", [on.tokens, ONE]);
  add("open", on.tokens, TOKENS, "prepareCondition", [resolver, question, 2n]);
  add("stake", on.tokens, TOKENS, "splitPosition", [on.coin, NONE, condition, [YES, NO], ONE]);
  balance("staked");
  add("carry", at("TickerzNumbers"), abi("TickerzNumbers"), "carry", [signed(report)]);
  resolve("too early");
  resolve("resolve", { time: now + 2 * DAY });
  add("redeem no", on.tokens, TOKENS, "redeemPositions", [on.coin, NONE, condition, [NO]]);
  balance("no paid");
  add("redeem yes", on.tokens, TOKENS, "redeemPositions", [on.coin, NONE, condition, [YES]]);
  balance("yes paid");

  const blockStateCalls = steps.map((s, i) => ({
    ...(i === 0 ? { stateOverrides: { [FROM]: { balance: hex(10n * ONE) } } } : {}),
    ...(s.time ? { blockOverrides: { time: hex(s.time) } } : {}),
    calls: [{ from: FROM, to: s.to, input: s.data, gas: "0xf42400", ...(s.value ? { value: hex(s.value) } : {}) }],
  }));
  const blocks = (await call("eth_simulateV1", [{ blockStateCalls }, "latest"])) as { calls: [Result] }[];
  const got = new Map(steps.map((s, i) => [s.name, blocks[i]!.calls[0]]));
  for (const [name, r] of got) if (name !== "too early" && r.status !== "0x1") throw new Error(`${name}: ${JSON.stringify(r.error)}`);
  const early = got.get("too early")!;
  const why = early.status === "0x1" ? "paid" : decodeErrorResult({ abi: abi("TickerzResolver"), data: early.error?.data ?? early.returnData }).errorName;
  const held = (name: string) => decodeFunctionResult({ abi: COIN, functionName: "balanceOf", data: got.get(name)!.returnData }) as bigint;
  const staked = held("before") + ONE - held("staked"), no = held("no paid") - held("staked"), yes = held("yes paid") - held("no paid");
  const wins = Number(value) / 10 ** decimals > above;
  if (why !== "NotReady" || staked !== ONE || no !== (wins ? 0n : ONE) || yes !== (wins ? ONE : 0n)) throw new Error(`the market paid wrong: before a day ${why}, staked ${staked}, no ${no}, yes ${yes}`);
  return { chain: on.name, question: `$${ticker} for October 2026 above ${above.toFixed(decimals)}`, number: Number(value) / 10 ** decimals, before_a_day: why, yes_pays: Number(yes / ONE), no_pays: Number(no / ONE), resolve_gas: Number(got.get("resolve")!.gasUsed) };
}
const [rpc = "https://mainnet.base.org", above = "4.0"] = process.argv.slice(2);
console.log(JSON.stringify(await market(rpc, Number(above))));
