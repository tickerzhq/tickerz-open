/**
 * The recount of one $MODBOT day: every platform's share from the Commission's file, their mean, and rows that no longer
 * give the number refused. The file is in the Commission's format with invented counts: 20 shops, shop i with 10i + 5 of
 * its 1105 + 10i decisions made by a machine. No network.
 * Run: node --import tsx test/modbot-recount.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { indexByTicker } from "../oracle/src/lib/indices/registry";
import { checkParts, partsMean } from "../oracle/src/lib/oracle/parts";
import { readPeriod } from "../oracle/src/lib/oracle/recount";

declare global {
  interface RequestInit {
    cache?: "default" | "force-cache" | "no-cache" | "no-store" | "only-if-cached" | "reload";
  }
}

const DAY = "2026-12-27";
const def = indexByTicker("MODBOT");
assert.ok(def, "$MODBOT is in the registry");
const zip = readFileSync(new URL("./fixtures/dsa-2026-12.zip", import.meta.url));
const cell = (name: string, text: string) => `<td data-ecl-table-header="${name}" class="ecl-table__cell">${text}</td>`;
/** The Commission's list of days, with this many statements on December 27. */
const list = (n: string) => `<html><table><tr><th scope="col">Date</th><th scope="col">Statements of reasons</th></tr><tr class="ecl-table__row">${cell("Date", DAY)}\n${cell("Statements of reasons", n)}</tr></table></html>\n`;

const recount = (n: string) =>
  readPeriod(def, DAY, {
    now: Date.parse("2026-12-29T06:40:00Z"),
    fetchImpl: (async (url: string | URL | Request) => new Response(String(url).endsWith(".zip") ? new Uint8Array(zip) : list(n), { status: 200 })) as unknown as typeof fetch,
  });

let passed = 0;

const read = await recount("25&nbsp;199");
assert.equal(read.error, undefined);
// Worked out by hand: the 20 shares in tenths of a percent add up to 1776, and 1776 / 20 is 88.8, so 89.
assert.equal(read.value, 8.9);
passed++;

const parts = read.parts;
assert.ok(parts, "the shares come with the number");
assert.equal(parts.combine, "mean");
assert.equal(parts.rows.length, 20);
assert.equal(partsMean(parts), "89");
assert.doesNotThrow(() => checkParts(parts, "89"));
passed++;

assert.throws(() => checkParts(parts, "90"), "a value the rows do not give");
assert.throws(() => checkParts({ ...parts, rows: parts.rows.slice(1) }, "89"), "a platform left out");
passed++;

// The two totals 0.2% apart: no number for the day.
const apart = await recount("25&nbsp;250");
assert.equal(apart.value, null);
passed++;

console.log(`${passed} passed`);
