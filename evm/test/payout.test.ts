import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { signed } from "../carry";
import { payout, periodName, rehearsal } from "../payout";
import { replay, SETUP, terms, type Ask } from "../replay";
import { reports } from "../reports";
import { questionId, seconds, seenWhenSigned, settle, type Keys, type Question } from "../settle";
import { contracts, PUBLISHER, read, RECOUNT, rng } from "./help";
import { file } from "./settle-make";
import { KEYS, made } from "./settle-made";

const question = (name: string) => JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), "utf8")) as Question;
const PAYS: Record<string, [bigint, bigint, bigint]> = { yes: [1n, 0n, 1n], no: [0n, 1n, 1n], void: [1n, 1n, 2n] };
const LATE = 400 * 86_400;

/** Lives through a replay on the contracts, with a market opened before the first report, and gives what the market paid. */
async function lived(ask: Ask, now: number) {
  const r = replay(ask, now), { numbers, deploy, clock } = await contracts(ask.keys.publisher, ask.keys.recount), resolver = await deploy("TickerzResolver", [numbers.address]), market = await deploy("ConditionalTokens");
  await market.call("prepareCondition", [resolver.address, questionId(r.question), 2n]);
  let last = now;
  for (const e of r.events) {
    assert.ok(e.at > last, "every block is later than the one before it");
    clock.now = BigInt(last = e.at);
    if (e.do === "too early") await assert.rejects(resolver.call("resolve", [market.address, terms(r)]), { message: "NotReady" });
    else if (e.do === "resolve") await resolver.call("resolve", [market.address, terms(r)]);
    if (e.do === "carry") await (async () => numbers.call("carry", [signed(e.report)]))().catch((x) => assert.ok(e.refusable, `the contract refused a report settle.ts takes: ${x.message}`));
  }
  assert.deepEqual(await market.call("paid", [resolver.address, questionId(r.question)]), PAYS[r.settled.answer]);
  return r;
}

/** The answer where the question stood, long after everything came. */
const stood = ({ question: q, seen, keys }: Ask) => settle(q, seen, Math.max(seconds(q.deadline), ...seen.map((s) => s.at)) + LATE, keys);

test("every case in settle-cases.json pays the same once it is moved in time, and not a second sooner", async () => {
  let moved = 0;
  const other: string[] = [];
  for (const c of file.cases) {
    const keys = file.keys[c.keys ?? "test"] as Keys, seen = c.seen.map((s) => ({ report: file.reports[s.report]!, at: s.at })).filter((s) => Number.isFinite(s.at)), ask = { question: c.question, seen, keys };
    const was = stood(ask), r = await lived(ask, 1_900_000_000).catch((e: Error) => { assert.match(e.message, /^moved in time, the question would pay/); other.push(c.name); });
    if (!r) continue;
    assert.deepEqual([r.settled.answer, r.settled.why, r.settled.report], [was.answer, was.why, was.report], c.name);
    if (r.moved) moved++;
  }
  assert.ok(moved > 50);
  // Dated after it came, it is refused where it stands. Moved forward it would pay, so it is not played.
  assert.deepEqual(other, ["refused: a report that says it was signed later than it came"]);
});

test("questions made at random pay the same once they are moved in time", async () => {
  const r = rng(77), left = new Map(["yes above", "no not_above", ...["no_recounted_number", "came_late", "corrected_in_time", "not_settleable", "other_decimals", "signed_before_the_period_ended"].map((w) => `void ${w}`)].map((w) => [w, Number(process.env.ROUNDS ?? 1) * 2]));
  for (let i = 0; i < 5_000 && [...left.values()].some((n) => n > 0); i++) {
    const { q, seen } = made(r), ask = { question: q, seen, keys: KEYS }, was = stood(ask), why = `${was.answer} ${was.why}`;
    if (!((left.get(why) ?? 0) > 0)) continue;
    left.set(why, left.get(why)! - 1);
    const now = (await lived(ask, 1_900_000_000 + i)).settled;
    assert.deepEqual([now.answer, now.why, now.report], [was.answer, was.why, was.report], `round ${i}`);
  }
  assert.deepEqual([...left].filter(([, n]) => n > 0), []);
});

test("nothing is moved back, and what comes first leaves time to open the market", () => {
  const ask = rehearsal(question("formd-question.json"), "950"), first = ask.seen[0]!.at;
  assert.equal(replay(ask, first - 10 * SETUP).moved, 0);
  assert.equal(replay(ask, first).moved, SETUP);
});

test("a $FORMD question pays on a number above its line, and not on a tie", async () => {
  const q = question("formd-question.json");
  for (const [value, answer] of [["901", "yes"], ["900", "no"], ["0", "no"]] as const) assert.equal((await lived(rehearsal(q, value), 1_798_000_000)).settled.answer, answer);
  assert.deepEqual(periodName(q), { period: "2027-01-02", cadence: "week" });
  // The rule that counts it now, as the public recount has it.
  assert.throws(() => rehearsal(q, "900.5"), /at most 0 decimal places/);
});

test("the example question is about a real number, and the answer the README gives is the one it has", () => {
  const keys = { publisher: PUBLISHER, recount: RECOUNT }, q = question("settle-question.json"), s = settle(q, seenWhenSigned([{ report: read("unemp-2026-10-01.json") }], keys), seconds("2026-12-31T00:00:00Z"), keys);
  assert.deepEqual([s.answer, s.why], ["yes", "above"]);
  assert.ok(readFileSync(new URL("../../README.md", import.meta.url), "utf8").includes("The answer here is yes: the signed number is 4.1 percent."));
});

test("a period is named the way tickerz.com names it, and no other span is one", () => {
  const span = (period_start: string, period_end: string) => () => periodName({ period_start: `${period_start}T00:00:00Z`, period_end: `${period_end}T00:00:00Z` });
  assert.deepEqual(span("2026-10-01", "2026-11-01")(), { period: "2026-10-01", cadence: "month" });
  assert.deepEqual(span("2026-12-01", "2027-01-01")(), { period: "2026-12-01", cadence: "month" });
  assert.deepEqual(span("2026-12-30", "2026-12-31")(), { period: "2026-12-30", cadence: "day" });
  for (const bad of [span("2026-12-27", "2027-01-02"), span("2026-10-02", "2026-11-02"), span("2026-10-01", "2026-12-01"), span("2026-10-01", "2026-10-01")]) assert.throws(bad, /a day, a week or a month/);
});

test("only the site's own word for no report yet is taken as waiting", async (t) => {
  const answers = (status: number, body: unknown) => t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(body), { status, headers: { age: "40" } }));
  const q = question("formd-question.json");
  answers(404, { error: "no_report" });
  const waits = (await payout(q, {})) as { answer: string; waiting: string };
  assert.deepEqual([waits.answer, waits.waiting], ["open", "FORMD 2027-01-02: Tickerz has signed no number for it yet"]);
  answers(404, { error: "not_found" });
  await assert.rejects(payout(q, {}), /answered 404/);
  answers(503, { error: "no_report" });
  await assert.rejects(reports("FORMD", "2027-01-02"), /answered 503/);
  // The number is there, under a rule the question does not name.
  const report = read("unemp-2026-10-01.json"), asked = { ...question("settle-question.json"), rule: q.rule, deadline: "2099-01-01T00:00:00Z" };
  answers(200, { report });
  const other = (await payout(asked, {})) as { answer: string; waiting: string };
  assert.equal(other.answer, "open");
  assert.match(other.waiting, /signed under another rule, 4b17d1f2/);
});

test("an option that would play something else than was asked is refused before anything is fetched", async (t) => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("fetched"); });
  const q = question("formd-question.json");
  await assert.rejects(payout(q, { on: "solana" }), /--on takes/);
  await assert.rejects(payout(q, { on: "toString" }), /--on takes/);
  await assert.rejects(payout(q, { lines: "1,2" }), /are for --on polymarket/);
  await assert.rejects(payout(q, { on: "polymarket", ladder: true }), /needs --lines/);
  await assert.rejects(payout({ ...q, above: "1,000" }, {}), /plain number/);
});
