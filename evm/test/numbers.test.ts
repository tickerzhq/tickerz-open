import { test } from "node:test";
import assert from "node:assert/strict";
import { type Hex } from "viem";
import { signed, tickerBytes, updateData, type Envelope } from "../carry";
import { PUBLISHER, RECOUNT, RULE, address, bare, contracts, fails, finalOf, jobs, read, recounted, report, seal, testing } from "./help";

/** The real report under Tickerz's own key. The recount's signature on it is made here, with a test key. */
test("the real $JOBS report: signed, recounted, and read through all three interfaces", async () => {
  const { numbers, deploy, clock } = await contracts(PUBLISHER, address(2));
  const s = signed(recounted(jobs.final)), rule: Hex = `0x${(jobs.final.report.rule as { hash: string }).hash}`;
  const id = await numbers.call("carry", [s]);
  assert.ok(numbers.gas() < 1_700_000n, `gas ${numbers.gas()}`);
  assert.equal(id, await numbers.call("idOf", [tickerBytes("JOBS"), rule]));
  const [n, count] = await numbers.call("newest", [id, true]);
  assert.deepEqual([n.value, n.decimals, n.status, n.recountedAt > 0n, n.settleable, n.periodStart, n.publishedAt, n.reportHash, count],
    [-6000n, 0, 1, true, true, 1793491200, Date.parse(jobs.final.report.published_at as string) / 1000 | 0, `0x${jobs.final.hash}`, 1n]);

  const feed = await deploy("TickerzFeed", [numbers.address, tickerBytes("JOBS"), rule, true]);
  const round = await feed.call("latestRoundData");
  assert.deepEqual(round.slice(1, 4), [-6000n, 1793491200n, BigInt(n.publishedAt)]);
  assert.deepEqual(await feed.call("getRoundData", [round[0]]), round);
  assert.equal(await feed.call("description"), "Tickerz $JOBS");

  const pull = await deploy("TickerzPull", [numbers.address, true]);
  assert.deepEqual(await pull.call("getPriceUnsafe", [id]), { price: -6000n, conf: 0n, expo: 0, publishTime: BigInt(n.publishedAt) });
  // Pyth's own adapter, unchanged from its SDK, over our contract.
  const adapter = await deploy("PythAggregatorV3", [pull.address, id]);
  await adapter.call("updateFeeds", [[updateData(s)]]);
  assert.equal((await adapter.call("latestRoundData"))[1], -6000n);
  clock.now = BigInt(n.publishedAt) + 100n;
  await pull.call("getPriceNoOlderThan", [id, 100n]);
  await fails(pull.call("getPriceNoOlderThan", [id, 99n]), "StalePrice");
});

test("other real reports: a provisional one, a daily chain count and one with a value past 32 bits", async () => {
  const { numbers } = await contracts(PUBLISHER, RECOUNT);
  for (const [f, pick] of [["oracle-report-layoffs-2026-12-12.json", (x: any) => x.envelope], ["receipt-mints-2026-12-26.json", (x: any) => x.receipt.proof.envelope], ["receipt-tariff-2026-11.json", (x: any) => x.proof.envelope], ["report-layoffs-2026-11-21.json", (x: any) => x]] as const) {
    const e = pick(read(f)) as Envelope;
    const [n] = await numbers.call("numberFor", [await numbers.call("carry", [signed(e)]), e.report.period_start]);
    assert.deepEqual([n.value, n.decimals, n.periodStart, n.recountedAt > 0n], [BigInt(e.report.value as string), e.report.decimals, e.report.period_start, false], f);
  }
});

test("numbers are kept in order: provisional, final, correction, and nothing is written over", async () => {
  const { numbers } = await testing();
  const p = seal(report()), later = seal(report({ value: "6", published_at: "2026-12-04T16:00:00.000Z" })), f = finalOf(later, { published_at: "2026-12-05T16:00:00.000Z" });
  await fails(numbers.call("carry", [signed(seal(report({ status: "corrected", corrects: p.hash })))]), "NotTheOneItCorrects");
  const id = await numbers.call("carry", [signed(p)]);
  await fails(numbers.call("carry", [signed(p)]), "AlreadyCarried");
  await numbers.call("carry", [signed(later)]);
  await fails(numbers.call("carry", [signed(p)]), "AlreadyCarried");
  await fails(numbers.call("carry", [signed(seal(report({ value: "4", published_at: "2026-12-04T15:00:00.000Z" })))]), "NotNewer");
  await fails(numbers.call("newest", [id, true]), "NoNumber");
  // Carried first without its recount, then with it: the same number gains the mark, once.
  await numbers.call("carry", [signed(bare(f))]);
  await numbers.call("carry", [signed(f)]);
  await fails(numbers.call("carry", [signed(f)]), "AlreadyCarried");
  assert.equal((await numbers.call("newest", [id, true]))[0].value, 6n);
  await fails(numbers.call("carry", [signed(seal(report({ value: "9", published_at: "2026-12-09T00:00:00.000Z" })))]), "NotNewer");
  const fix = seal(report({ value: "7", status: "corrected", corrects: f.hash, published_at: "2026-12-10T00:00:00.000Z" }));
  await fails(numbers.call("carry", [signed(seal(report({ value: "7", status: "corrected", corrects: p.hash })))]), "NotTheOneItCorrects");
  await numbers.call("carry", [signed(fix)]);
  const all = await numbers.call("history", [id, 1793491200]);
  assert.deepEqual(all.map((n: any) => [n.value, n.status, n.recountedAt > 0n]), [[5n, 0, false], [6n, 0, false], [6n, 1, true], [7n, 2, false]]);
  // An older period arriving late is kept and does not become the newest.
  await numbers.call("carry", [signed(seal(report({ period_start: 1790812800, value: "1" })))]);
  assert.equal((await numbers.call("newest", [id, false]))[0].value, 7n);
});

test("a number counted under another rule has another id", async () => {
  const { numbers } = await testing();
  const a = await numbers.call("carry", [signed(seal(report()))]);
  const b = await numbers.call("carry", [signed(seal(report({ rule: { hash: "ee".repeat(32), version: 2 }, value: "50" })))]);
  assert.notEqual(a, b);
  assert.equal((await numbers.call("newest", [a, false]))[0].value, 5n);
});

test("a correction signed under a new rule is filed with the number it corrects", async () => {
  const { numbers } = await testing();
  const rule = { hash: "ee".repeat(32), version: 2 }, p = seal(report()), f = finalOf(p);
  const fix = (o = {}) => signed(seal(report({ rule, value: "7", status: "corrected", corrects: f.hash, published_at: "2026-12-10T00:00:00.000Z", ...o })));
  const id = await numbers.call("carry", [signed(p)]);
  await fails(numbers.call("carry", [fix()]), "NotTheOneItCorrects");
  await numbers.call("carry", [signed(f)]);
  // The hash it names is of another ticker's or another period's number, or of one that is not the newest.
  for (const o of [{ ticker: "TESU" }, { period_start: 1796083200 }, { corrects: p.hash }]) await fails(numbers.call("carry", [fix(o)]), "NotTheOneItCorrects");
  assert.equal(await numbers.call("carry", [fix()]), id);
  assert.deepEqual((await numbers.call("history", [id, 1793491200])).map((n: any) => [n.value, n.status]), [[5n, 0], [5n, 1], [7n, 2]]);
  // A correction of that correction, under a third rule, stays with them.
  const next = seal(report({ rule, value: "7", status: "corrected", corrects: f.hash, published_at: "2026-12-10T00:00:00.000Z" }));
  assert.equal(await numbers.call("carry", [fix({ rule: { hash: "dd".repeat(32), version: 3 }, corrects: next.hash, value: "8", published_at: "2026-12-11T00:00:00.000Z" })]), id);
  await fails(numbers.call("newest", [await numbers.call("idOf", [tickerBytes("TEST"), `0x${rule.hash}`]), false]), "NoNumber");
});

test("one key is not enough for a recounted number, and the recount's signature on another report is refused", async () => {
  const { numbers } = await testing();
  const p = seal(report()), f = finalOf(p);
  await fails(numbers.call("carry", [signed(seal(report(), 3))]), "NotSignedByTickerz");
  await fails(numbers.call("carry", [signed(seal(report({ publisher: address(3) })))]), "NotSignedByTickerz");
  await fails(numbers.call("carry", [signed(recounted(f, f.hash, 1))]), "NotSignedByTheRecount");
  // The signature the recount puts on the provisional report is public. It does not pass for one on the final report.
  await fails(numbers.call("carry", [signed(recounted(f, p.hash))]), "NotSignedByTheRecount");
  for (const o of [{ value: "6" }, { decimals: 1 }, { period_start: 1796083200 }, { ticker: "TESU" }, { rule: { hash: "ee".repeat(32), version: 1 } }, { unit: "other" }, { settleable: false }, { cadence: "week" }, { finalizes: "11".repeat(32) }])
    await fails(numbers.call("carry", [signed(recounted(finalOf(p, o), f.hash))]), "NotSignedByTheRecount");
  for (const e of [p, seal(report({ status: "corrected", corrects: p.hash }))]) await fails(numbers.call("carry", [signed(recounted(e))]), "OnlyAFinalReportIsRecounted");
  await numbers.call("carry", [signed(f)]);
});

test("the publisher's key alone keeps no recounted number out, and makes nothing dearer", async () => {
  /** What the real number and its answer cost, with this many false numbers there first. */
  const after = async (junk: number) => {
    const { numbers, deploy, clock } = await testing(), resolver = await deploy("TickerzResolver", [numbers.address]);
    let last = seal(report({ value: "1", status: "final", finalizes: "cd".repeat(32), published_at: "2026-12-06T00:00:00.000Z" }));
    for (let i = 0; i < junk; i++) {
      await numbers.call("carry", [signed(last)]);
      last = seal(report({ value: String(i), status: "corrected", corrects: last.hash, published_at: "2026-12-06T00:00:00.000Z" }));
    }
    const p = seal(report()), f = finalOf(p), id = await numbers.call("carry", [signed(f)]), carried = numbers.gas();
    const q = { id, periodStart: 1793491200, periodEnd: 0, above: 4n, decimals: 0, deadline: Number(clock.now) + 100 };
    clock.now += 86_400n;
    assert.deepEqual(await resolver.call("answer", [q]), [1n, 0n, `0x${f.hash}`], `${junk} false numbers first`);
    assert.equal((await numbers.call("newest", [id, true]))[0].value, 5n);
    // The period has its recounted number. It takes no second one, and only corrections follow.
    const other = seal(report({ value: "9", published_at: "2026-12-07T00:00:00.000Z" }));
    await fails(numbers.call("carry", [signed(finalOf(other, { published_at: "2026-12-08T00:00:00.000Z" }))]), "NotNewer");
    return { carried, answered: (await resolver.call("answer", [q]), resolver.gas()) };
  };
  const [few, many] = [await after(2), await after(40)];
  assert.ok(many.carried - few.carried < 1_000n && few.carried - many.carried < 1_000n, `carry ${few.carried} then ${many.carried}`);
  assert.ok(many.answered - few.answered < 1_000n && few.answered - many.answered < 1_000n, `answer ${few.answered} then ${many.answered}`);
});

/** What a thief with the publisher's key can sign: finals of a number the recount signed, dated as they like, and corrections. */
test("the publisher's key alone revives no corrected number, and puts no other in a recounted one's place", async () => {
  const later = "2026-12-05T15:10:13.000Z", correct = (of: Envelope, value = "1") => seal(report({ value, status: "corrected", corrects: of.hash, published_at: "2026-12-05T18:00:00.000Z" }));
  const p = seal(report()), f = finalOf(p), twin = bare(finalOf(p, { published_at: later })), second = seal(report({ value: "3", published_at: "2026-12-04T18:00:00.000Z" })), end = finalOf(second, { published_at: "2026-12-05T18:00:00.000Z" });
  const run = async (steps: [Envelope, string | null][], pays: [bigint, bigint]) => {
    const { numbers, deploy, clock } = await testing(), resolver = await deploy("TickerzResolver", [numbers.address]);
    for (const [e, why] of steps) await (why ? fails(numbers.call("carry", [signed(e)]), why) : numbers.call("carry", [signed(e)]));
    const q = { id: await numbers.call("idOf", [tickerBytes("TEST"), `0x${RULE}`]), periodStart: 1793491200, periodEnd: 0, above: 4n, decimals: 0, deadline: Number(clock.now) + 100 };
    clock.now += 86_400n;
    assert.deepEqual((await resolver.call("answer", [q])).slice(0, 2), pays);
  };
  // The number came, then its correction, then the thief's own final with the recount's public signature: void.
  await run([[p, null], [bare(f), null], [correct(f), null], [recounted(twin, p.hash), "NotSignedByTheRecount"], [twin, "NotNewer"], [f, null]], [1n, 1n]);
  // The provisional number was corrected and never made final: no recounted number, void.
  await run([[p, null], [correct(p), null], [recounted(twin, p.hash), "NotSignedByTheRecount"], [twin, "NotNewer"]], [1n, 1n]);
  // The thief's final comes first. The real one still lands, and so does its correction.
  await run([[twin, null], [f, null], [correct(f), null]], [1n, 1n]);
  // A second provisional number replaced the first, and the thief finalizes the first. The real final, 3, still decides.
  await run([[p, null], [twin, null], [end, null]], [0n, 1n]);
});

test("a number filed under period 0 is never handed out as recounted, and sets no recounted feed's decimals", async () => {
  const { numbers, deploy } = await testing(), T = tickerBytes("TEST"), p = seal(report({ decimals: 1, value: "41" }));
  const id = await numbers.call("carry", [signed(seal(report({ period_start: 0, value: "999" })))]);
  await fails(numbers.call("newest", [id, true]), "NoNumber");
  await fails(deploy("TickerzFeed", [numbers.address, T, `0x${RULE}`, true]), "NoNumber");
  await numbers.call("carry", [signed(finalOf(p))]);
  const feed = await deploy("TickerzFeed", [numbers.address, T, `0x${RULE}`, true]);
  assert.deepEqual([await feed.call("decimals"), (await feed.call("latestRoundData"))[1]], [1, 41n]);
});

test("a false number carried first does not set a recounted feed's decimals", async () => {
  const { numbers, deploy } = await testing(), p = seal(report({ decimals: 2 }));
  await numbers.call("carry", [signed(seal(report({ decimals: 9, status: "final", finalizes: "cd".repeat(32) })))]);
  await numbers.call("carry", [signed(finalOf(p))]);
  const feed = await deploy("TickerzFeed", [numbers.address, tickerBytes("TEST"), `0x${RULE}`, true]);
  assert.equal(await feed.call("decimals"), 2);
  assert.equal((await feed.call("latestRoundData"))[1], 5n);
});

test("a report signed later than now, or before its period began, is refused", async () => {
  const { numbers, clock } = await testing(), p = seal(report()), at = BigInt(Date.parse(String(p.report.published_at)) / 1000 | 0);
  clock.now = at - 1n;
  await fails(numbers.call("carry", [signed(p)]), "WrongTime");
  clock.now = at;
  await numbers.call("carry", [signed(p)]);
  await fails(numbers.call("carry", [signed(seal(report({ period_start: Number(at) + 1 })))]), "WrongTime");
});
