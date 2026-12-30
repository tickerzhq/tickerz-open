/** What no real report shows yet: corrections, odd values and times, on the program with a test's own keys in place of the pinned ones. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PUBLISHER, RECOUNT, RESOLVER, canonical, carry as live, checkQuestion, fields, filedUnder, marketAddress, questionFields, newestAddress, periodAddress, resolve, type Envelope, type Question, type Report } from "../carry.ts";
import { about, load, newest, openAnyway, period, start, type Chain } from "./chain.ts";
import { carry as bring, crossed, envelope, recounted, swapped } from "./keys.ts";

const NOW = Date.parse("2026-12-05T00:00:00Z") / 1000, DAY = 86_400;
const iso = (t: number) => new Date(t * 1000).toISOString();
const keyOf = (r: Report) => ({ ticker: r.ticker, ruleHash: r.rule.hash, periodStart: r.period_start });
const begin = () => start(NOW, swapped());
const ok = async (c: Chain, ixs: Parameters<Chain["send"]>[0], note = "") => { const r = await c.send(ixs); assert.ok(r.ok, `${note} ${r.why}`); return r; };
const no = async (c: Chain, ixs: Parameters<Chain["send"]>[0], why: RegExp, note = "") => { const r = await c.send(ixs); assert.equal(r.ok, false, note); assert.match(r.why, why, note); };
const carry = (c: Chain, e: Envelope) => ok(c, bring(e, c.payer.address));
/** The same number again, now with the recount's signature. */
const show = (c: Chain, e: Envelope) => carry(c, recounted(e));

const first = envelope({});
const final = envelope({ status: "final", finalizes: first.hash, published_at: "2026-12-03T10:00:00.000Z" });
const correction = envelope({ status: "corrected", corrects: final.hash, value: "90", published_at: "2026-12-04T10:00:00.000Z" });
const question: Question = { ...keyOf(first.report), periodEnd: Date.parse("2026-12-02T00:00:00Z") / 1000, above: 95n, decimals: 0, deadline: NOW + 5 * DAY };
const payouts = (c: Chain, q = question) => { const d = c.data(marketAddress(q))!; return [d.readUInt32LE(76), d.readUInt32LE(80)]; };
const settle = async (c: Chain, q = question) => { await ok(c, [resolve(q)]); return payouts(c, q); };

test("the program refuses these keys until they are swapped in, and the real reports after", async () => {
  const real = await start(NOW);
  await no(real, bring(first, real.payer.address), /NotSigned/);
  const c = await begin();
  await no(c, bring(load<Record<string, Envelope>>("reports").PERM, c.payer.address), /NotSigned/);
});

test("a good signature on the other key's words is refused", async () => {
  const c = await begin();
  await no(c, [crossed(first).carry, bring(first, c.payer.address)[1]], /NotSigned/);
  for (const e of [first, final]) await carry(c, e);
  const [mine, , keep] = bring(recounted(final), c.payer.address);
  await no(c, [mine, crossed(final).recount, keep], /NotSigned/);
});

test("a provisional number is followed only by a later one", async () => {
  const c = await begin();
  await carry(c, first);
  for (const published_at of [first.report.published_at, "2026-12-02T09:59:59.000Z"]) await no(c, bring(envelope({ value: "99", published_at }), c.payer.address), /NotNewer/, published_at);
  await carry(c, envelope({ value: "99", published_at: "2026-12-02T10:00:01.000Z" }));
  await no(c, bring(envelope({ period: "x", period_start: 1, decimals: 13 }), c.payer.address), /NotAReport/, "more decimals than a value has room for");
});

test("the recount's signature counts on the final report it is over, and on nothing else", async () => {
  const c = await begin(), k = keyOf(first.report), at = periodAddress(k);
  await no(c, bring(recounted(first), c.payer.address), /OnlyAFinalReportIsRecounted/, "a provisional report");
  // The publisher's key signs a second final report of the same number. The recount's signatures are public, on the provisional report and on the real final one.
  const twin = envelope({ ...final.report, published_at: "2026-12-03T10:00:01.000Z" });
  for (const on of [first.hash, final.hash]) {
    const [mine, , keep] = bring(recounted(twin), c.payer.address);
    await no(c, [mine, bring(recounted(final, on), c.payer.address)[1], keep], on === final.hash ? /NotSigned/ : /./, "its signature on another report");
  }
  await carry(c, recounted(final));
  await carry(c, correction);
  await no(c, bring(recounted(correction), c.payer.address), /OnlyAFinalReportIsRecounted/, "a correction");
  await no(c, bring(twin, c.payer.address), /NotNewer/, "a second final report revives no corrected number");
  assert.deepEqual(period(c.data(at)!).map((n) => [n.reportHash, n.recountedAt > 0]), [[final.hash, true], [correction.hash, false]]);
});

test("false numbers under the publisher's key keep no recounted number out", async () => {
  const lie = envelope({ value: "1", status: "final", finalizes: "cd".repeat(32), published_at: "2026-12-03T09:00:00.000Z" });
  const worse = envelope({ value: "2", status: "corrected", corrects: lie.hash, published_at: "2026-12-03T09:30:00.000Z" });
  const fake = envelope({ value: "3", published_at: "2026-12-04T23:00:00.000Z" });
  for (const [note, before] of [["a false final number", [lie]], ["and a correction of it", [lie, worse]], ["a provisional one dated later", [fake]]] as const) {
    const c = await begin(), k = keyOf(first.report);
    await ok(c, [openAnyway(question, c.payer.address)]);
    for (const e of before) await carry(c, e);
    await no(c, bring(final, c.payer.address), /NotNewer/, "without the recount it waits in line");
    await carry(c, recounted(final));
    assert.equal(newest(c.data(newestAddress(k))!).recounted.value, 100n, note);
    await no(c, bring(lie.hash === before[0].hash ? envelope({ value: "9", status: "corrected", corrects: before.at(-1)!.hash, published_at: "2026-12-04T10:00:00.000Z" }) : lie, c.payer.address), /NotTheOneItCorrects|NotNewer/, "and nothing false follows it");
    // The next recounted number for the period changes nothing: it has one.
    await no(c, bring(recounted(envelope({ ...final.report, value: "101" })), c.payer.address), /NotNewer/);
    c.setTime(NOW + DAY);
    assert.deepEqual(await settle(c), [1, 0], note);
  }
});

test("a report dated later than now, or before its period began, is refused", async () => {
  const c = await begin();
  await no(c, bring(envelope({ published_at: iso(NOW + 1) }), c.payer.address), /WrongTime/, "a second ahead");
  await carry(c, envelope({ published_at: iso(NOW) }));
  const start = first.report.period_start;
  await no(c, bring(envelope({ period_start: start + 1, published_at: iso(start) }), c.payer.address), /WrongTime/, "signed before its period");
  await carry(c, envelope({ period_start: start + 2, published_at: iso(start + 2) }));
  await no(c, bring(envelope({ period_start: 9_007_199_254_740_991 }), c.payer.address), /WrongTime/, "no far period can sit in the newest account");
});

test("money sent to an address before anything is there stops nothing", async () => {
  const c = await begin();
  const k = keyOf(first.report);
  const give = (to: string) => ({ program: "11111111111111111111111111111111", data: Uint8Array.from([2, 0, 0, 0, 64, 66, 15, 0, 0, 0, 0, 0]), accounts: [{ address: c.payer.address, writable: true, signer: true }, { address: to, writable: true, signer: false }] });
  for (const to of [periodAddress(k), newestAddress(k), RESOLVER]) await ok(c, [give(to)]);
  await ok(c, [openAnyway(question, c.payer.address)]);
  await no(c, [resolve(question)], /NotReady/);
  for (const e of [first, final]) await carry(c, e);
  await show(c, final);
  c.setTime(NOW + DAY);
  assert.deepEqual(await settle(c), [1, 0]);
  // And an address with money and no number is a period nobody brought.
  const empty = await begin();
  await ok(empty, [openAnyway(question, empty.payer.address), { ...give(periodAddress(k)), accounts: [{ address: empty.payer.address, writable: true, signer: true }, { address: periodAddress(k), writable: true, signer: false }] }]);
  empty.setTime(question.deadline);
  assert.deepEqual(await settle(empty), [1, 1]);
});

test("a correction names the number it corrects, and only the newest one", async () => {
  const c = await begin();
  const k = keyOf(first.report);
  await no(c, bring(correction, c.payer.address), /NotTheOneItCorrects/, "nothing is held");
  await carry(c, first);
  await no(c, bring(correction, c.payer.address), /NotTheOneItCorrects/, "the number it names is not held");
  await carry(c, final);
  await no(c, bring(envelope({ status: "final", finalizes: first.hash, value: "101", published_at: "2026-12-04T10:00:00.000Z" }), c.payer.address), /NotNewer/, "a second final");
  await show(c, final);
  await carry(c, correction);
  const again = envelope({ status: "corrected", corrects: final.hash, value: "80", published_at: "2026-12-04T12:00:00.000Z" });
  await no(c, bring(again, c.payer.address), /NotTheOneItCorrects/, "the final one is corrected already");
  const both = newest(c.data(newestAddress(k))!);
  assert.deepEqual([both.newest.value, both.newest.recountedAt, both.recounted.value, both.recounted.recountedAt], [90n, 0, 90n, 0], "the recount never signed the correction");
  await carry(c, envelope({ status: "corrected", corrects: correction.hash, value: "80", published_at: "2026-12-04T12:00:00.000Z" }));
  assert.deepEqual(period(c.data(periodAddress(k))!).map((n) => [n.value, n.status, n.recountedAt > 0]), [[100n, 0, false], [100n, 1, true], [90n, 2, false], [80n, 2, false]]);
});

test("a correction brought within the day stops the market, and one brought after it is settled changes nothing", async () => {
  const early = await begin();
  await ok(early, [openAnyway(question, early.payer.address)]);
  for (const e of [first, final]) await carry(early, e);
  await show(early, final);
  early.setTime(NOW + DAY - 1);
  await carry(early, correction);
  early.setTime(NOW + 2 * DAY);
  await no(early, [resolve(question)], /NotReady/);
  early.setTime(question.deadline);
  assert.deepEqual(await settle(early), [1, 1]);

  const late = await begin();
  await ok(late, [openAnyway(question, late.payer.address)]);
  for (const e of [first, final]) await carry(late, e);
  await show(late, final);
  late.setTime(NOW + DAY);
  assert.deepEqual(await settle(late), [1, 0]);
  await carry(late, correction);
  assert.equal((await late.send([resolve(question)])).ok, false);
  assert.deepEqual(payouts(late), [1, 0]);
});

test("a market settles only on a number that fits the question", async () => {
  const cases: [string, Partial<Report>, Partial<Question>][] = [
    ["not settleable", { settleable: false }, {}], ["other decimals", { decimals: 2 }, {}], ["signed before the period ended", {}, { periodEnd: Date.parse("2026-12-03T10:00:01Z") / 1000 }],
  ];
  for (const [note, report, ask] of cases) {
    const c = await begin();
    const q = { ...question, ...ask };
    await ok(c, [openAnyway(q, c.payer.address)]);
    const p = envelope(report), f = envelope({ ...report, status: "final", finalizes: p.hash, published_at: "2026-12-03T10:00:00.000Z" });
    for (const e of [p, f]) await carry(c, e);
    await show(c, f);
    c.setTime(NOW + DAY);
    await no(c, [resolve(q)], /NotReady/, note);
    c.setTime(q.deadline);
    assert.deepEqual(await settle(c, q), [1, 1], note);
  }
});

test("an older period brought later is kept, and is not the newest", async () => {
  const c = await begin();
  const old = envelope({ period: "2026-11-30", period_start: first.report.period_start - DAY, published_at: "2026-12-04T10:00:00.000Z", value: "7" });
  await carry(c, first);
  await carry(c, old);
  assert.equal(newest(c.data(newestAddress(keyOf(first.report)))!).newest.value, 100n);
  assert.equal(period(c.data(periodAddress(keyOf(old.report)))!)[0].value, 7n);
});

test("the text is written as Tickerz writes it, for any report", async () => {
  const c = await begin();
  c.setTime(253_402_300_800);
  // A fixed sequence, so a failure comes back the same.
  let seed = 7;
  const pick = (n: number) => { seed = (seed * 48_271) % 2_147_483_647; return seed % n; };
  const values = ["0", "-1", "1", "9223372036854775807", "-9223372036854775808", "-9223372036854775807", "1000000000000"];
  const units = ["things", "deg C", "US$ '000", "~", "a/b", "{}", "],'x':[", ""];
  const sources: unknown[][] = [[], [{ b: 1, a: [null, true, "q\"\\\n"] }], [{ url: "https://xn--fsq.jp/a?b=%E4%BE%8B" }, "x"], [{ nested: { z: 0, y: [[]] } }]];
  for (let i = 0; i < 250; i++) {
    const t = i < 8 ? [0, 0.001, 951_782_399.999, 951_782_400, 1_709_164_800, 4_107_542_399, 253_402_300_799.999, 1_798_761_599.01][i] : pick(2_000_000_000) * 2 + pick(1000) / 1000;
    const status = ["provisional", "final"][pick(2)];
    const e = envelope({
      ticker: ["AB", "A.B2", "ABCDEFGHIJKLMNOPQRST"][pick(3)], period_start: Math.min(i * 3600, Math.floor(Math.round(t * 1000) / 1000)), period: `p${i}`, published_at: new Date(Math.round(t * 1000)).toISOString(), value: values[pick(values.length)], decimals: pick(13), unit: units[pick(units.length)],
      status, finalizes: status === "final" ? "0f".repeat(32) : null, cadence: ["hour", "day", "week", "month"][pick(4)], settleable: pick(2) === 1, sources: sources[pick(sources.length)], agreement: ["exact", "", "e/2"][pick(3)],
      rule: { hash: i.toString(16).padStart(64, "c"), version: [0, 1, 4_294_967_295][pick(3)] },
    });
    await carry(c, e);
    const [n] = period(c.data(periodAddress(keyOf(e.report)))!);
    assert.deepEqual([n.reportHash, String(n.value), n.publishedAt], [e.hash, e.report.value, Math.floor(Math.round(t * 1000) / 1000)]);
  }
});

test("a recount shown after the correction marks the final number, and the period still stands at the correction", async () => {
  const c = await begin();
  const k = keyOf(first.report);
  for (const e of [first, final, correction]) await carry(c, e);
  await show(c, final);
  assert.deepEqual(period(c.data(periodAddress(k))!).map((n) => n.recountedAt), [0, NOW, 0]);
  const both = newest(c.data(newestAddress(k))!);
  assert.deepEqual([both.newest.value, both.recounted.value, both.recounted.recountedAt], [90n, 90n, 0]);
});

test("a correction signed under a new rule is filed with the number it corrects", async () => {
  const c = await begin();
  const k = keyOf(first.report);
  await ok(c, [openAnyway(question, c.payer.address)]);
  const rule = { hash: "cd".repeat(32), version: 2 };
  const fix = envelope({ status: "corrected", corrects: final.hash, value: "90", published_at: "2026-12-04T10:00:00.000Z", rule });
  const under = (e: Envelope, hash = first.report.rule.hash) => bring(e, c.payer.address, 0, hash);
  await carry(c, first);
  await no(c, under(fix), /NotTheOneItCorrects/, "the number it names is not held");
  await carry(c, final);
  await show(c, final);
  await no(c, bring(fix, c.payer.address), /NotTheOneItCorrects/, "its own rule holds nothing to correct");
  await no(c, under(fix, "ef".repeat(32)), /NotTheOneItCorrects/, "nor does a third one");
  // Only a correction can be filed under another rule, because only a correction names the number it belongs with.
  const other = envelope({ rule });
  await no(c, under(other), /NotTheOneItCorrects/, "a provisional number");
  await no(c, under(envelope({ rule, status: "final", finalizes: other.hash })), /NotTheOneItCorrects/, "a final number");
  await ok(c, under(fix));
  await ok(c, under(fix), "sent again");
  assert.deepEqual(period(c.data(periodAddress(k))!).map((n) => [n.value, n.status, n.ruleVersion]), [[100n, 0, 1], [100n, 1, 1], [90n, 2, 2]]);
  assert.equal(c.data(periodAddress({ ...k, ruleHash: rule.hash })), null);
  for (const a of [periodAddress(k), newestAddress(k)]) assert.deepEqual(about(c.data(a)!), { ticker: k.ticker, ruleHash: k.ruleHash });
  assert.equal(newest(c.data(newestAddress(k))!).newest.value, 90n);
  // The market does not pay on the number it corrects.
  c.setTime(NOW + DAY);
  await no(c, [resolve(question)], /NotReady/);
  c.setTime(question.deadline);
  assert.deepEqual(await settle(c), [1, 1]);
});

test("the client finds the rule a correction is filed under, however many corrections came before", async () => {
  const c = await begin(), rule = { hash: "cd".repeat(32), version: 2 };
  const fix = envelope({ status: "corrected", corrects: final.hash, value: "90", published_at: "2026-12-04T10:00:00.000Z", rule });
  const again = envelope({ status: "corrected", corrects: fix.hash, value: "80", published_at: "2026-12-04T11:00:00.000Z", rule: { hash: "ef".repeat(32), version: 3 } });
  const all = [first, final, fix, again], read = async (hash: string) => all.find((e) => e.hash === hash)!;
  for (const e of all) {
    const filed = await filedUnder(e, read);
    assert.equal(filed, first.report.rule.hash);
    await ok(c, bring(e, c.payer.address, 0, filed === e.report.rule.hash ? undefined : filed));
  }
  assert.equal(period(c.data(periodAddress(keyOf(first.report)))!).length, 4);
  await assert.rejects(filedUnder(fix, async () => first), /not_the_one_it_corrects/);
  await assert.rejects(filedUnder(fix, async () => ({ ...final, report: { ...final.report, value: "1" } })), /hash_mismatch/);
  assert.throws(() => fields(envelope({ kind: "launch" }).report), /not_an_index: launch/);
});

test("once the day is over the answer is fixed, whoever comes first", async () => {
  for (const [after, pays] of [[DAY - 1, [1, 1]], [DAY, [1, 0]], [DAY + 5, [1, 0]]] as const) {
    const c = await begin();
    await ok(c, [openAnyway(question, c.payer.address)]);
    for (const e of [first, final]) await carry(c, e);
    await show(c, final);
    c.setTime(NOW + after);
    await carry(c, correction);
    c.setTime(question.deadline);
    assert.deepEqual(await settle(c), pays, `corrected ${after} seconds after the recount`);
  }
});

test("a letter outside ASCII, a rule of zeros or a text over 3,072 bytes is no report, and one of 3,072 fits a transaction with everything it can need", async () => {
  const c = await begin();
  for (const o of [{ unit: "\u00e9" }, { agreement: "\u767e" }, { period: "\u00e9" }, { sources: [{ provider: "\u00e9" }] }, { rule: { hash: "00".repeat(32), version: 1 } }]) await no(c, bring(envelope(o), c.payer.address), /NotAReport/, JSON.stringify(o));
  const of = (size: number, o: Partial<Report>) => { const at = (n: number) => envelope({ ...o, sources: [{ provider: "a".repeat(n) }] }); return at(size - canonical(at(0).report).length); };
  await no(c, bring(of(3073, {}), c.payer.address), /NotAReport/);
  const whole = of(3072, { status: "final", finalizes: first.hash, published_at: "2026-12-03T10:00:00.000Z", ticker: "ABCDEFGHIJKLMNOPQRST", value: "-9223372036854775808" });
  await carry(c, recounted(whole));
  const r = await ok(c, bring(of(3072, { status: "corrected", corrects: whole.hash, published_at: "2026-12-04T10:00:00.000Z", ticker: "ABCDEFGHIJKLMNOPQRST", rule: { hash: "cd".repeat(32), version: 2 } }), c.payer.address, 0, whole.report.rule.hash));
  console.log(`  ${r.size} bytes, ${r.units} compute units`);
});

test("who an envelope says signed it is not used: the two keys the program is built with are", async () => {
  const keys = { publisher: first.signature.by, recount: recounted(final).final_cosignature!.by }, c = await begin(), e = recounted(final), wrong = "x";
  const said = { ...e, signature: { ...e.signature, by: wrong }, final_cosignature: { ...e.final_cosignature!, by: wrong } };
  await ok(c, live(said, c.payer.address, 0, undefined, keys));
  const real = load<Record<string, Envelope>>("reports").PERM;
  assert.deepEqual(live({ ...real, signature: { ...real.signature, by: wrong } }, c.payer.address), live(real, c.payer.address));
  assert.deepEqual([real.signature.by, RECOUNT.length], [PUBLISHER, 44]);
});

test("a question no report can answer still closes, void, and the client does not make one", async () => {
  for (const ticker of ["", "A", "jobs", "JOBS (US jobs)", "A".repeat(20), "A".repeat(21), "JOBS (US jobs, as first published)"]) {
    const c = await begin();
    const q = { ...question, ticker };
    await ok(c, [openAnyway(q, c.payer.address)]);
    // No address stands for such a ticker, so any account may be named in its place, one that holds a number included.
    for (const e of [first, final]) await carry(c, e);
    await show(c, final);
    const ix = resolve({ ...question, above: 0n });
    const asked = { ...ix, data: Uint8Array.from([...ix.data.slice(0, 8), ...questionFields(q)]), accounts: ix.accounts.map((a, i) => (i === 2 ? { ...a, address: marketAddress(q) } : i === 0 && ticker.length === 20 ? { ...a, address: periodAddress(q) } : a)) };
    c.setTime(NOW + 2 * DAY);
    await no(c, [asked], /NotReady/, ticker);
    c.setTime(q.deadline);
    await ok(c, [asked], ticker);
    assert.deepEqual(payouts(c, q), [1, 1], ticker);
    assert.throws(() => checkQuestion(q, first, NOW, first.signature.by), /cannot_settle/);
  }
  assert.throws(() => periodAddress({ ...keyOf(first.report), ticker: "A".repeat(33) }), /seed_too_long/);
});

test("a number that signs every part of its total is kept, in a version 1 transaction", async () => {
  const c = await begin();
  const rows = Array.from({ length: 53 }, (_, i) => [String.fromCharCode(65 + (i % 26), 65 + Math.floor(i / 26)), String(1000 + i * 731)]);
  const sources = [{ parts: { by: "st", of: "c3", rows }, url: "https://example.com" }];
  const p = envelope({ sources }), f = envelope({ sources, status: "final", finalizes: p.hash, published_at: "2026-12-03T10:00:00.000Z" });
  for (const e of [p, f, recounted(f)]) assert.ok((await carry(c, e)).large);
  assert.ok(period(c.data(periodAddress(keyOf(p.report)))!)[1].recountedAt > 0);
});

test("a period fills up with false numbers, and the recounted one and its correction still follow", async () => {
  const c = await begin();
  await ok(c, [openAnyway(question, c.payer.address)]);
  // Read whole, 120 numbers filled the program's memory, and nothing could follow them. An account holds 10 MB.
  const units: number[] = [], at = periodAddress(keyOf(first.report));
  let last = first;
  for (let i = 0; i < 1000; i++) units.push((await carry(c, last = envelope({ value: String(i), published_at: iso(NOW - 3 * DAY + i) }))).units);
  assert.equal(period(c.data(at)!).length, 1000);
  // The next one takes the place of the last, and the period grows no more.
  const paid = c.rent(at);
  await no(c, bring(envelope({ value: "0", published_at: iso(NOW - 3 * DAY + 998) }), c.payer.address), /NotNewer/);
  await carry(c, last = envelope({ value: "1000", published_at: iso(NOW - 3 * DAY + 1000) }));
  assert.deepEqual(period(c.data(at)!).slice(-2).map((n) => n.value), [998n, 1000n]);
  assert.deepEqual([period(c.data(at)!).length, c.rent(at)], [1000, paid]);
  const f = envelope({ value: "999", status: "final", finalizes: last.hash, published_at: iso(NOW - DAY) });
  await carry(c, recounted(f));
  c.setTime(NOW + DAY - 1);
  const fixed = await carry(c, envelope({ value: "1", status: "corrected", corrects: f.hash, published_at: iso(NOW) }));
  assert.deepEqual(period(c.data(at)!).slice(-2).map((n) => [n.value, n.recountedAt]), [[999n, NOW], [1n, 0]]);
  assert.equal(c.rent(at), c.svm.minimumBalanceForRentExemption(BigInt(c.data(at)!.length)));
  c.setTime(question.deadline);
  assert.deepEqual(await settle(c), [1, 1]);
  console.log(`  compute units: the first ${units[0]}, the 40th ${units[39]}, the 1,000th ${units[999]}, a correction after 1,001 ${fixed.units}`);
  assert.ok(fixed.units < 200_000);
});
