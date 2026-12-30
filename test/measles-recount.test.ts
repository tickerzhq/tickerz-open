// The CDC's weekly table behind $MEASLES (oracle/src/lib/indices/nndss.ts), read by the recount as the cosigner reads it.
// The totals are the CDC's own, from data.cdc.gov on Dec 30 2026. No network.
import assert from "node:assert/strict";
import { indexByTicker } from "../oracle/src/lib/indices/registry.ts";
import { readPeriod } from "../oracle/src/lib/oracle/recount.ts";

let passed = 0;
const check = async (name: string, fn: () => Promise<void>) => { await fn(); passed++; console.log(`ok ${name}`); };

const MEASLES = indexByTicker("MEASLES")!;
const now = Date.parse("2026-12-30T17:00:00Z");
/** One week's two national rows. A total that is not a number is the table's mark for it. */
const week = (year: number, n: number, ...totals: string[]) => totals.map((t, i) => ({
  states: "Total", year: String(year), week: String(n), label: ["Measles, Imported", "Measles, Indigenous"][i], ...(/^\d/.test(t) ? { m3: t } : { m3_flag: t }),
}));
const answer = (rows: object[]) => (async () => new Response(JSON.stringify(rows))) as typeof fetch;
const read = (period: string, rows: object[]) => readPeriod(MEASLES, period, { now, fetchImpl: answer(rows) });

await check("a week is what the year's running total grew by", async () => {
  assert.equal((await read("2026-12-26", [...week(2026, 50, "90.0", "8557.0"), ...week(2026, 51, "91.0", "8823.0")])).value, 267);
});
await check("the first week of a year is its own running total", async () => {
  assert.equal((await read("2026-01-10", [...week(2025, 53, "154.0", "1872.0"), ...week(2026, 1, "2.0", "23.0")])).value, 25);
});
await check("a week without the table before it, or with a total not reported, is no count", async () => {
  assert.equal((await read("2026-12-26", [...week(2026, 49, "88.0", "7422.0"), ...week(2026, 51, "91.0", "8823.0")])).value, null);
  assert.equal((await read("2026-12-26", [...week(2026, 49, "88.0", "7422.0"), ...week(2026, 50, "N", "8557.0"), ...week(2026, 51, "91.0", "8823.0")])).value, null);
});
await check("a row that is not the country's is an error, never a count", async () => {
  const r = await read("2026-12-26", [{ ...week(2026, 51, "91.0")[0], states: "OHIO" }]);
  assert.equal(r.value, null);
  assert.equal(r.error, "nndss_other_row");
});
console.log(`${passed} passed`);
