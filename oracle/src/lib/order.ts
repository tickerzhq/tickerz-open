// Comparators for Array.prototype.sort. A sort with no comparator turns every item into a string first, so numbers
// sort as text (10 before 9) and rows sort by their joined text. These say what is compared, in the order a plain
// sort gives strings (UTF-16 code units, not the reader's locale), so swapping one in keeps the order a test pins.

import { must } from "./must.ts";

/** Strings in code unit order, the order a plain sort gives them. */
export function codeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Entries, map pairs or rows by their first item, a string key. */
export function byKey<T extends readonly [string, ...unknown[]]>(a: T, b: T): number {
  return codeUnits(a[0], b[0]);
}

type Item = string | number | boolean;

/** Rows of strings, numbers or booleans, item by item: numbers by value, strings by code unit, false before true. */
export function byItems(a: readonly Item[], b: readonly Item[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i], y = b[i];
    if (x !== y) return must(x) < must(y) ? -1 : 1;
  }
  return a.length - b.length;
}
