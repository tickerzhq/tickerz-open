/** A yes or no market on MetaDAO's conditional vault, from the first token in to the last one paid out, settled by a signed number. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { RESOLVER, VAULT, base58Decode, canonical, checkQuestion, derive, marketAddress, openMarket, periodAddress, resolve, sha256, type Envelope, type Ix, type Question } from "../carry.ts";
import { load, place, randomAddress, start, type Chain } from "./chain.ts";
import { carry, envelope, realButRecount, recounted } from "./keys.ts";

const jobs = load<{ provisional: Envelope; final: Envelope }>("jobs-2026-11-01");
const r = jobs.final.report;
const time = (iso: string) => Date.parse(iso) / 1000;
const NOW = time("2026-12-30T00:00:00Z"), DAY = 86_400;
const question: Question = { ticker: r.ticker, ruleHash: r.rule.hash, periodStart: r.period_start, periodEnd: time("2026-12-01T00:00:00Z"), above: 0n, decimals: 0, deadline: NOW + 10 * DAY };

const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", ATA = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", SYSTEM = "11111111111111111111111111111111";
const EVENTS = "63vUM8JABqSBRiyxzaKF2mwe1m63DuYKB8EUsbukf3Vg";
const b = (a: string) => base58Decode(a, 32), utf8 = (s: string) => new Uint8Array(Buffer.from(s));
const named = (n: string) => sha256(utf8(`global:${n}`)).slice(0, 8);
const u64 = (n: bigint) => { const x = Buffer.alloc(8); x.writeBigUInt64LE(n); return new Uint8Array(x); };
const cat = (...p: Uint8Array[]) => new Uint8Array(Buffer.concat(p));
const wallet = (owner: string, mint: string) => derive([b(owner), b(TOKEN), b(mint)], ATA);
const tokens = (mint: string, owner: string, amount: bigint) => { const d = new Uint8Array(165); d.set(b(mint)); d.set(b(owner), 32); d.set(u64(amount), 64); d[108] = 1; return d; };
const amount = (c: Chain, a: string) => c.data(a)!.readBigUInt64LE(64);
const at = (address: string, writable = false, signer = false) => ({ address, writable, signer });
/** The payouts a market holds: yes, no and their sum, 0 while it is open. */
const payouts = (c: Chain, q: Question) => { const d = c.data(marketAddress(q))!; return [d.readUInt32LE(76), d.readUInt32LE(80), d.readUInt32LE(84)]; };

// A test key stands in for the recount, whose own signatures on final reports start with its Dec 30 2026 run.
const signed = recounted(jobs.final), begin = () => start(NOW, realButRecount());
async function ready(c: Chain) {
  const x = await c.send(carry(signed, c.payer.address));
  assert.ok(x.ok, x.why);
}
async function open(c: Chain, q: Question) { const x = await c.send([openMarket(q, c.payer.address, jobs.final, NOW)]); assert.ok(x.ok, x.why); }

test("money in, the number settles it, and the right side is paid", async () => {
  // The number is -6,000: above -10,000, not above 0, and not above itself.
  for (const [above, yes, pays] of [[-10_000n, 1, [100n, 0n]], [0n, 0, [40n, 60n]], [-6_000n, 0, [40n, 60n]]] as const) {
    const c = await begin();
    const q = { ...question, above };
    await open(c, q);
    const me = c.payer.address, other = randomAddress(), usd = randomAddress();
    const mint = new Uint8Array(82); mint.set(u64(1000n), 36); mint[44] = 6; mint[45] = 1;
    place(c, usd, TOKEN, mint);
    place(c, wallet(me, usd), TOKEN, tokens(usd, me, 100n));
    const vault = derive([utf8("conditional_vault"), b(marketAddress(q)), b(usd)], VAULT);
    const sides = [0, 1].map((i) => derive([utf8("conditional_token"), b(vault), Uint8Array.of(i)], VAULT));
    const made = await c.send([{
      program: VAULT, data: named("initialize_conditional_vault"),
      accounts: [at(vault, true), at(marketAddress(q)), at(usd), at(wallet(vault, usd), true), at(me, true, true), at(TOKEN), at(ATA), at(SYSTEM), at(EVENTS), at(VAULT), ...sides.map((s) => at(s, true))],
    }]);
    assert.ok(made.ok, made.why);
    for (const s of sides) for (const owner of [me, other]) place(c, wallet(owner, s), TOKEN, tokens(s, owner, 0n));
    const use = (name: string, data = new Uint8Array(0)): Ix => ({
      program: VAULT, data: cat(named(name), data),
      accounts: [at(marketAddress(q)), at(vault, true), at(wallet(vault, usd), true), at(me, true, true), at(wallet(me, usd), true), at(TOKEN), at(EVENTS), at(VAULT), ...sides.map((s) => at(s, true)), ...sides.map((s) => at(wallet(me, s), true))],
    });
    // 100 in, for 100 yes and 100 no. 60 of the no go to someone else.
    const split = await c.send([use("split_tokens", u64(100n))]);
    assert.ok(split.ok, split.why);
    const given = await c.send([{ program: TOKEN, data: cat(Uint8Array.of(3), u64(60n)), accounts: [at(wallet(me, sides[1]), true), at(wallet(other, sides[1]), true), at(me, true, true)] }]);
    assert.ok(given.ok, given.why);
    assert.equal(amount(c, wallet(me, usd)), 0n);
    assert.equal((await c.send([use("redeem_tokens")])).ok, false, "nothing is paid while it is open");

    await ready(c);
    c.setTime(NOW + DAY);
    const settled = await c.send([resolve(q)]);
    assert.ok(settled.ok, settled.why);
    if (yes) console.log(`  settling: ${settled.size} bytes, ${settled.units} compute units`);
    assert.deepEqual(payouts(c, q), [yes, 1 - yes, 1]);
    const paid = await c.send([use("redeem_tokens")]);
    assert.ok(paid.ok, paid.why);
    assert.deepEqual([amount(c, wallet(me, usd)), amount(c, wallet(vault, usd))], pays);
  }
});

test("it waits for the number, its recount and a day, and settles once", async () => {
  const c = await begin();
  await open(c, question);
  const refused = async (why: RegExp, note: string) => { const x = await c.send([resolve(question)]); assert.equal(x.ok, false, note); assert.match(x.why, why, note); };
  await refused(/NotReady/, "no number yet");
  assert.ok((await c.send(carry(jobs.final, c.payer.address))).ok);
  c.setTime(NOW + 2 * DAY);
  await refused(/NotReady/, "no recount yet");
  await ready(c);
  c.setTime(NOW + 3 * DAY - 1);
  await refused(/NotReady/, "a second short of a day");
  c.setTime(NOW + 3 * DAY);
  assert.ok((await c.send([resolve(question)])).ok);
  await refused(/Resolved|already/i, "settled once");
});

test("a number that never comes, or comes without its recount in time, pays both sides half", async () => {
  for (const brought of ["nothing", "the number alone", "both, too late"]) {
    const c = await begin();
    await open(c, question);
    if (brought === "the number alone") assert.ok((await c.send(carry(jobs.final, c.payer.address))).ok);
    c.setTime(question.deadline - 1);
    assert.match((await c.send([resolve(question)])).why, /NotReady/);
    c.setTime(question.deadline);
    // Everything arrives at the deadline itself: too late.
    if (brought === "both, too late") await ready(c);
    const x = await c.send([resolve(question)]);
    assert.ok(x.ok, x.why);
    assert.deepEqual(payouts(c, question), [1, 1, 2]);
  }
});

test("a number brought in time is waited for past the deadline", async () => {
  const c = await begin();
  await open(c, question);
  c.setTime(question.deadline - 1);
  await ready(c);
  c.setTime(question.deadline + DAY - 2);
  assert.match((await c.send([resolve(question)])).why, /NotReady/);
  c.setTime(question.deadline + DAY - 1);
  assert.ok((await c.send([resolve(question)])).ok);
  assert.deepEqual(payouts(c, question), [0, 1, 1]);
});

test("one question's answer cannot settle another market, and no other program gets the resolver's signature", async () => {
  const c = await begin();
  const other = { ...question, above: -10_000n };
  await open(c, question);
  await open(c, other);
  await ready(c);
  c.setTime(NOW + DAY);
  const ix = resolve(question);
  const swap = (i: number, address: string) => ({ ...ix, accounts: ix.accounts.map((a, k) => (k === i ? { ...a, address } : a)) });
  assert.match((await c.send([swap(2, marketAddress(other))])).why, /AnotherMarket/, "another question's market");
  assert.match((await c.send([swap(0, periodAddress({ ...question, periodStart: question.periodStart + 1 }))])).why, /AnotherPeriod/, "an empty period");
  assert.match((await c.send([swap(4, TOKEN)])).why, /ConstraintAddress/, "another program in the vault's place");
  assert.match((await c.send([swap(1, c.payer.address)])).why, /ConstraintSeeds/, "another resolver");
  assert.equal(ix.accounts[1].address, RESOLVER);
  // Someone who opens the market for themselves cannot settle it by hand either.
  const byHand = { program: VAULT, data: cat(named("resolve_question"), Uint8Array.of(2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0)), accounts: [at(marketAddress(question), true), at(c.payer.address, true, true), at(EVENTS), at(VAULT)] };
  assert.equal((await c.send([byHand])).ok, false);
  assert.deepEqual([payouts(c, question), payouts(c, other)], [[0, 0, 0], [0, 0, 0]]);
});

test("a market that could only be void is not opened", () => {
  const like = jobs.provisional, end = question.periodEnd;
  checkQuestion(question, like, NOW);
  checkQuestion({ ...question, periodStart: time("2027-01-01T00:00:00Z"), periodEnd: time("2027-02-01T00:00:00Z"), deadline: time("2027-03-01T00:00:00Z") }, like, NOW);
  const bad: [string, Partial<Question>, RegExp][] = [
    ["another ticker", { ticker: "jobs" }, /the number is JOBS/], ["a look-alike letter", { ticker: "J\u041eBS" }, /the number is JOBS/], ["another rule", { ruleHash: "ab".repeat(32) }, /the rule is/],
    ["a rule written with 0x", { ruleHash: `0x${question.ruleHash}` }, /the rule is/], ["other decimals", { decimals: 1 }, /has 0 decimals/], ["a day in the month", { periodStart: question.periodStart + DAY }, /no month/],
    ["milliseconds", { periodStart: question.periodStart * 1000 }, /no month|ends at/], ["the period's end too late", { periodEnd: end + 1 }, /ends at/], ["and before it began", { periodEnd: question.periodStart }, /ends at/],
    ["no time for a final number", { deadline: end + DAY }, /no final number/], ["a deadline in milliseconds", { deadline: question.deadline * 1000 }, /400 days/],
  ];
  for (const [note, part, why] of bad) assert.throws(() => openMarket({ ...question, ...part }, SYSTEM, like, NOW), why, note);
  // A deadline that is over: the seller would settle it void the moment someone buys.
  checkQuestion(question, like, question.deadline - 1);
  for (const now of [question.deadline, question.deadline + DAY]) assert.throws(() => checkQuestion(question, like, now), /deadline, \d+, is over/);
  assert.throws(() => checkQuestion({ ...question, deadline: time("2026-12-03T00:00:00Z") }, like), /is over/, "the clock is the machine's own when none is given");
  // A report nobody signed, with a rule someone made up. Its hash is its own.
  const invented = { ...like.report, rule: { hash: "ab".repeat(32), version: 1 } }, hash = Buffer.from(sha256(utf8(canonical(invented)))).toString("hex");
  for (const signature of [like.signature, jobs.final.signature, { by: like.signature.by, signature: "" }]) assert.throws(() => checkQuestion({ ...question, ruleHash: invented.rule.hash }, { ...like, report: invented, hash, signature }, NOW), /not_signed_by_tickerz/);
  // Nothing is cut to size: these used to make another question without a word.
  for (const part of [{ above: 2n ** 63n }, { decimals: 256 }, { ruleHash: question.ruleHash.slice(1) }]) assert.throws(() => resolve({ ...question, ...part }), /does_not_fit|not_a_hash/);
  assert.throws(() => checkQuestion(question, { ...like, report: { ...like.report, settleable: false } }, NOW), /hash_mismatch/);
  // A report of a later period may be under a newer rule. A correction of this very number says the market is decided or void.
  assert.throws(() => checkQuestion({ ...question, periodStart: time("2026-10-01T00:00:00Z"), periodEnd: question.periodStart }, like, NOW), /later period/);
  const fixed = envelope({ ...jobs.final.report, status: "corrected", corrects: jobs.final.hash, finalizes: null, published_at: "2026-12-20T00:00:00.000Z" });
  assert.throws(() => openMarket(question, SYSTEM, fixed, NOW, fixed.signature.by), /was corrected already/);
  checkQuestion({ ...question, periodStart: time("2026-12-01T00:00:00Z"), periodEnd: time("2027-01-01T00:00:00Z"), deadline: time("2027-02-01T00:00:00Z") }, fixed, NOW, fixed.signature.by);
});
