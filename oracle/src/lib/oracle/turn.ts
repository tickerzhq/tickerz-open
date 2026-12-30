import { createHash } from "node:crypto";

/**
 * Which of a long list to ask for this time: the `newest` first ones, and of the rest those whose turn it is. Some are
 * never answered, and no number of those may keep an answered one waiting. A report's turn comes from its own hash, one
 * tick in `within`, so nothing that joins or leaves the list moves it: whatever stays on the list has its turn at least
 * once in any `within` ticks. Proved in tickerz-open's lean/Final.lean.
 */
export function turn<T>(all: readonly T[], tick: number, newest: number, within: number, hash: (x: T) => string): T[] {
  return all.filter((x, i) => i < newest || parseInt(hash(x).slice(0, 8), 16) % within === tick % within);
}

/**
 * The same reports in another order each tick, the same for everyone who asks. A run that stops early leaves some out,
 * and this way never the same ones each time.
 */
export function shuffled<T>(list: readonly T[], tick: number, hash: (x: T) => string): T[] {
  const place = new Map(list.map((x) => [x, createHash("sha256").update(`${tick}:${hash(x)}`).digest("hex")]));
  return [...list].sort((a, b) => ((place.get(a) ?? "") < (place.get(b) ?? "") ? -1 : 1));
}
