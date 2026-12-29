/**
 * The rows a signed number was made from, kept with the report (since Dec 24 2026).
 *
 * A report used to keep only the sha256 of the whole source file. When the publisher later rewrote the file, the signed
 * number and the recount differed and nobody could show which rows had moved: the Dec 19 2026 report of $LAYOFFS for
 * the week ending Dec 12 (207,570) against a file that read 206,391 four days later. A number that is a sum over a few
 * rows now signs those rows too, so a dispute is settled row by row: signed rows against recounted rows.
 *
 *   rows    one [key, value] pair per source row, sorted by key, each key once. The value is a scaled integer in a
 *           string, scaled like the report's value. For $LAYOFFS: 53 pairs, the jurisdiction code (column `st`) and its
 *           initial claims (column `c3`) for the signed week.
 *   sha256  of the rows as text: one line per row, "key,value" and a line feed, in the same order, UTF-8.
 *           From the Labor Department file, for a week W:  rows where rptdate is W, printed as st,c3, sorted, | sha256sum
 *   by, of  the source's own column names for the key and the value.
 *
 * A number can also be the average of its rows (Dec 29 2026, $MODBOT: each platform's share in tenths of a percent). Those
 * rows say so: combine "mean", and the value is their sum divided by how many there are, a half rounded up. Rows with no
 * `combine` add up, as every report before that day does.
 *
 * The rows sit inside the signed report (report.ts, SourceRead.parts), so the publisher's signature covers them. A
 * report signed before this has no `parts`, and its bytes and hash are what they were. Pure, no Node imports beyond the
 * hash, and part of the code tickerz-open runs (scripts/oracle/open-sync.mts).
 */
import { createHash } from "node:crypto";

export type Parts = { by: string; of: string; sha256: string; rows: [string, string][]; /** How the rows make the value. Absent: they add up. */ combine?: "mean" };

/** One row that differs between the signed rows and the recounted ones. Null: that side has no row for the key. */
export type PartDiff = { key: string; signed: string | null; recounted: string | null };

/** The most rows a report carries: the rows are for sums over a few named parts, never a file. */
export const PARTS_MAX = 400;

const KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const INT = /^-?\d{1,19}$/;

export const partsText = (rows: readonly (readonly [string, string])[]) => rows.map(([k, v]) => `${k},${v}\n`).join("");
export const partsHash = (rows: readonly (readonly [string, string])[]) => createHash("sha256").update(partsText(rows), "utf8").digest("hex");

/** The parts of one read: `values` by key, each a whole number already scaled like the report's value. */
export function partsOf(by: string, of: string, values: ReadonlyMap<string, number>): Parts {
  const rows = [...values.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([k, v]): [string, string] => {
    if (!Number.isSafeInteger(v)) throw new Error("parts_value_not_integer");
    return [k, String(v)];
  });
  return { by, of, sha256: partsHash(rows), rows };
}

/** The sum of the rows, as the report writes a value. */
export const partsSum = (p: Pick<Parts, "rows">) => p.rows.reduce((a, [, v]) => a + BigInt(v), 0n).toString();

/** The rows of a number that is their average. */
export const meanPartsOf = (by: string, of: string, values: ReadonlyMap<string, number>): Parts => ({ ...partsOf(by, of, values), combine: "mean" });

/** The average of the rows, a half rounded up. Null for a row below zero: no averaged number has one. */
export function partsMean(p: Pick<Parts, "rows">): string | null {
  const n = BigInt(p.rows.length);
  if (n === 0n || p.rows.some(([, v]) => BigInt(v) < 0n)) return null;
  return ((2n * BigInt(partsSum(p)) + n) / (2n * n)).toString();
}

/**
 * Checks the rows before anything signs them, and when anyone reads them: well formed, sorted, each key once, the hash
 * is the rows', and the rows add up to `value` (the read's value), or average to it. Throws a short reason.
 */
export function checkParts(p: Parts, value: string): void {
  if (p == null || typeof p !== "object" || !Array.isArray(p.rows)) throw new Error("bad_parts");
  const mean = p.combine === "mean";
  if (Object.keys(p).sort().join(",") !== (mean ? "by,combine,of,rows,sha256" : "by,of,rows,sha256")) throw new Error("bad_parts_fields");
  if (!KEY.test(p.by) || !KEY.test(p.of)) throw new Error("bad_parts_columns");
  if (p.rows.length === 0 || p.rows.length > PARTS_MAX) throw new Error("bad_parts_count");
  let last: string | null = null;
  for (const row of p.rows) {
    if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== "string" || typeof row[1] !== "string") throw new Error("bad_parts_row");
    if (!KEY.test(row[0]) || !INT.test(row[1])) throw new Error("bad_parts_row");
    if (last != null && !(last < row[0])) throw new Error("parts_not_sorted");
    last = row[0];
  }
  if (partsHash(p.rows) !== p.sha256) throw new Error("parts_hash_mismatch");
  if ((mean ? partsMean(p) : partsSum(p)) !== BigInt(value).toString()) throw new Error(mean ? "parts_mean_mismatch" : "parts_sum_mismatch");
}

/** Whether these are rows a reader can use: checkParts without the throw. */
export function partsOk(p: unknown, value: string): p is Parts {
  try {
    checkParts(p as Parts, value);
    return true;
  } catch {
    return false;
  }
}

/** The rows whose values differ, and the rows only one side has, sorted by key. Empty when the two are the same rows. */
export function partsDiff(signed: Pick<Parts, "rows">, recounted: Pick<Parts, "rows">): PartDiff[] {
  const a = new Map(signed.rows);
  const b = new Map(recounted.rows);
  return [...new Set([...a.keys(), ...b.keys()])].sort().flatMap((key) => {
    const s = a.get(key) ?? null;
    const r = b.get(key) ?? null;
    return s === r ? [] : [{ key, signed: s, recounted: r }];
  });
}

/**
 * What a dispute or a late recount keeps about the rows (disputes/<report hash>.json in tickerz-open): the rows the
 * recount read, with their hash, and beside them the rows that differ from the signed ones. `differ` is null when the
 * report carries no rows (signed before Dec 24 2026) or rows of other columns: then only the recount's side is known.
 */
export type RowsCompared = { by: string; of: string; signed_sha256: string | null; recounted_sha256: string; recounted: [string, string][]; differ: PartDiff[] | null };

export function compareParts(signed: Parts | undefined, recounted: Parts): RowsCompared {
  const same = signed != null && signed.by === recounted.by && signed.of === recounted.of;
  return {
    by: recounted.by, of: recounted.of, signed_sha256: signed?.sha256 ?? null, recounted_sha256: recounted.sha256,
    recounted: recounted.rows, differ: same ? partsDiff(signed, recounted) : null,
  };
}
