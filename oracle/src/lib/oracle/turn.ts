/**
 * Which of a long list to ask for this time: the first `each`, and one group of `each` from the rest, another group
 * every tick. Some are never answered, and no number of those keeps an answered one waiting for ever: each one's group
 * comes round once in as many ticks as there are groups. Proved in tickerz-open's lean/Final.lean.
 */
export function turn<T>(all: readonly T[], tick: number, each: number): T[] {
  const rest = all.slice(each), groups = Math.ceil(rest.length / each) || 1, at = (tick % groups) * each;
  return [...all.slice(0, each), ...rest.slice(at, at + each)];
}
