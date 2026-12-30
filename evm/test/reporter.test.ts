/** TickerzReporter against a stand-in aggregator: which range wins, when, and who may say so. No network. */
import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { decodeEventLog, encodeAbiParameters, type Hex } from "viem";
import { signed, tickerBytes } from "../carry";
import { built } from "./chain";
import { fails, finalOf, report, RULE, seal, testing } from "./help";

const WHOLE = 1_000_000n, YES_NO = 0, ONE_BY_ONE = 1, AT_ONCE = 2, LADDER = 3, LADDER_ONE_BY_ONE = 4;
const terms = (built.TickerzReporter!.abi.find((x) => x.type === "function" && x.name === "report") as { inputs: readonly any[] }).inputs[1];
/** An event as Polymarket numbers them: its kind, a hash, and how many slots it has. */
const eventId = (kind: number, n: number, slots = 128) => `0x${kind === YES_NO ? "01" : kind < LADDER ? "02" : "04"}${n.toString(16).padStart(32, "0")}${(kind === YES_NO ? 0 : slots).toString(16).padStart(4, "0")}${"00".repeat(10)}` as Hex;
const condition = (event: Hex, range = 0) => `${event}${range.toString(16).padStart(4, "0")}00` as Hex;

async function setup(value = "4") {
  const t = await testing(), resolver = await t.deploy("TickerzResolver", [t.numbers.address]), oracle = await t.deploy("OracleAggregator");
  const reporter = await t.deploy("TickerzReporter", [resolver.address, oracle.address]);
  const id = await t.numbers.call("idOf", [tickerBytes("TEST"), `0x${RULE}`]), final = finalOf(seal(report({ value })));
  let n = 0;
  const open = async (kind: number, lines: bigint[], more: { decimals?: number; slots?: number; periodStart?: number; periodEnd?: number; deadline?: number } = {}) => {
    const { slots = kind >= LADDER ? lines.length + 1 : undefined, ...rest } = more, m = { id, periodStart: 1793491200, periodEnd: 1796083200, decimals: 0, deadline: Number(t.clock.now) + 100_000, lines, ...rest }, event = eventId(kind, ++n, slots);
    await oracle.call("open", [event, kind, reporter.address, encodeAbiParameters([terms], [m])]);
    const say = (range = 0) => reporter.call("report", [condition(event, range), m]);
    return { m, event, say, got: async (range = 0) => { await say(range); return oracle.call("result", [condition(event, range)]); } };
  };
  return { ...t, oracle, reporter, open, carry: () => t.numbers.call("carry", [signed(final)]) };
}

test("a yes or no market: yes above the line, no on a tie, and nothing before the day is over", async () => {
  const { clock, open, carry, oracle } = await setup();
  const yes = await open(YES_NO, [3n]), tie = await open(YES_NO, [4n]);
  await fails(yes.say(), "NotReady");
  await carry();
  clock.now += 86_399n;
  await fails(yes.say(), "NotReady");
  clock.now += 1n;
  assert.equal(await yes.got(), WHOLE);
  assert.equal(await tie.got(), 0n);
  await fails(yes.say(), "AlreadyVoted");
  assert.equal(await oracle.call("told", [condition(yes.event)]), true);
});

test("ranges: exactly one wins, the one the number is in, for numbers on, between and outside the lines", async () => {
  const lines = [-3n, 0n, 1n, 7n];
  for (const [value, wins] of [["-4", 0], ["-3", 0], ["-2", 1], ["0", 1], ["1", 2], ["2", 3], ["7", 3], ["8", 4], ["9223372036854775807", 4], ["-9223372036854775808", 0]] as const) {
    const { clock, open, carry } = await setup(value), each = await open(ONE_BY_ONE, lines), once = await open(AT_ONCE, lines), ladder = await open(LADDER, lines), rungs = await open(LADDER_ONE_BY_ONE, lines);
    await carry();
    clock.now += 86_400n;
    for (const m of [each, rungs]) {
      const paid = [];
      for (let i = 0; i <= lines.length; i++) paid.push(await m.got(i));
      assert.deepEqual(paid, lines.concat(0n).map((_, i) => (i === wins ? WHOLE : 0n)), value);
      await fails(m.say(m === each ? 128 : lines.length + 1), "NoSuchRange");
    }
    for (const m of [once, ladder]) assert.equal(await m.got(), BigInt(wins), value);
  }
});

/** Answers from the proved model, lean/Ranges.lean, which scripts/lean-differential.ts writes and checks. */
const RANGES = JSON.parse(readFileSync(new URL("./fixtures/ranges.json", import.meta.url), "utf8")) as { number: string | null; markets: { kind: number; slots: number; lines: string[]; pays?: Record<string, string> }[] }[];

test("the contract takes the markets the proved model takes, and gives the model's answer for every condition", async () => {
  let answers = 0;
  for (const { number, markets } of RANGES) {
    const { clock, open, carry, reporter } = await setup(number ?? "4"), taken = [];
    // A line with more decimals than the number makes the question void.
    const more = number === null ? { decimals: 1 } : {};
    for (const x of markets) {
      const opening = open(x.kind, x.lines.map(BigInt), { ...more, slots: x.slots });
      if (x.pays) taken.push({ x, m: await opening });
      else await fails(opening, "BadLines");
    }
    await carry();
    clock.now += 100_000n;
    for (const { x, m } of taken) for (const [range, pays] of Object.entries(x.pays!)) {
      const asked = reporter.call("resultOf", [condition(m.event, Number(range)), m.m]);
      if (pays === "void") await fails(asked, "Void");
      else if (pays === "none") await fails(asked, "NoSuchRange");
      else assert.equal((await asked)[0], BigInt(pays), JSON.stringify([number, x, range]));
      answers++;
    }
  }
  assert.ok(answers > 400, `${answers} answers`);
});

test("a slot past the last range pays nothing, so every condition of the market can be settled", async () => {
  const { clock, open, carry } = await setup("9"), exact = await open(ONE_BY_ONE, [1n, 2n], { slots: 3 }), spare = await open(ONE_BY_ONE, [1n, 2n], { slots: 5 });
  await fails(spare.say(3), "NotReady");
  await carry();
  clock.now += 86_400n;
  for (const [m, slots] of [[exact, 3], [spare, 5]] as const) {
    const paid = [];
    for (let i = 0; i < slots; i++) paid.push(await m.got(i));
    assert.deepEqual(paid, [0n, 0n, WHOLE, 0n, 0n].slice(0, slots));
    await fails(m.say(slots), "NoSuchRange");
  }
});

test("a void yes or no market pays half, and a void one with ranges is left to the market's arbitrator", async () => {
  const { clock, open, carry } = await setup();
  const markets = [await open(YES_NO, [3n], { decimals: 1 }), await open(YES_NO, [3n], { periodStart: 1793491201 })], ranges = [];
  for (const kind of [ONE_BY_ONE, AT_ONCE, LADDER, LADDER_ONE_BY_ONE]) ranges.push(await open(kind, [3n], { decimals: 1 }));
  await carry();
  clock.now += 99_999n;
  for (const m of [...markets, ...ranges]) await fails(m.say(), "NotReady");
  clock.now += 1n;
  for (const m of markets) assert.equal(await m.got(), WHOLE / 2n);
  for (const m of ranges) await fails(m.say(), "Void");
});

test("only the aggregator opens a market, once, with lines in order, dates in order and a slot for every range", async () => {
  const { clock, open, carry, oracle, reporter } = await setup();
  const m = await open(ONE_BY_ONE, [3n, 5n]), data = encodeAbiParameters([terms], [m.m]);
  // Whoever reports finds the terms in this event.
  const [log] = oracle.logs(), opened = decodeEventLog({ abi: built.TickerzReporter!.abi, data: log!.data, topics: log!.topics as [Hex] }) as unknown as { eventName: string; args: Record<string, unknown> };
  assert.equal(log!.address, reporter.address.toLowerCase());
  assert.deepEqual([opened.eventName, opened.args], ["Opened", { eventId: m.event, id: m.m.id, periodStart: m.m.periodStart, market: m.m }]);
  await fails(reporter.call("initializeReporterModule", [m.event, data]), "NotTheAggregator");
  await fails(reporter.call("updateRules", [condition(m.event), "0x"]), "NotTheAggregator");
  await oracle.call("edit", [reporter.address]);
  await fails(oracle.call("open", [m.event, ONE_BY_ONE, reporter.address, data]), "AlreadyOpened");
  for (const [kind, lines, slots] of [[YES_NO, [], 0], [YES_NO, [1n, 2n], 0], [ONE_BY_ONE, [], 128], [ONE_BY_ONE, [2n, 2n], 128], [AT_ONCE, [2n, 1n], 128], [ONE_BY_ONE, [1n, 2n], 2], [AT_ONCE, [1n, 2n], 2], [LADDER, [1n, 2n], 2], [LADDER, [1n, 2n], 4], [LADDER_ONE_BY_ONE, [1n, 2n], 4]] as const) await fails(open(kind, [...lines], { slots }), "BadLines");
  await fails(open(5, [1n, 2n]), "UnknownKind");
  const now = Number(clock.now);
  for (const dates of [{ periodStart: 1796083200 }, { periodStart: now + 10, periodEnd: now + 20, deadline: now + 20 }, { deadline: now }]) await fails(open(YES_NO, [1n], dates), "BadDates");
  await open(YES_NO, [1n], { deadline: now + 1 });
  // The terms given to report have to be the ones the market was opened with, for that market.
  await carry();
  clock.now += 86_400n;
  await fails(reporter.call("report", [condition(m.event), { ...m.m, lines: [3n, 4n] }]), "OtherTerms");
  await fails(reporter.call("report", [condition(eventId(ONE_BY_ONE, 999)), m.m]), "OtherTerms");
  assert.equal(await m.got(1), WHOLE);
});
