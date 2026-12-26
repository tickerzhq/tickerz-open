/**
 * The value an index read is known to hold, or a thrown error naming what was missing.
 *
 * `noUncheckedIndexedAccess` types every `xs[i]`, `record[key]` and regex group as possibly undefined. Where the code
 * already relies on the value being there (a loop inside the array's length, a group the pattern always captures, a
 * key the record was built with), `must(xs[i])` states that reliance and keeps the old behavior: reading a property of
 * a missing value threw a TypeError before, and now throws this error instead, which says so. Where a value can really
 * be missing, handle that case in the code; never reach for must() to quiet the checker there.
 */
export function must<T>(value: T | undefined, what = "a value"): T {
  if (value === undefined) throw new TypeError(`expected ${what}, found undefined`);
  return value;
}
