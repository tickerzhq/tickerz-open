import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { signed } from "../carry";
import { payout, periodName, rehearsal, stands } from "../payout";
import { replay, SETUP, terms, type Ask } from "../replay";
import { seenBy } from "../recounts";
import { recountIn, reports, seenOnChain, utc } from "../reports";
import { questionId, seconds, settle, type Keys, type Question } from "../settle";
import { bare, contracts, finalOf, PUBLISHER, read, RECOUNT, report, rng, seal, type Fields } from "./help";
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
  const keys = { publisher: PUBLISHER, recount: RECOUNT }, q = question("settle-question.json"), real = read("unemp-2026-10-01.json"), at = "2026-12-31T16:52:58Z";
  const seen = seenBy([{ report: real }], PUBLISHER, RECOUNT, "", recountIn([{ report: real }])), says = (now: number) => { const a = settle(q, seen, now, keys); return [a.answer, a.why, utc(a.fixed_at!)]; };
  assert.deepEqual([says(seconds(at) - 1), says(seconds(at))], [["open", "waiting_for_corrections", at], ["yes", "above", at]]);
  assert.ok(readFileSync(new URL("../../README.md", import.meta.url), "utf8").includes("The answer here is yes from December 31, 2026 at 16:52:58 UTC, a day after the recount signed: the number is 4.1 percent. Before that it is open."));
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
  await assert.rejects(payout({ ...q, deadline: "2027-01-03T00:00:00Z" }, {}), /could only be void/);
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

/** Reports on one $TEST month, signed by the test keys, and a question they answer. */
const monthly = (o: Partial<Question> = {}): Question => ({ ticker: "TEST", rule: "ab".repeat(32), period_start: "2026-11-01T00:00:00Z", period_end: "2026-12-01T00:00:00Z", above: "4", decimals: 0, deadline: "2026-12-31T00:00:00Z", ...o });
const T = (t: string) => seconds(`${t}Z`), first = seal(report()), final = finalOf(first), out = T("2026-12-05T15:10:12"), HOUR = 3_600;
const corrected = (at: string, o: Fields = {}) => seal(report({ status: "corrected", corrects: final.hash, published_at: `${at}.000Z`, value: "1", ...o }));
const state = (now: number, seen: Ask["seen"], o: Partial<Question> = {}) => { const { question_id: _, at: __, ...s } = stands({ question: monthly(o), seen, keys: KEYS }, now); return s; };

test("a recount counts from when it was signed: an answer waits its day from then, and one signed late does not pay", async () => {
  const real = read("unemp-2026-10-01.json") as { hash: string }, seen = await seenOnChain([{ report: real as never }]), q = question("settle-question.json"), keys = { publisher: PUBLISHER, recount: RECOUNT };
  // Dated November 7. The recount signed it on December 30 at 16:52:58, as its file in finals/ says.
  const signedAt = T("2026-12-30T16:52:58");
  assert.deepEqual(seen.map((s) => [s.at === signedAt, !!s.report.final_cosignature]), [[false, false], [true, true]]);
  const at = (now: number, deadline = q.deadline) => { const s = stands({ question: { ...q, deadline }, seen, keys }, now); return [s.answer, s.why, s.fixed_at]; };
  assert.deepEqual(at(signedAt + HOUR), ["open", "waiting_for_corrections", "2026-12-31T16:52:58Z"]);
  assert.deepEqual(at(signedAt + 24 * HOUR), ["yes", "above", "2026-12-31T16:52:58Z"]);
  assert.deepEqual(at(signedAt + HOUR, "2026-12-01T00:00:00Z"), ["void", "came_late", "2026-12-01T00:00:00Z"]);
});

test("a recount's signature with no dated file is an error, and a file is used before tickerz.com shows the signature", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("no", { status: 404 }));
  await assert.rejects(seenOnChain([{ report: final }]), /when the recount signed is not known/);
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ signature: "1".repeat(64), at: "2026-12-05T15:10:12.000Z" })));
  await assert.rejects(seenOnChain([{ report: final }]), /not that key's signature/);
  t.mock.method(globalThis, "fetch", async () => new Response("no", { status: 404 }));
  assert.equal((await seenOnChain([{ report: bare(final) }])).length, 1, "no file, no signature: not recounted yet");
  t.mock.method(globalThis, "fetch", async () => new Response("no", { status: 500 }));
  await assert.rejects(seenOnChain([{ report: bare(final) }]), /answered 500/);
  const real = read("unemp-2026-10-01.json") as { hash: string }, both = await seenOnChain([{ report: bare(real as never) }]);
  assert.deepEqual(both.map((s) => !!s.report.final_cosignature), [false, true]);
});

test("what an open question is waiting for is said as it is", () => {
  const says = (now: number, seen: Ask["seen"], o: Partial<Question> = {}) => state(now, seen, o) as { ready: boolean; waiting?: string; played_as?: string };
  const plain = { report: bare(final), at: out }, later = out + 48 * HOUR;
  assert.match(says(later, [{ report: first, at: out - 24 * HOUR }]).waiting!, /not final yet$/);
  assert.match(says(later, [plain]).waiting!, /signed the final number, and its recount has not signed it yet$/);
  // A correction is filed under the number it corrects, whatever rule it is counted under. The question can still take that number.
  for (const c of [corrected("2026-12-06T10:00:00"), corrected("2026-12-06T10:00:00", { rule: { hash: "ee".repeat(32), version: 2 } })]) assert.match(says(later, [plain, { report: c, at: T("2026-12-06T10:00:00") }]).waiting!, /and a correction of it, and its recount/);
  const never = seal(report({ settleable: false }));
  assert.match(says(later, [{ report: bare(finalOf(never)), at: out }]).waiting!, /will be void$/);
  assert.match(says(later, [{ report: never, at: out - 24 * HOUR }]).waiting!, /not final yet.*A later one may$/);
  // Just after the deadline a recount signed in time may not be public. With no final number there is nothing it could have signed.
  const passed = T("2026-12-31T00:30:00");
  assert.deepEqual([says(passed, [plain]).ready, (says(passed, [plain]) as { answer?: string }).answer], [false, "open"]);
  assert.match(says(passed, [plain]).waiting!, /Ask again after 2026-12-31T01:11:00Z$/);
  for (const [now, seen] of [[passed + HOUR, [plain]], [passed, []], [passed, [{ report: first, at: out }]]] as const) assert.deepEqual([(says(now, seen) as { answer?: string }).answer, says(now, seen).ready], ["void", true]);
  assert.match(says(later, [plain], { rule: "cd".repeat(32) }).waiting!, /signed under another rule, abab/);
  // Signed inside the last run: nothing is decided on it yet, and the recount is not said to be missing.
  assert.match(says(out + 60, [{ report: final, at: out + 120 }]).waiting!, /^TEST 2026-11-01: something was signed at 2026-12-05T15:12:12Z\. Ask again after 2026-12-05T15:23:12Z$/);
});

test("a market is played as what it can still become, and a correction that is in is not left out", () => {
  const number = { report: final, at: out }, fix = { report: corrected("2026-12-05T20:00:00"), at: T("2026-12-05T20:00:00") }, soon = out + 6 * HOUR, late = T("2027-01-02T00:00:00");
  assert.deepEqual(state(soon, [number]), { answer: "open", why: "waiting_for_corrections", fixed_at: "2026-12-06T15:10:12Z", ready: true, played_as: "if no correction comes" });
  assert.deepEqual(state(soon, [number, fix]), { answer: "open", why: "corrected_in_time", fixed_at: null, ready: true, played_as: "void at its deadline, 2026-12-31T00:00:00Z" });
  assert.equal(state(late, [number, fix]).answer, "void");
  assert.deepEqual(state(late, []), { answer: "void", why: "no_recounted_number", fixed_at: "2026-12-31T00:00:00Z", ready: true });
});

test("a report on the very second before the answer is fixed leaves no second to try too soon, and the market still pays", async () => {
  const seen = [{ report: finalOf(seal(report({ settleable: false }))), at: T("2026-12-30T23:59:59") }], r = await lived({ question: monthly(), seen, keys: KEYS }, out);
  assert.deepEqual([r.settled.answer, r.settled.why, r.events.map((e) => e.do)], ["void", "not_settleable", ["carry", "resolve"]]);
});

test("a rehearsal's number is final three days after its period ends", () => {
  const q = question("formd-question.json"), s = settle(q, rehearsal(q, "950").seen, T("2027-02-01T00:00:00"), KEYS);
  assert.deepEqual([s.answer, s.fixed_at], ["yes", T("2027-01-07T00:00:00")]);
});
