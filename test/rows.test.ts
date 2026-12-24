/**
 * The rows behind a sum: a signed report can carry the rows it summed, and a recount that gets another total writes
 * its own rows and each row that differs. Run: node --import tsx test/rows.test.ts
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { rowsCompared } from "../oracle/src/lib/oracle/cosign";
import { checkParts, partsDiff, partsOf, partsText } from "../oracle/src/lib/oracle/parts";
import { rowsLine } from "../oracle/scripts/cosign";
import type { Report } from "../oracle/src/lib/oracle/report";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok ${name}`);
}

const signed = partsOf("st", "c3", new Map([["TX", 30], ["AK", 5], ["CA", 12]]));
const report = (parts?: typeof signed): Report => ({
  schema: "tickerz-report/1", kind: "index", ticker: "LAYOFFS", period: "2026-11-28", period_start: 0, cadence: "week", value: "47", decimals: 0,
  unit: "claims", status: "provisional", corrects: null, finalizes: null, rule: { version: 1, hash: "0".repeat(64) }, settleable: true,
  sources: [{ provider: "dol-ar539", value: "47", snapshot_sha256: "a".repeat(64), fetched_at: "2026-12-05T15:10:00.000Z", ...(parts ? { parts } : {}) }],
  agreement: "official", published_at: "2026-12-05T15:10:00.000Z", publisher: "p",
});

check("the rows are sorted by key, hashed as key,value lines, and must add up to the value", () => {
  assert.deepEqual(signed.rows, [["AK", "5"], ["CA", "12"], ["TX", "30"]]);
  assert.equal(partsText(signed.rows), "AK,5\nCA,12\nTX,30\n");
  assert.equal(signed.sha256, createHash("sha256").update("AK,5\nCA,12\nTX,30\n").digest("hex"));
  checkParts(signed, "47");
  assert.throws(() => checkParts(signed, "48"), /parts_sum_mismatch/);
  assert.throws(() => checkParts({ ...signed, rows: [["AK", "6"], ["CA", "12"], ["TX", "30"]] }, "48"), /parts_hash_mismatch/);
});

check("a recount with another total names each row that differs, and the differences add up to the gap", () => {
  const recounted = partsOf("st", "c3", new Map([["TX", 19], ["AK", 5], ["CA", 13]]));
  const rows = rowsCompared(report(signed), { value: "37", how: "test", parts: recounted })!;
  assert.deepEqual(rows.differ, [{ key: "CA", signed: "12", recounted: "13" }, { key: "TX", signed: "30", recounted: "19" }]);
  assert.equal(rows.differ!.reduce((a, d) => a + Number(d.recounted) - Number(d.signed), 0), 37 - 47);
  assert.deepEqual([rows.signed_sha256, rows.recounted_sha256, rows.recounted], [signed.sha256, recounted.sha256, recounted.rows]);
  assert.equal(rowsLine(rows), ", rows that differ: CA TX");
  assert.deepEqual(partsDiff(signed, signed), []);
});

check("a report signed without rows gets the recount's rows and no claimed difference", () => {
  const recounted = partsOf("st", "c3", new Map([["TX", 19], ["AK", 5], ["CA", 13]]));
  const rows = rowsCompared(report(), { value: "37", how: "test", parts: recounted })!;
  assert.equal(rows.differ, null);
  assert.equal(rows.signed_sha256, null);
  assert.deepEqual(rows.recounted, recounted.rows);
  assert.equal(rowsCompared(report(signed), { value: "37", how: "test" }), undefined);
});

console.log(`${passed} passed`);
