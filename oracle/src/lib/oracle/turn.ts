/**
 * Which of a long list to ask for this time: the `newest` first ones, and of the rest those whose turn it is. Some are
 * never answered, and no number of those may keep an answered one waiting. A report's turn comes from its own hash, one
 * tick in `within`, so nothing that joins or leaves the list moves it: whatever stays on the list is asked for at least
 * once in any `within` ticks. Proved in tickerz-open's lean/Final.lean.
 */
export function turn<T>(all: readonly T[], tick: number, newest: number, within: number, hash: (x: T) => string): T[] {
  return all.filter((x, i) => i < newest || parseInt(hash(x).slice(0, 8), 16) % within === tick % within);
}
