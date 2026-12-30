/**
 * A whole market on Polymarket's Protocol V2 contracts on Polygon, paid by a signed Tickerz number, without sending
 * anything. payout.ts runs it on any question. On its own it asks about the US unemployment rate for October 2026:
 *   npx tsx polymarket.ts                  # ranges: 3.8 or less, 3.9, 4.0, 4.1, 4.2 or more
 *   npx tsx polymarket.ts ladder           # the same ranges, with bets above and below each line beside them
 *   npx tsx polymarket.ts yesno 4.0        # one question: above 4.0
 * In one eth_simulateV1 call against Polygon's latest state it deploys the Tickerz contracts, opens a market with
 * TickerzReporter as its one reporter, stakes on every side through their Router, carries the number (4.1, really signed
 * by Tickerz and the recount), is refused a second before the answer is fixed and again inside the dispute window, and
 * redeems every side, the one for none of the ranges too. It throws unless the right side of each stake
 * takes the whole of it and the rest nothing.
 *
 * What is made up in the simulation: the account and its pUSD, the clock, and that Polymarket's operator opens the
 * market. Only that operator can. Polymarket has not reviewed, listed or used any of this.
 * The addresses: docs.polymarket.com/resources/contracts. The settings are those of most markets they open:
 * one reporter, no disputer or arbitrator that answers, a window of 300 seconds, and their finalizer.
 */
import { decodeErrorResult, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, keccak256, parseAbi, toHex, type Abi, type Hex } from "viem";
import { signed } from "./carry";
import { contract } from "./build.mjs";
import { deployments, reporter } from "./deploy";
import { october } from "./market";
import { ran } from "./ran";
import { replay, terms as onTerms, type Ask } from "./replay";
import { reportWith, scaled } from "./settle";
import { rpcCall } from "./simulate";

const AGGREGATOR: Hex = "0x0A0a0A0A8B00C51b7D810501b03F230028C04a87", POSITIONS: Hex = "0x006F54F7f9A22e0000CC2AB60031000000ae9fEF", ROUTER: Hex = "0x12121212006e4CD160D18e3f00711DA5c3372600", PUSD: Hex = "0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB";
/** Each kind of market: its type in their aggregator, and the contract that holds its stakes. That contract's number starts the market's id. */
const KINDS = {
  yesno: { type: 0, id: 1, module: "0x1000008dD9001B968442c1000017eaE6E0dA00Ba" },
  ranges: { type: 1, id: 2, module: "0x200000900045e3B6259600682756002200028933" },
  ladder: { type: 4, id: 4, module: "0x40000000B663c3E8cA632c0d41ec05a4DA668763" },
} as const satisfies Record<string, { type: number; id: number; module: Hex }>;
/** How they mark a bet on a line, among a ladder's ranges. */
const LINE = 0x8000;
/** Who opens their markets and who may finalize them, read from the chain on Dec 30 2026. */
const OPERATOR: Hex = "0xac9930B2AE455a671B62dE86876A7E8587825294".toLowerCase() as Hex, FINALIZER: Hex = "0x8C7c1a80d8347cc6315dBE8F1271A5ad8c5eA73C", NOBODY: Hex = "0x000000000000000000000000000000000000dEaD";
const WINDOW = 300, STAKE = 3_000_000n, WHOLE = 1_000_000n, FROM: Hex = "0x00000000000000000000000000000000000000aa";

const THEIRS = parseAbi([
  "struct Module { address module; bytes initData; }",
  "struct Request { bytes29 eventId; uint8 marketType; address targetContract; uint16 resultLength; Module[] reporterModules; uint16 reporterThreshold; Module[] disputerModules; uint16 disputerThreshold; address arbitratorModule; bytes arbitratorInitData; uint32 livenessWindow; address finalizer; }",
  "function initializeRequest(Request request)",
  "function finalize(bytes32 requestId, uint256[] result)",
  "function horizontalSplit(bytes29 eventId, uint256 amount)",
  "function split(bytes31 conditionId, uint256 amount)",
  "function redeem(bytes31 conditionId, uint256 outcomeIndex, uint256 amount)",
  "function setApprovalForAll(address operator, bool approved)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function mint(address to, uint256 amount)",
  "function balanceOf(address) view returns (uint256)",
  "error DisputeWindowActive()",
]) as Abi;

type Step = { name: string; from: Hex; to: Hex; data: Hex; time?: number; may?: boolean };
export type Mode = keyof typeof KINDS;
type Result = { status: Hex; returnData: Hex; gasUsed: Hex; error?: { data?: Hex; message?: string } };

/** `lines` cut the number into ranges, or are the one line of a yes or no question. They take the place of the question's own `above`. */
export async function polymarket(ask: Ask, lines: string[], mode: Mode, rpc = "https://polygon-bor-rpc.publicnode.com") {
  const call = rpcCall(rpc);
  if (Number(await call("eth_chainId", [])) !== 137) throw new Error("Polymarket Protocol V2 is on Polygon");
  const now = Number((await call("eth_getBlockByNumber", ["latest", false])).timestamp), r = replay(ask, now), { id, periodStart, periodEnd, decimals, deadline } = onTerms(r);
  const isVoid = r.settled.answer === "void", number = isVoid ? null : reportWith(ask.seen, r.settled.report!)!, value = BigInt(number?.value ?? 0);
  if (isVoid && mode !== "yesno") return { not_played: `void (${r.settled.why}), and a market with ranges has no result on Polymarket that pays each of them a share` };
  const shared = deployments(ask.keys.publisher, ask.keys.recount), at = (n: string) => shared.find((d) => d.name === n)!.address, ours = reporter(at("TickerzResolver"), AGGREGATOR), abi = contract("TickerzReporter").abi as Abi;
  const market = { id, periodStart, periodEnd, decimals, deadline, lines: lines.map((l) => scaled(l, decimals)) };
  const terms = (abi.find((x) => x.type === "function" && x.name === "report") as { inputs: readonly any[] }).inputs[1];

  // Their ids: the kind of market, 16 bytes of a hash, how many ranges, and then the range.
  const kind = KINDS[mode], yesNo = mode === "yesno", ranges = yesNo ? 0 : lines.length + 1, one = (i: number) => lines[i]!;
  const event = `0x0${kind.id}${keccak256(toHex("a Tickerz market in simulation")).slice(-32)}${ranges.toString(16).padStart(4, "0")}${"00".repeat(10)}` as Hex;
  const condition = (i: number, bytes: number) => `${event}${i.toString(16).padStart(4, "0")}${"00".repeat(bytes - 31)}` as Hex;
  const above = market.lines.map((l) => value > l), winner = above.filter(Boolean).length;
  /** Every side someone can hold: yes of each range and of none of them, and yes and no of each line. */
  const lined = (i: number, index: number) => [{ name: `above ${one(i)}`, index, outcome: 0n, wins: above[i]! }, { name: `${one(i)} or less`, index, outcome: 1n, wins: !above[i] }];
  const ranged = Array.from({ length: ranges + 1 }, (_, i) => ({ name: i === ranges ? "none of them" : i === 0 ? `${one(0)} or less` : i === lines.length ? `above ${one(i - 1)}` : market.lines[i]! - market.lines[i - 1]! === 1n ? one(i) : `above ${one(i - 1)}, to ${one(i)}`, index: i, outcome: 0n, wins: winner === i }));
  /** One stake each: on the one question, or on the ranges, and on each line of a ladder. */
  const stakes = yesNo ? [{ on: "the line", sides: lined(0, 0) }] : [{ on: "the ranges", sides: ranged }, ...(mode === "ladder" ? lines.map((_, i) => ({ on: `line ${one(i)}`, sides: lined(i, LINE | (i + 1)) })) : [])];
  const sides = stakes.flatMap((x) => x.sides), staked = STAKE * BigInt(stakes.length);

  const steps: Step[] = [...shared, ours].map((d) => ({ name: `deploy ${d.name}`, from: FROM, ...d.transaction }));
  const add = (name: string, from: Hex, to: Hex, a: Abi, functionName: string, args: unknown[], time?: number, may = false) => steps.push({ name, from, to, data: encodeFunctionData({ abi: a, functionName, args }), time, may });
  const theirs = (name: string, to: Hex, functionName: string, args: unknown[], from = FROM, time?: number) => add(name, from, to, THEIRS, functionName, args, time);
  const balance = (name: string) => theirs(name, PUSD, "balanceOf", [FROM]);
  const won = yesNo ? 0 : winner, result = [isVoid ? WHOLE / 2n : yesNo && winner === 0 ? 0n : WHOLE], fixed = r.events.find((e) => e.do === "resolve")!.at;
  theirs("open", AGGREGATOR, "initializeRequest", [{ eventId: event, marketType: kind.type, targetContract: kind.module, resultLength: 1, reporterModules: [{ module: ours.address, initData: encodeAbiParameters([terms], [market]) }], reporterThreshold: 1, disputerModules: [{ module: NOBODY, initData: "0x" }], disputerThreshold: 1, arbitratorModule: NOBODY, arbitratorInitData: "0x", livenessWindow: WINDOW, finalizer: FINALIZER }], OPERATOR);
  theirs("fund", PUSD, "mint", [FROM, staked], kind.module);
  theirs("allow the stake", PUSD, "approve", [ROUTER, staked]);
  theirs("allow the positions", POSITIONS, "setApprovalForAll", [ROUTER, true]);
  for (const x of stakes) if (x.on === "the ranges") theirs("stake on the ranges", ROUTER, "horizontalSplit", [event, STAKE]);
  else theirs(`stake on ${x.on}`, ROUTER, "split", [condition(x.sides[0]!.index, 31), STAKE]);
  balance("staked");
  // Their window and their payout come right after the report. What arrives later is carried after both.
  const last = r.events.findIndex((e) => e.do === "resolve"), paidAt = fixed + WINDOW + 60;
  const live = (e: (typeof r.events)[number], i: number, when: number) => {
    if (e.do === "carry") add(`carry ${i}`, FROM, at("TickerzNumbers"), contract("TickerzNumbers").abi as Abi, "carry", [signed(e.report)], when, e.refusable);
    else add(e.do === "resolve" ? "report" : e.do, FROM, ours.address, abi, "report", [condition(won, 32), market], when, e.do === "too early");
  };
  r.events.slice(0, last + 1).forEach((e, i) => live(e, i, e.at));
  theirs("in the window", AGGREGATOR, "finalize", [condition(won, 32), result], FINALIZER);
  steps.at(-1)!.may = true;
  theirs("finalize", AGGREGATOR, "finalize", [condition(won, 32), result], FINALIZER, paidAt);
  r.events.slice(last + 1).forEach((e, i) => live(e, last + 1 + i, Math.max(e.at, paidAt + 1 + i)));
  sides.forEach((s, i) => { theirs(`redeem ${i}`, ROUTER, "redeem", [condition(s.index, 31), s.outcome, STAKE]); balance(`paid ${i}`); });

  const blockStateCalls = steps.map((s, i) => ({
    ...(i === 0 ? { stateOverrides: { [FROM]: { balance: toHex(10n ** 19n) } } } : {}),
    ...(s.time ? { blockOverrides: { time: toHex(s.time) } } : {}),
    calls: [{ from: s.from, to: s.to, input: s.data, gas: "0xf42400" }],
  }));
  const blocks = (await call("eth_simulateV1", [{ blockStateCalls }, "latest"])) as { calls: [Result] }[];
  const got = new Map(steps.map((s, i) => [s.name, blocks[i]!.calls[0]]));
  const errors = [...THEIRS, ...abi, ...(contract("TickerzResolver").abi as Abi)].filter((x) => x.type === "error") as Abi;
  const why = (name: string) => { const r = got.get(name)!; return r.status === "0x1" ? "accepted" : decodeErrorResult({ abi: errors, data: r.error?.data ?? r.returnData }).errorName; };
  for (const s of steps) if (!s.may && got.get(s.name)!.status !== "0x1") throw new Error(`${s.name}: ${JSON.stringify(got.get(s.name)!.error)}`);
  const early = got.has("too early");
  if ((early && why("too early") !== "NotReady") || why("in the window") !== "DisputeWindowActive") throw new Error(`paid too soon: ${why("too early")}, ${why("in the window")}`);
  const held = (name: string) => decodeFunctionResult({ abi: THEIRS, functionName: "balanceOf", data: got.get(name)!.returnData }) as bigint;
  const paid = sides.map((_, i) => held(`paid ${i}`) - held(i ? `paid ${i - 1}` : "staked"));
  if (held("staked") !== 0n || paid.some((p, i) => p !== (isVoid ? STAKE / 2n : sides[i]!.wins ? STAKE : 0n))) throw new Error(`the market paid wrong: ${held("staked")} left after staking, then ${paid}`);
  let i = 0;
  const pays = Object.fromEntries(stakes.map((x) => [x.on, Object.fromEntries(x.sides.map((s) => [s.name, Number(paid[i++]!) / Number(STAKE)]))]));
  return {
    chain: "Polygon, Polymarket Protocol V2", question: `${ask.question.ticker}, ${ask.question.period_start.slice(0, 10)} to ${ask.question.period_end.slice(0, 10)}`,
    number: number ? Number(value) / 10 ** decimals : null, answer: isVoid ? "void" : undefined, why: isVoid ? r.settled.why : undefined,
    a_second_too_soon: early ? "refused" : "not tried", in_their_window: "refused", pays, report_gas: Number(got.get("report")!.gasUsed),
  };
}

if (ran(import.meta.url)) {
  const [first, ...rest] = process.argv.slice(2), named = first !== undefined && first in KINDS, mode = named ? (first as Mode) : "ranges", given = named ? rest : first ? [first, ...rest] : [];
  const lines = given.length ? given : mode === "yesno" ? ["4.0"] : ["3.8", "3.9", "4.0", "4.1"];
  console.log(JSON.stringify(await polymarket(await october(lines[0]!), lines, mode), null, 1));
}
