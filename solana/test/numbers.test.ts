/** Real signed reports, through the compiled program: what it keeps, and everything it must refuse. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PUBLISHER, RECOUNT, fields, newestAddress, periodAddress, signatureIx, type Envelope, type Ix, type Report } from "../carry.ts";
import { about, load, newest, period, start } from "./chain.ts";
import { carry, realButRecount, recounted } from "./keys.ts";

const reports = load<Record<string, Envelope>>("reports");
const jobs = load<{ provisional: Envelope; final: Envelope }>("jobs-2026-11-01");
const NOW = Date.parse("2026-12-30T00:00:00Z") / 1000;
const keyOf = (r: Report) => ({ ticker: r.ticker, ruleHash: r.rule.hash, periodStart: r.period_start });

test("every kind of signed report is kept as signed, in one transaction", async () => {
  const c = await start(NOW);
  for (const [name, e] of [...Object.entries(reports), ["JOBS", jobs.provisional] as const]) {
    const r = await c.send(carry(e, c.payer.address));
    assert.ok(r.ok, `${name}: ${r.why}`);
    assert.equal(r.large, name === "LAYOFFS 2026-12-19", `${name}: ${r.size} bytes`);
    const { periodStart, ...of } = keyOf(e.report), held = c.data(periodAddress(keyOf(e.report)))!;
    assert.deepEqual([about(held), Number(held.readBigInt64LE(60)), about(c.data(newestAddress(keyOf(e.report)))!)], [of, periodStart, of]);
    const [n, more] = period(c.data(periodAddress(keyOf(e.report)))!);
    assert.equal(more, undefined);
    assert.deepEqual(n, {
      value: BigInt(e.report.value), publishedAt: Math.floor(Date.parse(e.report.published_at) / 1000), carriedAt: NOW, recountedAt: 0, reportHash: e.hash, replaces: e.report.finalizes ?? "0".repeat(64),
      ruleVersion: e.report.rule.version, decimals: e.report.decimals, status: e.report.status === "final" ? 1 : 0, cadence: ["hour", "day", "week", "month"].indexOf(e.report.cadence), settleable: e.report.settleable,
    });
    console.log(`  ${name}: ${r.size} bytes, ${r.units} compute units`);
  }
});

test("a final number follows the provisional one, and the recount's signature comes with it or after it", async () => {
  // The recount's own signature on this report starts with its Dec 30 2026 run, so a test key stands in for the recount here.
  const signed = recounted(jobs.final), k = keyOf(jobs.final.report), address = periodAddress(k);
  for (const together of [true, false]) {
    const c = await start(NOW, realButRecount());
    assert.ok((await c.send(carry(jobs.provisional, c.payer.address))).ok);
    c.setTime(NOW + 5);
    if (!together) {
      const alone = await c.send(carry(jobs.final, c.payer.address));
      assert.ok(alone.ok, alone.why);
      assert.deepEqual(period(c.data(address)!).map((n) => [n.status, n.carriedAt, n.recountedAt]), [[0, NOW, 0], [1, NOW + 5, 0]]);
      assert.equal(newest(c.data(newestAddress(k))!).recounted.carriedAt, 0);
      c.setTime(NOW + 9);
    }
    const shown = await c.send(carry(signed, c.payer.address)), at = together ? NOW + 5 : NOW + 9;
    assert.ok(shown.ok, shown.why);
    assert.ok(shown.size <= 1232);
    if (together) console.log(`  a final number with its recount: ${shown.size} bytes, ${shown.units} compute units`);
    const both = newest(c.data(newestAddress(k))!);
    for (const n of [both.newest, both.recounted]) assert.deepEqual([n.periodStart, n.value, n.status, n.recountedAt], [k.periodStart, BigInt(jobs.final.report.value), 1, at]);
    // Rent is paid in full after the account grew.
    assert.ok(c.rent(address) >= c.svm.minimumBalanceForRentExemption(BigInt(c.data(address)!.length)));

    // Sent again, by anyone: nothing changes, and nothing fails.
    const before = [c.data(address), c.data(newestAddress(k))];
    c.setTime(NOW + 50);
    for (const e of [jobs.final, jobs.provisional, signed]) { const r = await c.send(carry(e, c.payer.address)); assert.ok(r.ok, r.why); }
    assert.deepEqual([c.data(address), c.data(newestAddress(k))], before);
  }
});

test("a provisional number cannot come after the final one", async () => {
  const c = await start(NOW);
  assert.ok((await c.send(carry(jobs.final, c.payer.address))).ok);
  assert.match((await c.send(carry(jobs.provisional, c.payer.address))).why, /NotNewer/);
});

test("any changed field is another report, and is refused", async () => {
  const c = await start(NOW);
  const base = jobs.final;
  const change: [string, Partial<Report>][] = [
    ["ticker", { ticker: "JOBZ" }], ["rule", { rule: { ...base.report.rule, hash: "0".repeat(63) + "1" } }], ["rule version", { rule: { ...base.report.rule, version: 2 } }],
    ["period start", { period_start: base.report.period_start + 1 }], ["period", { period: "2026-11-02" }], ["value", { value: "-5999" }], ["sign", { value: "6000" }], ["decimals", { decimals: 1 }],
    ["unit", { unit: "Jobs" }], ["status", { status: "corrected", corrects: base.report.finalizes, finalizes: null }], ["provisional", { status: "provisional", finalizes: null }],
    ["what it finalizes", { finalizes: "1".repeat(64) }], ["cadence", { cadence: "week" }], ["settleable", { settleable: false }], ["published", { published_at: "2026-12-05T15:10:13.853Z" }],
    ["agreement", { agreement: "record" }], ["sources", { sources: base.report.sources.slice(1) }], ["no sources", { sources: [] }],
  ];
  for (const [name, part] of change) {
    const report = { ...base.report, ...part };
    // The accounts follow the changed fields, so only the signature can stop it.
    const [sig, ix] = carry(base, c.payer.address);
    const accounts = ix.accounts.map((a, i) => (i === 1 ? { ...a, address: periodAddress(keyOf(report)) } : i === 2 ? { ...a, address: newestAddress(keyOf(report)) } : a));
    const data = Uint8Array.from([...ix.data.slice(0, 8), ...fields(report), 0, 0, 0]);
    const r = await c.send([sig, { ...ix, accounts, data }]);
    assert.match(r.why, /NotSigned|NotAReport/, name);
  }
});

test("a quote or a backslash in a field is refused before anything is hashed", async () => {
  const c = await start(NOW);
  // The same signed text, cut in another place: the agreement swallows the cadence.
  const [sig, ix] = carry(jobs.final, c.payer.address);
  for (const agreement of ['official","cadence":"month', "official\\", "official\n"]) {
    const data = Uint8Array.from([...ix.data.slice(0, 8), ...fields({ ...jobs.final.report, agreement }), 0, 0, 0]);
    assert.match((await c.send([sig, { ...ix, data }])).why, /NotAReport/);
  }
  // A provisional report's text says it replaces nothing, so a field that says otherwise is signed by nobody.
  const [first, keep] = carry(jobs.provisional, c.payer.address);
  const data = Uint8Array.from([...keep.data.slice(0, 8), ...fields({ ...jobs.provisional.report, finalizes: "1".repeat(64) }), 0, 0, 0]);
  assert.match((await c.send([first, { ...keep, data }])).why, /NotAReport/);
});

test("only the publisher's signature keeps a number, and only the recount's marks one", async () => {
  const c = await start(NOW);
  const { final, provisional } = jobs;
  const [sig, ix] = carry(final, c.payer.address);
  const by = provisional.cosignatures.find((s) => s.by === RECOUNT)!;
  const refused = async (ixs: Ix[], why: RegExp, note: string) => { const r = await c.send(ixs); assert.equal(r.ok, false, note); assert.match(r.why, why, note); };

  await refused([ix], /NotSigned|Invalid|Unsupported/i, "no signature at all");
  await refused([signatureIx(provisional.signature, provisional.hash), ix], /NotSigned/, "the signature on another report");
  await refused([signatureIx(by, provisional.hash, "tickerz-cosign-v1:"), ix], /NotSigned/, "the recount's signature");
  await refused([signatureIx({ by: PUBLISHER, signature: provisional.signature.signature }, final.hash), ix], /InstructionError|Precompile|Custom/i, "a signature that does not check");
  // Every byte of the instruction's header and key is required, one at a time.
  for (let i = 0; i < 48; i++) {
    const data = Uint8Array.from(sig.data);
    data[i] ^= 1;
    assert.equal((await c.send([{ ...sig, data }, ix])).ok, false, `byte ${i}`);
  }
  // The same bytes for another program are no signature. It comes second, so this program is the one that refuses.
  const [, after] = carry(final, c.payer.address, 1);
  await refused([after, { ...sig, program: "11111111111111111111111111111111" }], /NotSigned/, "another program");
  // The recount's label is not the publisher's, and the other way round.
  await refused([signatureIx(final.signature, final.hash, "tickerz-cosign-v1:"), ix], /./, "another label");
  // A signature at another place is found only where it is said to be.
  assert.equal(c.data(periodAddress(keyOf(final.report))), null, "nothing was kept");
  const [, moved] = carry(final, c.payer.address, 1);
  await refused([sig, moved], /NotSigned/, "the wrong place");
  assert.ok((await c.send([signatureIx(provisional.signature, provisional.hash), sig, moved])).ok, "the right place");

  // The recount's real signature on the provisional report is no signature on the final one, and marks no provisional one.
  await refused(carry({ ...final, final_cosignature: by }, c.payer.address), /InstructionError|Precompile|Custom/i, "it does not check on this report's hash");
  const [first, , ix2] = carry({ ...final, final_cosignature: by }, c.payer.address);
  await refused([first, signatureIx(by, provisional.hash, "tickerz-cosign-v1:"), ix2], /NotSigned/, "a good one, on another report");
  await refused([first, first, ix2], /NotSigned/, "the publisher cannot stand in for the recount");
  await refused(carry({ ...provisional, final_cosignature: by }, c.payer.address), /OnlyAFinalReportIsRecounted/, "a provisional report is not final, whoever signed it");
});

test("an account at another address is refused", async () => {
  const c = await start(NOW);
  const [sig, ix] = carry(jobs.final, c.payer.address);
  for (const i of [1, 2, 3]) {
    const accounts = ix.accounts.map((a, k) => (k === i ? { ...a, address: periodAddress(keyOf(reports.PERM.report)) } : a));
    assert.equal((await c.send([sig, { ...ix, accounts }])).ok, false, `account ${i}`);
  }
});
