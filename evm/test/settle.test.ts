import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { signed, type Envelope } from "../carry";
import { onchain, questionId, scaled, settle, type Keys, type Question, type Seen, type Settled } from "../settle";
import { contracts, RULE, rng } from "./help";
import { file, text } from "./settle-make";
import { KEYS, made, START } from "./settle-made";

/** The contract's answer to the same question after the same reports arrived at the same moments. */
async function contractSays(q: Question, seen: readonly Seen[], now: number, keys: Keys) {
  const { numbers, deploy, clock } = await contracts(keys.publisher, keys.recount);
  const resolver = await deploy("TickerzResolver", [numbers.address]), o = onchain(q);
  let refused = 0;
  for (const s of [...seen].sort((a, b) => a.at - b.at)) {
    if (s.at > now) continue;
    clock.now = BigInt(s.at);
    // carry.ts refuses a text that does not hash to what was signed, before there is anything to send.
    try { await numbers.call("carry", [signed(s.report, keys.recount, s.provisional ?? undefined)]); } catch { refused++; }
  }
  clock.now = BigInt(now);
  assert.equal(await resolver.call("questionId", [o]), questionId(q));
  try {
    const [yes, no, hash] = await resolver.call("answer", [o]);
    return { answer: yes && no ? "void" : yes ? "yes" : "no", report: yes && no ? null : hash.slice(2), refused };
  } catch (e) {
    assert.equal((e as Error).message, "NotReady");
    return { answer: "open", report: null, refused };
  }
}
const short = (s: Settled) => ({ answer: s.answer, report: s.answer === "yes" || s.answer === "no" ? s.report : null, refused: s.refused.length });

test("every case in settle-cases.json pays what it says, here and in the contract", async () => {
  assert.equal(readFileSync(new URL("../settle-cases.json", import.meta.url), "utf8"), text, "run npx tsx test/settle-make.ts");
  assert.ok(file.cases.length >= 30);
  for (const c of file.cases) {
    const seen = c.seen.map((s) => ({ report: file.reports[s.report]!, provisional: s.provisional ? file.reports[s.provisional]! : null, at: s.at })), keys = file.keys[c.keys ?? "test"];
    const { refused, ...mine } = settle(c.question, seen, c.now, keys);
    assert.deepEqual(mine, c.pays, c.name);
    assert.equal(refused.length > 0, c.name.startsWith("refused"), `${c.name}: ${JSON.stringify(refused)}`);
    assert.equal(questionId(c.question), c.question_id);
    assert.deepEqual(short({ ...mine, refused }), await contractSays(c.question, seen, c.now, keys), c.name);
  }
});

test("on questions made at random, this and the contract never disagree, for every reason an answer can have", async () => {
  // Drawn until each reason has its share, so the rare ones are tried as often as the common ones. ROUNDS=40 tries more.
  const each = Number(process.env.ROUNDS ?? 1), r = rng(41), tried = new Map<string, number>();
  for (let i = 0; i < 20_000 && [...tried.values()].filter((n) => n >= each).length < 14; i++) {
    const { q, seen, moments } = made(r), now = moments[Math.floor(r() * moments.length)]!, mine = settle(q, seen, now, KEYS), why = `${mine.answer} ${mine.why}`;
    if ((tried.get(why) ?? 0) >= each) continue;
    tried.set(why, (tried.get(why) ?? 0) + 1);
    assert.deepEqual(short(mine), await contractSays(q, seen, now, KEYS), `round ${i}: ${JSON.stringify({ q, now, mine, seen: seen.map((s) => [s.report.report.status, s.at, !!s.provisional]) })}`);
  }
  for (const why of ["yes above", "no not_above", "open waiting_for_the_number", "open waiting_for_corrections", ...["no_recounted_number", "came_late", "corrected_in_time", "not_settleable", "other_decimals", "signed_before_the_period_ended"].map((w) => `void ${w}`)]) {
    assert.ok((tried.get(why) ?? 0) >= each, `${why} was tried ${tried.get(why) ?? 0} times: ${JSON.stringify([...tried])}`);
  }
});

test("once a question pays, it pays the same at every later moment, whatever comes", () => {
  const r = rng(97);
  let paid = 0;
  for (let i = 0; i < 400; i++) {
    const { q, seen, moments } = made(r);
    let first: string | null = null;
    for (const t of [...moments, START + 1000 * 3600]) {
      const { answer, report } = short(settle(q, seen, t, KEYS));
      if (first) assert.equal(`${answer} ${report}`, first, `round ${i}`);
      else if (answer !== "open") first = `${answer} ${report}`;
    }
    assert.ok(first, "a question is answered once its deadline and the day after are over");
    if (!first.startsWith("void")) paid++;
  }
  assert.ok(paid > 30, `only ${paid} paid yes or no`);
});

test("a question that is not written one way is refused, never guessed", () => {
  assert.equal(scaled("4.1", 1), 41n);
  assert.equal(scaled("-0.5", 2), -50n);
  assert.equal(scaled("119000", 0), 119000n);
  for (const [t, d] of [["4.15", 1], ["1e3", 0], ["1,000", 0], [" 4", 0], ["04", 0], ["", 0], ["4.", 1], ["9223372036854775808", 0], ["4", 13]] as const) assert.throws(() => scaled(t, d), Error, `${t} ${d}`);
  const q: Question = { ticker: "TEST", rule: RULE, period_start: "2026-11-01T00:00:00Z", period_end: "2026-12-01T00:00:00Z", above: "4", decimals: 0, deadline: "2026-12-20T00:00:00Z" };
  for (const bad of [{ ticker: "test" }, { rule: "ab" }, { deadline: "2026-12-20" }, { period_end: "2026-12-01T00:00:00+02:00" }, { period_start: "soon" }]) assert.throws(() => onchain({ ...q, ...bad }), Error, JSON.stringify(bad));
});
