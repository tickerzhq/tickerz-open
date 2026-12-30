import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { base58, canonical, hex, signed, type Envelope } from "../carry";
import { onchain, questionId, read as readIt, reportWith, scaled, seconds, seenWhenSigned, settle, type Keys, type Question, type Seen, type Settled } from "../settle";
import { createHash } from "node:crypto";
import { ed25519, ED25519_TORSION_SUBGROUP } from "@noble/curves/ed25519.js";
import { address, contracts, finalOf, recounted, report, RULE, rng, seal, secret, to58, type Fields } from "./help";
import { random } from "./help";
import { chain } from "./chain";
import { sign as signWith } from "./signing";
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
    try { await numbers.call("carry", [signed(s.report)]); } catch { refused++; }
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
    const seen = c.seen.map((s) => ({ report: file.reports[s.report]!, at: s.at })), keys = file.keys[c.keys ?? "test"];
    const { refused, ...mine } = settle(c.question, seen, c.now, keys);
    assert.deepEqual(mine, c.pays, c.name);
    assert.equal(refused.length > 0, c.name.startsWith("refused"), `${c.name}: ${JSON.stringify(refused)}`);
    assert.equal(questionId(c.question), c.question_id);
    assert.deepEqual(short({ ...mine, refused }), await contractSays(c.question, seen, c.now, keys), c.name);
  }
});

test("on questions made at random, this and the contract never disagree, for every reason an answer or a refusal can have", async () => {
  // Drawn until each reason has its share, so the rare ones are tried as often as the common ones. ROUNDS=40 tries more.
  const answers = ["yes above", "no not_above", "open waiting_for_the_number", "open waiting_for_corrections", ...["no_recounted_number", "came_late", "corrected_in_time", "not_settleable", "other_decimals", "signed_before_the_period_ended"].map((w) => `void ${w}`)];
  const refusals = ["already_here", "not_newer", "not_the_one_it_corrects", "wrong_time", "only_a_final_report_is_recounted", "not_signed_by_tickerz", "not_signed_by_the_recount"].map((w) => `refused ${w}`);
  const each = Number(process.env.ROUNDS ?? 1), r = rng(41), left = new Map([...answers, ...refusals].map((w) => [w, each]));
  for (let i = 0; i < 20_000 && [...left.values()].some((n) => n > 0); i++) {
    const { q, seen, moments } = made(r), now = moments[Math.floor(r() * moments.length)]!, mine = settle(q, seen, now, KEYS), why = [`${mine.answer} ${mine.why}`, ...new Set(mine.refused.map((x) => `refused ${x.why}`))];
    if (!why.some((w) => (left.get(w) ?? 0) > 0)) continue;
    for (const w of why) if (left.has(w)) left.set(w, left.get(w)! - 1);
    assert.deepEqual(short(mine), await contractSays(q, seen, now, KEYS), `round ${i}: ${JSON.stringify({ q, now, mine, seen: seen.map((s) => [s.report.report.status, s.at, !!s.report.final_cosignature]) })}`);
  }
  assert.deepEqual([...left].filter(([, n]) => n > 0), [], "every reason is tried");
});

test("once a question pays, it pays the same at every later moment, from the moment it says and not a second sooner", () => {
  const r = rng(97);
  let paid = 0;
  for (let i = 0; i < 400; i++) {
    const { q, seen, moments } = made(r);
    let first: string | null = null;
    for (const t of [...moments, START + 1000 * 3600]) {
      const now = settle(q, seen, t, KEYS), { answer, report } = short(now);
      if (answer !== "open" && !first) {
        assert.equal(settle(q, seen, now.fixed_at!, KEYS).answer, answer, `round ${i}`);
        assert.equal(settle(q, seen, now.fixed_at! - 1, KEYS).answer, "open", `round ${i}: ${now.why}`);
      }
      if (first) assert.equal(`${answer} ${report}`, first, `round ${i}`);
      else if (answer !== "open") first = `${answer} ${report}`;
    }
    assert.ok(first, "a question is answered once its deadline and the day after are over");
    if (!first.startsWith("void")) paid++;
  }
  assert.ok(paid > 30, `only ${paid} paid yes or no`);
});

const Q: Question = { ticker: "TEST", rule: RULE, period_start: "2026-11-01T00:00:00Z", period_end: "2026-12-01T00:00:00Z", above: "4", decimals: 0, deadline: "2026-12-20T00:00:00Z" };
const F = seconds("2026-12-05T15:10:12Z"), DUE = seconds(Q.deadline);
/** A final report with the recount's signature, with odd fields put in before it is signed. */
const pair = (o: Fields = {}, last: Fields = {}): Seen => { const p = seal(report(o)); return { report: finalOf(p, last), at: F }; };

/** A final report whose text is this many bytes. */
const long = (size: number): Seen => { const at = (n: number) => pair({ sources: [{ provider: "a".repeat(n) }] }, {}); return at(size - canonical(at(0).report.report).length); };

/** The publisher's signature with a point of order 8 added to R. A check that clears the cofactor takes it. */
function loose(hash: string): string {
  const P = ed25519.Point, n = P.Fn.ORDER, le = (b: Uint8Array) => BigInt(`0x${Buffer.from(b).reverse().toString("hex")}`), half = Buffer.from(createHash("sha512").update(secret(1)).digest().subarray(0, 32));
  half[0]! &= 248; half[31]! &= 127; half[31]! |= 64;
  const a = le(half) % n, R = P.BASE.multiply(123456789n).add(P.fromHex(ED25519_TORSION_SUBGROUP[1]!)).toBytes(), A = P.BASE.multiply(a).toBytes(), m = Buffer.concat([Buffer.from("tickerz-report-v1:"), Buffer.from(hash, "hex")]);
  const k = le(createHash("sha512").update(R).update(A).update(m).digest()) % n;
  return to58(Buffer.concat([R, Buffer.from(((123456789n + k * a) % n).toString(16).padStart(64, "0"), "hex").reverse()]));
}

test("a report in an odd shape is read, or refused, just as the contract does", async () => {
  const plain = pair(), f = plain.report, zero = "00".repeat(32), under = pair({ rule: { hash: zero, version: 1 } });
  assert.ok(ed25519.verify(base58(loose(f.hash), 64), Buffer.concat([Buffer.from("tickerz-report-v1:"), Buffer.from(f.hash, "hex")]), ed25519.getPublicKey(secret(1)), { zip215: false }), "the looser check takes it, or this case tests nothing");
  const odd: [string, Seen[], Settled["answer"], Partial<Question>?][] = [
    ["a value written -0", [pair({ value: "-0" })], "void", { above: "-1" }],
    ["a ticker in a list", [pair({ ticker: ["TEST"] })], "void"],
    ["a rule hash in a list", [pair({ rule: { hash: [RULE], version: 1 } })], "void"],
    ["thousandths that are not digits", [pair({}, { published_at: "2026-12-05T15:10:12.abcZ" })], "void"],
    ["hour 24", [pair({}, { published_at: "2026-12-05T24:00:00.000Z" })], "void"],
    ["a day past the end of its month", [{ ...pair({ published_at: "2026-11-30T00:00:00.000Z" }, { published_at: "2026-11-31T00:00:00.000Z" }) }], "void"],
    ["the last day of a leap February", [pair({ period_start: 1709164800, published_at: "2024-02-29T00:00:00.000Z" }, { published_at: "2024-02-29T00:00:01.000Z" })], "yes", { period_start: "2024-02-29T00:00:00Z", period_end: "2024-02-29T00:00:01Z" }],
    ["the same day in a year that has none", [pair({}, { published_at: "2027-02-29T00:00:01.000Z" })], "void"],
    ["a unit with a letter outside ASCII", [pair({ unit: "é 日本" })], "void"],
    ["a source with a letter outside ASCII", [pair({ sources: [{ provider: "é" }] })], "void"],
    ["a report of 3,072 bytes", [long(3072)], "yes"],
    ["a report of 3,073 bytes", [long(3073)], "void"],
    ["half a letter in its unit", [pair({ unit: "\ud800" })], "void"],
    ["a year before 1970", [pair({}, { published_at: "1969-12-31T00:00:00.000Z" })], "void"],
    ["decimals written -0 in the file", [{ ...plain, report: { ...f, report: { ...f.report, decimals: -0 } } }], "yes"],
    ["a signature with no name beside it", [{ ...plain, report: { ...f, signature: { signature: f.signature.signature } as Envelope["signature"] } }], "yes"],
    ["the recount's signature under another name", [{ ...plain, report: { ...f, final_cosignature: { ...f.final_cosignature!, by: address(3) } } }], "yes"],
    ["the recount's signature on the provisional report", [{ ...plain, report: recounted(f, String(f.report.finalizes)) }], "void"],
    ["a signature only a looser check takes", [{ ...plain, report: { ...f, signature: { by: address(1), signature: loose(f.hash) } } }], "void"],
    ["a rule whose hash is all zeros", [under], "void", { rule: zero }],
  ];
  for (const [name, seen, answer, q] of odd) {
    const mine = settle({ ...Q, ...q }, seen, DUE, KEYS);
    assert.equal(mine.answer, answer, `${name}: ${JSON.stringify(mine)}`);
    assert.deepEqual(short(mine), await contractSays({ ...Q, ...q }, seen, DUE, KEYS), name);
  }
});

test("an entry that is no report is refused alone, and the order in the file changes nothing", () => {
  const a = pair(), c = seal(report({ status: "corrected", corrects: a.report.hash, value: "1", published_at: "2026-12-05T15:10:12.900Z" }));
  const none = [null, {}, { report: null }, { report: { report: null, hash: "0" } }, { report: { report: { published_at: "x" }, hash: "0", signature: {}, cosignatures: [] } }] as unknown as Seen[];
  for (const files of [[{ report: c }, ...none, a], [a, { report: c }, ...none], [...none, { report: c }, a]]) {
    const { answer, why, refused } = settle(Q, seenWhenSigned(files, KEYS), DUE, KEYS);
    assert.deepEqual([answer, why, refused.length], ["void", "corrected_in_time", none.length], JSON.stringify(refused));
  }
  assert.equal(settle(Q, seenWhenSigned([...none, a], KEYS), DUE, KEYS).answer, "yes");
  // A signed report with no time, between two that came the other way round.
  const mixed = settle(Q, [{ report: c, at: F + 60 }, { report: c, at: NaN }, a], DUE, KEYS);
  assert.deepEqual([mixed.answer, mixed.why, mixed.refused], ["void", "corrected_in_time", [{ report: c.hash, why: "not_a_report" }]]);
});

test("a copy of a correction with another date, or 20,000 entries that name each other, moves nothing", () => {
  const a = pair(), c = seal(report({ status: "corrected", corrects: a.report.hash, value: "1", published_at: "2026-12-05T16:10:12.000Z" }));
  const later = { report: { ...c, report: { ...c.report, published_at: "2099-01-01T00:00:00.000Z" } } }, stranger = { report: { ...later.report, signature: { by: address(3), signature: c.signature.signature } } };
  const chained = Array.from({ length: 20_000 }, (_, i) => ({ report: { hash: String(i), report: { corrects: String(i + 1), published_at: "2026-12-05T00:00:00.000Z" } } })) as unknown as Seen[];
  for (const files of [[a, { report: c }, later], [later, a, { report: c }], [a, stranger, { report: c }], [...chained, a, { report: c }]]) {
    const { answer, why, refused } = settle(Q, seenWhenSigned(files, KEYS), DUE, KEYS);
    assert.deepEqual([answer, why, refused.length], ["void", "corrected_in_time", files.length - 2]);
  }
  // A thousand corrections, each of the one before it, in the worst order.
  const chain = [c];
  while (chain.length < 1000) chain.push({ ...seal(report({ status: "corrected", corrects: chain.at(-1)!.hash, value: "1", published_at: "2026-12-05T16:10:12.000Z" })) });
  assert.deepEqual(settle(Q, seenWhenSigned([...chain.map((report) => ({ report })).reverse(), a], KEYS), DUE, KEYS).refused, []);
});

test("any text the publisher's key could sign is read here exactly when the contract reads it", async () => {
  const reader = await (await chain()).deploy("Harness"), r = rng(61);
  let taken = 0, refused = 0;
  for (let i = 0; i < 1500; i++) {
    const start = Buffer.from(canonical(random(r))), from = start.indexOf('"sources":[') + 11, to = start.lastIndexOf('],"status":"');
    // One to three bytes changed, added or dropped, half of them inside the sources, which neither reads.
    let b = start;
    for (let n = Math.floor(r() * 3); n >= 0; n--) {
      const at = Math.floor(r() < 0.5 ? from + r() * (to - from) : r() * b.length), byte = Buffer.of(r() < 0.8 ? 32 + Math.floor(r() * 95) : Math.floor(r() * 256)), how = r();
      b = Buffer.concat([b.subarray(0, at), how < 0.67 ? byte : Buffer.alloc(0), b.subarray(how < 0.33 ? at : at + 1)]);
    }
    // A byte over 0x7f stands here as a letter outside ASCII, which no report may hold.
    const text = b.toString("latin1"), hash = createHash("sha256").update(text).digest("hex");
    let here = "read", there = "read";
    // Who signed it is asked after it is read, and is not this test's question.
    try { readIt({ report: { report: {}, text, hash, signature: signWith(1, "tickerz-report-v1:", hash), cosignatures: [] }, at: 0 }, KEYS); } catch (e) { here = (e as Error).message === "not_signed_by_tickerz" ? "read" : (e as Error).message; }
    try { await reader.call("read", [hex(b), BigInt(Math.max(0, b.lastIndexOf('],"status":"')))]); } catch (e) { there = (e as Error).message; }
    assert.equal(here === "read", there === "read", `round ${i}: ${here}, ${there}: ${text}`);
    if (here === "read") taken++; else refused++;
  }
  assert.ok(taken > 200 && refused > 200, `${taken} taken, ${refused} refused`);
});

test("the number an answer used is read from its signed text, whatever stands beside it", () => {
  const { report: e } = pair(), text = canonical(e.report), nest = (n: number) => { let v: unknown = 0; while (n--) v = [v]; return v; };
  const deep = { report: { ...e, report: { ...e.report, sources: nest(20_000) } } } as unknown as Seen, changed = { report: { ...e, report: { ...e.report, value: "9" } } } as unknown as Seen;
  for (const own of [{ report: e }, { report: { ...e, text } }, { report: { ...e, text, report: { ...e.report, value: "9" } } }]) {
    assert.equal(reportWith([null, {}, deep, changed, own] as unknown as Seen[], e.hash)?.value, e.report.value);
  }
  assert.equal(reportWith([deep, changed], e.hash), null);
});

test("a correction dated before its number is placed right after it, as a chain would take it", () => {
  const a = pair(), back = (of: Envelope, t: string, value = "1") => ({ report: seal(report({ status: "corrected", corrects: of.hash, value, published_at: t })) });
  const early = back(a.report, "2026-12-05T15:10:11.000Z"), again = back(early.report, "2026-12-01T00:00:00.000Z", "2");
  for (const files of [[early, a], [a, early], [again, early, a], [a, again, early]]) {
    const { answer, why, refused } = settle(Q, seenWhenSigned(files, KEYS), DUE, KEYS);
    assert.deepEqual([answer, why, refused], ["void", "corrected_in_time", []]);
  }
  // Two that name each other, which no hash allows, end the search and not the program.
  const loop = [{ report: { hash: "a", report: { corrects: "b", published_at: "2026-12-05T00:00:00.000Z" } } }, { report: { hash: "b", report: { corrects: "a", published_at: "2026-12-06T00:00:00.000Z" } } }] as unknown as Seen[];
  assert.equal(settle(Q, seenWhenSigned([...loop, a], KEYS), DUE, KEYS).answer, "yes");
});

test("a question that is not written one way is refused, never guessed", () => {
  assert.equal(scaled("4.1", 1), 41n);
  assert.equal(scaled("-0.5", 2), -50n);
  assert.equal(scaled("119000", 0), 119000n);
  for (const [t, d] of [["4.15", 1], ["1e3", 0], ["1,000", 0], [" 4", 0], ["04", 0], ["", 0], ["4.", 1], ["9223372036854775808", 0], ["4", 13]] as const) assert.throws(() => scaled(t, d), Error, `${t} ${d}`);
  const q: Question = { ticker: "TEST", rule: RULE, period_start: "2026-11-01T00:00:00Z", period_end: "2026-12-01T00:00:00Z", above: "4", decimals: 0, deadline: "2026-12-20T00:00:00Z" };
  for (const bad of [{ ticker: "test" }, { rule: "ab" }, { deadline: "2026-12-20" }, { period_end: "2026-12-01T00:00:00+02:00" }, { period_start: "soon" }, { deadline: "2026-02-30T00:00:00Z" }, { deadline: "2026-12-05T24:00:00Z" }, { period_start: "1969-01-01T00:00:00Z" }]) assert.throws(() => onchain({ ...q, ...bad }), Error, JSON.stringify(bad));
});
