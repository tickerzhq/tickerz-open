import { test } from "node:test";
import assert from "node:assert/strict";
import { type Hex } from "viem";
import { signed, tickerBytes, updateData, type Envelope } from "../carry";
import { PUBLISHER, RECOUNT, address, contracts, fails, finalOf, jobs, read, report, seal, sign, testing } from "./help";

test("the real $JOBS report: signed, recounted, and read through all three interfaces", async () => {
  const { numbers, deploy, clock } = await contracts(PUBLISHER, RECOUNT);
  const s = signed(jobs.final, RECOUNT, jobs.provisional), rule: Hex = `0x${(jobs.final.report.rule as { hash: string }).hash}`;
  const id = await numbers.call("carry", [s]);
  assert.ok(numbers.gas() < 1_800_000n, `gas ${numbers.gas()}`);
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
    const [n] = await numbers.call("numberFor", [await numbers.call("carry", [signed(e, RECOUNT)]), e.report.period_start]);
    assert.deepEqual([n.value, n.decimals, n.periodStart, n.recountedAt > 0n], [BigInt(e.report.value as string), e.report.decimals, e.report.period_start, false], f);
  }
});

test("numbers are kept in order: provisional, final, correction, and nothing is written over", async () => {
  const { numbers } = await testing();
  const p = seal(report()), later = seal(report({ value: "6", published_at: "2026-12-04T16:00:00.000Z" })), f = finalOf(later, { published_at: "2026-12-05T16:00:00.000Z" });
  await fails(numbers.call("carry", [signed(seal(report({ status: "corrected", corrects: p.hash })), address(2))]), "NotTheOneItCorrects");
  const id = await numbers.call("carry", [signed(p, address(2))]);
  await fails(numbers.call("carry", [signed(p, address(2))]), "AlreadyCarried");
  await numbers.call("carry", [signed(later, address(2))]);
  await fails(numbers.call("carry", [signed(p, address(2))]), "AlreadyCarried");
  await fails(numbers.call("carry", [signed(seal(report({ value: "4", published_at: "2026-12-04T15:00:00.000Z" })), address(2))]), "NotNewer");
  await fails(numbers.call("newest", [id, true]), "NoNumber");
  // Carried first without its recount, then with it: the same number gains the mark, once.
  await numbers.call("carry", [signed(f, address(2))]);
  await numbers.call("carry", [signed(f, address(2), later)]);
  await fails(numbers.call("carry", [signed(f, address(2), later)]), "AlreadyCarried");
  assert.equal((await numbers.call("newest", [id, true]))[0].value, 6n);
  await fails(numbers.call("carry", [signed(seal(report({ value: "9", published_at: "2026-12-09T00:00:00.000Z" })), address(2))]), "NotNewer");
  const fix = seal(report({ value: "7", status: "corrected", corrects: f.hash, published_at: "2026-12-10T00:00:00.000Z" }));
  await fails(numbers.call("carry", [signed(seal(report({ value: "7", status: "corrected", corrects: p.hash })), address(2))]), "NotTheOneItCorrects");
  await numbers.call("carry", [signed(fix, address(2))]);
  const all = await numbers.call("history", [id, 1793491200]);
  assert.deepEqual(all.map((n: any) => [n.value, n.status, n.recountedAt > 0n]), [[5n, 0, false], [6n, 0, false], [6n, 1, true], [7n, 2, false]]);
  // An older period arriving late is kept and does not become the newest.
  await numbers.call("carry", [signed(seal(report({ period_start: 1790812800, value: "1" })), address(2))]);
  assert.equal((await numbers.call("newest", [id, false]))[0].value, 7n);
});

test("a number counted under another rule has another id", async () => {
  const { numbers } = await testing();
  const a = await numbers.call("carry", [signed(seal(report()), address(2))]);
  const b = await numbers.call("carry", [signed(seal(report({ rule: { hash: "ee".repeat(32), version: 2 }, value: "50" })), address(2))]);
  assert.notEqual(a, b);
  assert.equal((await numbers.call("newest", [a, false]))[0].value, 5n);
});

test("a correction signed under a new rule is filed with the number it corrects", async () => {
  const { numbers } = await testing();
  const rule = { hash: "ee".repeat(32), version: 2 }, p = seal(report()), f = finalOf(p);
  const fix = (o = {}) => signed(seal(report({ rule, value: "7", status: "corrected", corrects: f.hash, published_at: "2026-12-10T00:00:00.000Z", ...o })), address(2));
  const id = await numbers.call("carry", [signed(p, address(2))]);
  await fails(numbers.call("carry", [fix()]), "NotTheOneItCorrects");
  await numbers.call("carry", [signed(f, address(2), p)]);
  // The hash it names is of another ticker's or another period's number, or of one that is not the newest.
  for (const o of [{ ticker: "TESU" }, { period_start: 1796083200 }, { corrects: p.hash }]) await fails(numbers.call("carry", [fix(o)]), "NotTheOneItCorrects");
  assert.equal(await numbers.call("carry", [fix()]), id);
  assert.deepEqual((await numbers.call("history", [id, 1793491200])).map((n: any) => [n.value, n.status]), [[5n, 0], [5n, 1], [7n, 2]]);
  // A correction of that correction, under a third rule, stays with them.
  const next = seal(report({ rule, value: "7", status: "corrected", corrects: f.hash, published_at: "2026-12-10T00:00:00.000Z" }));
  assert.equal(await numbers.call("carry", [fix({ rule: { hash: "dd".repeat(32), version: 3 }, corrects: next.hash, value: "8", published_at: "2026-12-11T00:00:00.000Z" })]), id);
  await fails(numbers.call("newest", [await numbers.call("idOf", [tickerBytes("TEST"), `0x${rule.hash}`]), false]), "NoNumber");
});

test("one key is not enough for a recounted number, and a recount of another number is refused", async () => {
  const { numbers } = await testing();
  const p = seal(report()), f = finalOf(p);
  await fails(numbers.call("carry", [signed(seal(report(), 3), address(2))]), "NotSignedByTickerz");
  await fails(numbers.call("carry", [signed(seal(report({ publisher: address(3) })), address(2))]), "NotSignedByTickerz");
  const forged = { ...f, cosignatures: [{ ...sign(1, "tickerz-cosign-v1:", p.hash), by: address(2) }] };
  await fails(numbers.call("carry", [signed(forged, address(2), { ...p, cosignatures: [] })]), "NotSignedByTheRecount");
  for (const o of [{ value: "6" }, { decimals: 1 }, { period_start: 1796083200 }, { ticker: "TESU" }, { rule: { hash: "ee".repeat(32), version: 1 } }, { unit: "other" }, { settleable: false }, { cadence: "week" }, { finalizes: "11".repeat(32) }])
    await fails(numbers.call("carry", [signed(finalOf(p, o), address(2), p)]), "RecountIsOfAnotherNumber");
  await fails(numbers.call("carry", [signed(p, address(2), p)]), "RecountIsOfAnotherNumber");
  await fails(numbers.call("carry", [signed(finalOf(p, { published_at: "2026-12-05T15:10:11.999Z" }), address(2), p)]), "DisputeWindowOpen");
  await numbers.call("carry", [signed(f, address(2), p)]);
});
