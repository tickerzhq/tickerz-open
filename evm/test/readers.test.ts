import { test } from "node:test";
import assert from "node:assert/strict";
import { filedUnder, signed, tickerBytes, updateData, type Envelope } from "../carry";
import { RULE, bare, fails, finalOf, report, seal, testing, type Fields } from "./help";

test("the feed: rounds, a period with a correction, and what is not there", async () => {
  const { numbers, deploy } = await testing();
  await fails(deploy("TickerzFeed", [numbers.address, tickerBytes("TEST"), `0x${RULE}`, false]), "NoNumber");
  const p = seal(report({ decimals: 2 })), f = finalOf(p);
  await numbers.call("carry", [signed(p)]);
  await numbers.call("carry", [signed(f)]);
  const any = await deploy("TickerzFeed", [numbers.address, tickerBytes("TEST"), `0x${RULE}`, false]), only = await deploy("TickerzFeed", [numbers.address, tickerBytes("TEST"), `0x${RULE}`, true]);
  const base = 1793491200n << 40n;
  assert.equal(await any.call("decimals"), 2);
  assert.equal((await only.call("latestRoundData"))[0], base + 2n);
  assert.equal((await any.call("getRoundData", [base + 1n]))[1], 5n);
  await fails(only.call("getRoundData", [base + 1n]), "NoRound");
  for (const bad of [0n, base, base + 3n, (1n << 40n) + 1n]) await fails(any.call("getRoundData", [bad]), "NoRound");
  await numbers.call("carry", [signed(seal(report({ decimals: 2, value: "7", status: "corrected", corrects: f.hash, published_at: "2026-12-10T00:00:00.000Z" })))]);
  assert.equal((await any.call("latestRoundData"))[1], 7n);
  await fails(only.call("latestRoundData"), "Corrected");
  assert.equal((await only.call("getRoundData", [base + 2n]))[1], 5n);
  // The next period's final arrives without its recount and is corrected at once. The recount still lands on it, and
  // the feed says the number was corrected instead of answering with the period before.
  const late = { published_at: "2027-01-02T00:00:00.000Z" }, nextDay = { published_at: "2027-01-03T00:00:00.000Z" };
  const next = seal(report({ decimals: 2, value: "8", period_start: 1796083200 })), done = finalOf(next);
  await numbers.call("carry", [signed(bare(done))]);
  await numbers.call("carry", [signed(seal(report({ decimals: 2, value: "9", period_start: 1796083200, status: "corrected", corrects: done.hash, published_at: "2026-12-10T00:00:00.000Z" })))]);
  await numbers.call("carry", [signed(done)]);
  await fails(only.call("latestRoundData"), "Corrected");
  const after = seal(report({ decimals: 2, value: "10", period_start: 1798761600, ...late }));
  await numbers.call("carry", [signed(finalOf(after, nextDay))]);
  assert.equal((await only.call("latestRoundData"))[1], 10n);
  // Other decimals under the same rule are refused, never served at the wrong scale.
  await numbers.call("carry", [signed(seal(report({ decimals: 4, value: "11", period_start: 1798848000, ...late })))]);
  await fails(any.call("latestRoundData"), "OtherDecimals");
});

test("the pull reader: old news is passed over, a bad report is not, and nothing is invented", async () => {
  const { numbers, deploy } = await testing();
  const pull = await deploy("TickerzPull", [numbers.address, false]);
  const p = seal(report({ decimals: 3 })), f = finalOf(p), up = [updateData(signed(p))], uf = updateData(signed(f));
  const id = await numbers.call("idOf", [tickerBytes("TEST"), `0x${RULE}`]), t = 1796397012n;
  await fails(pull.call("getPriceUnsafe", [id]), "PriceFeedNotFound");
  await pull.call("updatePriceFeedsIfNecessary", [up, [id], [t]]);
  const one = await pull.call("getPriceUnsafe", [id]);
  assert.deepEqual([one.price, one.conf, one.expo, one.publishTime], [5n, 0n, -3, t]);
  await fails(pull.call("updatePriceFeedsIfNecessary", [up, [id], [t]]), "NoFreshUpdate");
  await pull.call("updatePriceFeeds", [[...up, uf]]);
  // Corrections in order, then the first one again beside them: passed over, and the rest of the batch still lands.
  const c1 = seal(report({ decimals: 3, value: "6", status: "corrected", corrects: f.hash, published_at: "2026-12-10T00:00:00.000Z" }));
  const c2 = seal(report({ decimals: 3, value: "7", status: "corrected", corrects: c1.hash, published_at: "2026-12-11T00:00:00.000Z" }));
  const [u1, u2] = [c1, c2].map((e) => updateData(signed(e)));
  await fails(pull.call("updatePriceFeeds", [[u2]]), "NotTheOneItCorrects");
  await pull.call("updatePriceFeeds", [[u1, u2]]);
  await pull.call("updatePriceFeeds", [[u1]]);
  assert.equal((await pull.call("getPriceUnsafe", [id])).price, 7n);
  // A reader of recounted numbers has none to give while the newest is a correction, so the next one is never too old for it.
  const only = await deploy("TickerzPull", [numbers.address, true]), dec = seal(report({ decimals: 3, value: "8", period_start: 1796083200, published_at: "2026-12-08T00:00:00.000Z" })), next = finalOf(dec, { published_at: "2026-12-09T00:00:00.000Z" });
  await fails(only.call("getPriceUnsafe", [id]), "Corrected");
  await only.call("updatePriceFeedsIfNecessary", [[updateData(signed(next))], [id], [BigInt(Date.parse("2026-12-09T00:00:00Z") / 1000)]]);
  assert.equal((await only.call("getPriceUnsafe", [id])).price, 8n);
  assert.equal(await pull.call("getUpdateFee", [up]), 0n);
  await fails(pull.call("updatePriceFeeds", [[updateData(signed(seal(report(), 3)))]]), "NotSignedByTickerz");
  for (const [fn, a] of [["getEmaPriceUnsafe", [id]], ["getEmaPriceNoOlderThan", [id, 1n]], ["getTwapUpdateFee", [up]], ["parseTwapPriceFeedUpdates", [up, [id]]], ["parsePriceFeedUpdates", [up, [id], 0n, 1n]], ["parsePriceFeedUpdatesUnique", [up, [id], 0n, 1n]], ["parsePriceFeedUpdatesWithConfig", [up, [id], 0n, 1n, false, false, false]]] as const)
    await fails(pull.call(fn, a as unknown as unknown[]), "NotOffered");
});

test("a market resolves yes, no on a tie, and void, and never early", async () => {
  const { numbers, deploy, clock } = await testing();
  const resolver = await deploy("TickerzResolver", [numbers.address]), ctf = await deploy("ConditionalTokens");
  const id = await numbers.call("idOf", [tickerBytes("TEST"), `0x${RULE}`]);
  const ask = async (o: Fields = {}) => {
    const q = { id, periodStart: 1793491200, periodEnd: 1796083200, above: 4n, decimals: 0, deadline: Number(clock.now) + 100_000, ...o };
    const qid = await resolver.call("questionId", [q]);
    await ctf.call("prepareCondition", [resolver.address, qid, 2n]);
    return { q, paid: () => ctf.call("paid", [resolver.address, qid]) };
  };
  const yes = await ask(), tie = await ask({ above: 5n }), units = await ask({ decimals: 1 }), never = await ask({ periodStart: 1796083200 }), early = await ask({ periodEnd: 1796483413 });
  const p = seal(report());
  await fails(resolver.call("resolve", [ctf.address, yes.q]), "NotReady");
  await numbers.call("carry", [signed(p)]);
  await fails(resolver.call("resolve", [ctf.address, yes.q]), "NotReady");
  await numbers.call("carry", [signed(bare(finalOf(p)))]);
  await fails(resolver.call("resolve", [ctf.address, yes.q]), "NotReady");
  await numbers.call("carry", [signed(finalOf(p))]);
  // The number is here, and the day anyone has to bring a correction is not over.
  clock.now += 86_399n;
  await fails(resolver.call("resolve", [ctf.address, yes.q]), "NotReady");
  clock.now += 1n;
  await resolver.call("resolve", [ctf.address, yes.q]);
  await resolver.call("resolve", [ctf.address, tie.q]);
  assert.deepEqual(await yes.paid(), [1n, 0n, 1n]);
  assert.deepEqual(await tie.paid(), [0n, 1n, 1n]);
  await assert.rejects(resolver.call("resolve", [ctf.address, yes.q]));
  // The same question prepared on another Conditional Tokens contract resolves there.
  const other = await deploy("ConditionalTokens"), qid = await resolver.call("questionId", [yes.q]);
  await other.call("prepareCondition", [resolver.address, qid, 2n]);
  await resolver.call("resolve", [other.address, yes.q]);
  assert.deepEqual(await other.call("paid", [resolver.address, qid]), [1n, 0n, 1n]);
  for (const m of [units, never, early]) await fails(resolver.call("resolve", [ctf.address, m.q]), "NotReady");
  clock.now += 100_000n;
  for (const m of [units, never, early]) { await resolver.call("resolve", [ctf.address, m.q]); assert.deepEqual(await m.paid(), [1n, 1n, 2n]); }
});

test("once the day is over the answer is fixed, whoever comes first", async () => {
  const { numbers, deploy, clock } = await testing();
  const resolver = await deploy("TickerzResolver", [numbers.address]), p = seal(report()), f = finalOf(p);
  const q = { id: await numbers.call("carry", [signed(f)]), periodStart: 1793491200, periodEnd: 0, above: 4n, decimals: 0, deadline: Number(clock.now) + 200_000 };
  clock.now += 86_400n;
  await numbers.call("carry", [signed(seal(report({ value: "1", status: "corrected", corrects: f.hash, published_at: "2026-12-10T00:00:00.000Z" })))]);
  for (const wait of [0n, 200_000n]) { clock.now += wait; assert.deepEqual(await resolver.call("answer", [q]), [1n, 0n, `0x${f.hash}`]); }
});

test("a display number and a number corrected within the day never settle a market", async () => {
  const { numbers, deploy, clock } = await testing();
  const resolver = await deploy("TickerzResolver", [numbers.address]), id = await numbers.call("idOf", [tickerBytes("TEST"), `0x${RULE}`]);
  const q = (periodStart: number) => ({ id, periodStart, periodEnd: 0, above: 4n, decimals: 0, deadline: 1_800_100_000 });
  const display = seal(report({ settleable: false })), p = seal(report({ period_start: 1796083200 })), f = finalOf(p);
  await numbers.call("carry", [signed(finalOf(display))]);
  await numbers.call("carry", [signed(f)]);
  clock.now += 86_399n;
  await numbers.call("carry", [signed(seal(report({ period_start: 1796083200, value: "1", status: "corrected", corrects: f.hash, published_at: "2026-12-10T00:00:00.000Z" })))]);
  for (const s of [1793491200, 1796083200]) await fails(resolver.call("answer", [q(s)]), "NotReady");
  // A number that arrives just before the deadline is waited for, not voided.
  const late = seal(report({ period_start: 1798761600, published_at: "2027-01-02T00:00:00.000Z" }));
  clock.now = 1_800_099_999n;
  await numbers.call("carry", [signed(finalOf(late, { published_at: "2027-01-03T00:00:00.000Z" }))]);
  clock.now += 1n;
  await fails(resolver.call("answer", [q(1798761600)]), "NotReady");
  assert.equal((await resolver.call("answer", [q(1796083200)])).slice(0, 2).join(), "1,1");
  clock.now += 86_400n;
  assert.equal((await resolver.call("answer", [q(1798761600)])).slice(0, 2).join(), "1,0");
  // Too late is too late, whoever asks and whenever: a number that arrives after the deadline, and one that was here
  // before it but whose recount was not.
  const soon = { published_at: "2027-01-05T00:00:00.000Z" }, done = { published_at: "2027-01-06T00:00:00.000Z" }, after = seal(report({ period_start: 1798848000, ...soon }));
  await numbers.call("carry", [signed(finalOf(after, done))]);
  const quiet = seal(report({ period_start: 1798934400, ...soon })), edge = { ...q(1798934400), deadline: Number(clock.now) + 10 };
  await numbers.call("carry", [signed(bare(finalOf(quiet, done)))]);
  clock.now += 10n;
  await numbers.call("carry", [signed(finalOf(quiet, done))]);
  for (const wait of [0n, 86_400n]) {
    clock.now += wait;
    for (const x of [q(1798848000), edge]) assert.equal((await resolver.call("answer", [x])).slice(0, 2).join(), "1,1");
  }
});

test("a correction with other decimals never sets a feed's own, whenever the feed is deployed", async () => {
  for (const only of [false, true]) {
    const { numbers, deploy } = await testing();
    const p = seal(report()), f = finalOf(p), T = tickerBytes("TEST"), next = 1796083200;
    await numbers.call("carry", [signed(f)]);
    const before = await deploy("TickerzFeed", [numbers.address, T, `0x${RULE}`, only]);
    const fix = seal(report({ ...f.report, status: "corrected", finalizes: null, corrects: f.hash, published_at: "2026-12-10T00:00:00.000Z", rule: { hash: "ee".repeat(32), version: 2 }, decimals: 1, value: "71" }));
    await numbers.call("carry", [signed(fix)]);
    const after = await deploy("TickerzFeed", [numbers.address, T, `0x${RULE}`, only]);
    const p2 = seal(report({ period_start: next, value: "9" }));
    await numbers.call("carry", [signed(finalOf(p2))]);
    for (const feed of [before, after]) {
      assert.equal(await feed.call("decimals"), 0);
      assert.equal((await feed.call("getRoundData", [(1793491200n << 40n) + 1n]))[1], 5n);
      assert.equal((await feed.call("latestRoundData"))[1], 9n);
    }
  }
});

test("the rule a correction is filed under is found from the reports it follows, and a wrong one is refused", async () => {
  const f = finalOf(seal(report())), at = (rule: string, prev: Envelope, o = {}) => seal(report({ ...prev.report, status: "corrected", finalizes: null, corrects: prev.hash, rule: { hash: rule, version: 2 }, ...o }));
  const a = at("ee".repeat(32), f), b = at("dd".repeat(32), a), all = [f, a, b];
  const read = async (hash: string) => all.find((e) => e.hash === hash)!;
  assert.equal(await filedUnder(f, read), RULE);
  assert.equal(await filedUnder(b, read), RULE);
  await assert.rejects(filedUnder(b, async () => f), /not_the_one_it_corrects/);
});
