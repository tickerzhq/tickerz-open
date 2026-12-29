/**
 * A city's month is counted only when the city's file is known to run past the month's end (tickerz #2168). Before, one
 * row in the month was enough, so a file that stopped on the 12th read as a whole month. No network: a fake portal
 * holds made-up rows for $BARF, food poisoning reports to New York City 311. A month whose rows are not that many
 * different records is not counted either.
 * Run: node --import tsx test/whole-month.test.ts
 */
import assert from "node:assert/strict";
import { indexByTicker } from "../oracle/src/lib/indices/registry";
import { readPeriod } from "../oracle/src/lib/oracle/recount";

declare global {
  interface RequestInit {
    cache?: "default" | "force-cache" | "no-cache" | "no-store" | "only-if-cached" | "reload";
  }
}

const NOW = Date.parse("2026-12-10T12:00:00Z");
const def = indexByTicker("BARF");
assert.ok(def, "$BARF is in the registry");

/** A portal whose file ends on `last`: the month's own count, and whether any row falls in the dates a query names. */
const recount = (last: string, records = "120") =>
  readPeriod(def, "2026-11-01", {
    now: NOW,
    fetchImpl: (async (url: string) => {
      const q = new URL(String(url)).searchParams;
      const where = q.get("$where") ?? "";
      const [, from = ""] = />= '(\d{4}-\d{2}-\d{2})/.exec(where) ?? [];
      const rows = q.get("$limit") === "1"
        ? (last >= from ? [{ created_date: `${last}T09:00:00.000` }] : [])
        : from <= "2026-11-01" ? [{ m: "2026-11-01T00:00:00.000", n: "120", i: records }] : [];
      return new Response(JSON.stringify(rows), { status: 200 });
    }) as unknown as typeof fetch,
  });

let passed = 0;
const whole = await recount("2026-12-08");
assert.equal(whole.value, 120, "the file runs past November, so November is counted");
passed++;

const stopped = await recount("2026-11-12");
assert.equal(stopped.value, null, "the file stopped on November 12: no count, never 120 as a whole month");
assert.match(stopped.error ?? "", /socrata_behind/);
passed++;

const repeated = await recount("2026-12-08", "118");
assert.equal(repeated.value, null, "120 rows, 118 records: two are counted twice, so there is no count");
assert.match(repeated.error ?? "", /socrata_repeats/);
passed++;

console.log(`${passed} passed`);
