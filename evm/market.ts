/**
 * A whole market on a real chain, from the stake to the payout, without sending anything. payout.ts runs it on any
 * question. On its own it asks "was the US unemployment rate for October 2026 above 4.0?":
 *   npx tsx market.ts https://mainnet.base.org        # above 4.0: yes
 *   npx tsx market.ts https://mainnet.base.org 4.1    # above 4.1: no, the number is equal
 * It deploys the contracts, opens the market on a Conditional Tokens contract already there, puts one wrapped coin behind
 * it, carries what Tickerz and the recount signed, is refused a second before the answer is fixed, resolves on that
 * second, and redeems both sides. It throws unless each side is paid what settle.ts says.
 * One eth_simulateV1 call against the chain's latest state: the account, its coin and the later clock are made up there.
 */
import { decodeErrorResult, decodeFunctionResult, encodeFunctionData, encodePacked, keccak256, parseAbi, type Abi, type Hex } from "viem";
import { signed } from "./carry";
import { contract } from "./build.mjs";
import { deployments, PUBLISHER, RECOUNT } from "./deploy";
import { ran } from "./ran";
import { seenOnChain } from "./reports";
import { replay, terms, type Ask } from "./replay";
import { reportWith, questionId, type Question } from "./settle";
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
const FROM: Hex = "0x00000000000000000000000000000000000000aa", ONE = 10n ** 18n, NONE: Hex = `0x${"00".repeat(32)}`;
/** The index sets of the first outcome and the second. */
const YES = 1n, NO = 2n;
/** What each side of one coin is paid. */
const PAYS = { yes: [ONE, 0n], no: [0n, ONE], void: [ONE / 2n, ONE / 2n] } as const;
const hex = (n: bigint | number): Hex => `0x${n.toString(16)}`;
const abi = (n: string) => contract(n).abi as Abi;

type Step = { name: string; to: Hex; data: Hex; value?: bigint; time?: number; may?: boolean };
type Result = { status: Hex; returnData: Hex; gasUsed: Hex; error?: { data?: Hex; message?: string } };

/** `named`: the chain asked for, when one was. A node of another chain is refused. */
export async function market(rpc: string, ask: Ask, named?: string) {
  const call = rpcCall(rpc), chain = Number(await call("eth_chainId", [])), on = MARKETS[chain];
  if (!on) throw new Error(`no Conditional Tokens contract is listed for chain ${chain}`);
  if (named !== undefined && on.name.toLowerCase() !== named) throw new Error(`${rpc} is a node of ${on.name}, not of ${named}`);
  const now = Number((await call("eth_getBlockByNumber", ["latest", false])).timestamp), r = replay(ask, now), q = terms(r), question = questionId(r.question), { answer } = r.settled;
  const shared = deployments(ask.keys.publisher, ask.keys.recount), at = (n: string) => shared.find((d) => d.name === n)!.address, resolver = at("TickerzResolver");
  const condition = keccak256(encodePacked(["address", "bytes32", "uint256"], [resolver, question, 2n]));

  const steps: Step[] = shared.map((d) => ({ name: `deploy ${d.name}`, ...d.transaction }));
  const add = (name: string, to: Hex, a: Abi, functionName: string, args: unknown[], more: Pick<Step, "value" | "time" | "may"> = {}) => steps.push({ name, to, data: encodeFunctionData({ abi: a, functionName, args }), ...more });
  const balance = (name: string) => add(name, on.coin, COIN, "balanceOf", [FROM]);
  balance("before");
  add("wrap", on.coin, COIN, "deposit", [], { value: ONE });
  add("allow", on.coin, COIN, "approve", [on.tokens, ONE]);
  add("open", on.tokens, TOKENS, "prepareCondition", [resolver, question, 2n]);
  add("stake", on.tokens, TOKENS, "splitPosition", [on.coin, NONE, condition, [YES, NO], ONE]);
  balance("staked");
  r.events.forEach((e, i) => {
    if (e.do === "carry") add(`carry ${i}`, at("TickerzNumbers"), abi("TickerzNumbers"), "carry", [signed(e.report)], { time: e.at, may: e.refusable });
    else add(e.do, resolver, abi("TickerzResolver"), "resolve", [on.tokens, q], { time: e.at, may: e.do === "too early" });
  });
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
  for (const s of steps) if (!s.may && got.get(s.name)!.status !== "0x1") throw new Error(`${s.name}: ${JSON.stringify(got.get(s.name)!.error)}`);
  const early = got.get("too early"), why = !early ? "not tried" : early.status === "0x1" ? "paid" : decodeErrorResult({ abi: abi("TickerzResolver"), data: early.error?.data ?? early.returnData }).errorName;
  const held = (name: string) => decodeFunctionResult({ abi: COIN, functionName: "balanceOf", data: got.get(name)!.returnData }) as bigint;
  const staked = held("before") + ONE - held("staked"), no = held("no paid") - held("staked"), yes = held("yes paid") - held("no paid"), due = PAYS[answer as keyof typeof PAYS];
  if ((early && why !== "NotReady") || staked !== ONE || yes !== due[0] || no !== due[1]) throw new Error(`the market paid wrong: the answer is ${answer}, a second too soon it was ${why}, staked ${staked}, yes ${yes}, no ${no}`);
  const number = r.settled.report && reportWith(ask.seen, r.settled.report);
  return {
    chain: on.name, question: `${r.question.ticker} above ${r.question.above}, ${ask.question.period_start.slice(0, 10)} to ${ask.question.period_end.slice(0, 10)}`,
    number: number ? Number(number.value) / 10 ** number.decimals : null, answer, why: r.settled.why, a_second_too_soon: early ? "refused" : why,
    yes_pays: Number(yes) / Number(ONE), no_pays: Number(no) / Number(ONE), resolve_gas: Number(got.get("resolve")!.gasUsed),
  };
}

/** The real question the examples ask: the US unemployment rate for October 2026, 4.1, against a line. */
export async function october(above: string): Promise<Ask> {
  const report = unemployment(), { ticker, rule, decimals } = report.report as { ticker: string; rule: { hash: string }; decimals: number }, keys = { publisher: PUBLISHER, recount: RECOUNT };
  const question: Question = { ticker, rule: rule.hash, period_start: "2026-10-01T00:00:00Z", period_end: "2026-11-01T00:00:00Z", above, decimals, deadline: "2027-02-01T00:00:00Z" };
  return { question, seen: await seenOnChain([{ report }]), keys };
}
if (ran(import.meta.url)) {
  const [rpc = "https://mainnet.base.org", above = "4.0"] = process.argv.slice(2);
  console.log(JSON.stringify(await market(rpc, await october(above))));
}
