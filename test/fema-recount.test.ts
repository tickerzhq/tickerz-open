// OpenFEMA's FEMA Web Disaster Declarations behind $DISASTER (oracle/src/lib/indices/femaDeclarations.ts), read by the
// recount as the cosigner reads it. The pages are made here. No network.
import assert from "node:assert/strict";
import { indexByTicker } from "../oracle/src/lib/indices/registry.ts";
import { readPeriod } from "../oracle/src/lib/oracle/recount.ts";

let passed = 0;
const check = async (name: string, fn: () => Promise<void>) => { await fn(); passed++; console.log(`ok ${name}`); };

const DISASTER = indexByTicker("DISASTER")!;
const now = Date.parse("2027-01-02T17:00:00Z");
const rec = (number: number, day: string, type = "Major Disaster") => ({
  disasterNumber: number, declarationDate: `${day}T00:00:00.000Z`, declarationType: type,
});
const page = (rows: ReturnType<typeof rec>[], count = rows.length) =>
  JSON.stringify({ metadata: { count }, FemaWebDisasterDeclarations: rows });
const answers = (body: string, status = 200) => (async () => new Response(body, { status })) as typeof fetch;

await check("a month is counted again from OpenFEMA: each disaster number once", async () => {
  const r = await readPeriod(DISASTER, "2026-11-01", { now, fetchImpl: answers(page([rec(1, "2026-11-24"), rec(2, "2026-11-26", "Emergency")])) });
  assert.equal(r.value, 2);
});
await check("a month that still waits 14 days is no count", async () => {
  assert.equal((await readPeriod(DISASTER, "2026-12-01", { now, fetchImpl: answers(page([rec(3, "2026-12-02")])) })).value, null);
});
await check("a repeated disaster is an error, never a higher count", async () => {
  const r = await readPeriod(DISASTER, "2026-11-01", { now, fetchImpl: answers(page([rec(1, "2026-11-24"), rec(1, "2026-11-24")])) });
  assert.equal(r.value, null);
  assert.equal(r.error, "fema_repeat");
});
await check("a short answer is an error, never a lower count", async () => {
  const r = await readPeriod(DISASTER, "2026-11-01", { now, fetchImpl: answers(page([rec(1, "2026-11-24")], 2)) });
  assert.equal(r.value, null);
  assert.equal(r.error, "fema_short");
});
console.log(`${passed} passed`);
