/**
 * One reader for any API that answers "how many, between these two moments", asked a day at a time (Dec 29 2026). It
 * shares the question, the total and the turns of countMonths.ts; an index says the rest in its registry entry.
 *
 * A day is the publisher's own calendar day (`zone`), and a day can truly be 0: nobody files on Christmas. So a 0 is
 * not refused, and the source has to show three things before any day of a run prints:
 *   - it holds nothing on days still to come, or it has ignored the dates;
 *   - it holds a record from after the day, so the day is over and the source has kept going since;
 *   - the day and the days after it, asked apart, add up to no more than when asked together, or it has ignored the
 *     day's last moment. They can add up to less: a record filed between two questions is only in the later one.
 * A day with no record after it yet waits, however long the quiet lasts.
 *
 * When a day may print is stated in lean/CountDays.lean and tied to this file by countDays.test.ts. Nothing here writes.
 */
import { COUNT_AHEAD, COUNT_RUN_MS, COUNT_TRY_MS, askTotal, countPace, countUrl, type CountMonths } from "./countMonths";
import { addDays, type Getter, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";

export type CountDays = Pick<CountMonths, "from" | "ask" | "total" | "refuse" | "most" | "gapMs"> & {
  /** The time zone the publisher's day is in. */
  zone: string;
  /** The most questions one run asks, from the publisher's own limit a minute. */
  perRun: number;
};

class CountSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new CountSourceError(code); };

/** The newest days on file asked for again each run, so a record added or withdrawn late is kept as a revision. */
export const COUNT_DAYS_AGAIN = 7;
/** Days after a named day asked about first, for a record that shows the source went on. */
export const COUNT_DAYS_AFTER = 10;

/** The calendar day it is in a time zone. */
export function dayIn(zone: string, now: number): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/**
 * What a day prints, or null while it stays open. `mine` is the day's count, `ahead` the count for days still to come,
 * `after` the count of the days after it and `whole` the day and those days asked as one. lean/CountDays.lean is this rule.
 */
export function dayPrints(mine: number, ahead: number, after: number, whole: number): number | null {
  if (ahead !== 0 || after === 0 || mine + after > whole) return null;
  return mine;
}

/**
 * The days a run asks for once it has proved the dates, in order: those missing, newest first, then the newest on file
 * again. While history is missing one question in a run still goes to a day on file, a different one each hour, and one
 * run in four starts further back, so days that can never be read do not hold up the ones before them.
 */
export function dayOrder(from: string, newest: string, have: ReadonlySet<string>, now: number): string[] {
  const missing: string[] = [];
  for (let d = newest; d >= from; d = addDays(d, -1)) if (!have.has(d)) missing.push(d);
  const run = Math.floor(now / 36e5);
  const skip = run % 4 === 3 && missing.length ? (COUNT_DAYS_AGAIN * (1 + (Math.floor(run / 4) % 8))) % missing.length : 0;
  const again: string[] = [];
  for (let d = newest; d >= from && again.length < COUNT_DAYS_AGAIN; d = addDays(d, -1)) if (have.has(d)) again.push(d);
  const by = again.length ? run % again.length : 0;
  const turned = [...again.slice(by), ...again.slice(0, by)];
  return [...turned.slice(0, 1), ...missing.slice(skip), ...missing.slice(0, skip), ...turned.slice(1)];
}

/** The days from `from` to yesterday not on file, oldest first. The newest may only be waiting for a later record. */
export function countDaysMissing(f: Pick<CountDays, "from" | "zone">, o: { now: number; window: number; have: ReadonlySet<string> }): string[] {
  const today = dayIn(f.zone, o.now);
  const window = addDays(today, -o.window);
  const out: string[] = [];
  for (let d = f.from > window ? f.from : window; d < today; d = addDays(d, 1)) if (!o.have.has(d)) out.push(d);
  return out;
}

/** The count of each day that may print, from `from` on. `period`: one day for the Oracle, proved on its own. */
export async function readCountDays(f: CountDays, ctx: HumanCtx, period?: string): Promise<Observation[]> {
  const started = Date.now();
  const today = dayIn(f.zone, ctx.now);
  const newest = addDays(today, -1);
  const window = addDays(today, -ctx.window);
  const since = f.from > window ? f.from : window;
  if (newest < since || (period !== undefined && (period < since || period > newest))) return [];

  let asked = 0;
  /** Every request counts against the run's limit, one asked again too. */
  const get: Getter = (...a) => { asked++; return ctx.get(...a); };
  const timeoutMs = (): number => {
    const left = period === undefined ? COUNT_RUN_MS - (Date.now() - started) : COUNT_TRY_MS;
    if (left < 1000) throw Object.assign(new Error("count_out_of_time"), { name: "TimeoutError" });
    return Math.min(COUNT_TRY_MS, left);
  };
  /** The source's count from the start of `first` to the last moment of `last`. */
  const total = (first: string, last: string): Promise<number> => {
    return askTotal(get, countUrl(f.ask, first, addDays(last, 1)), f, timeoutMs);
  };
  const more = (): boolean => asked < f.perRun && Date.now() - started + f.gapMs * countPace.scale + 2000 < COUNT_RUN_MS;

  const ahead = await total(addDays(today, COUNT_AHEAD.from), addDays(today, COUNT_AHEAD.from + COUNT_AHEAD.days - 1));
  if (ahead !== 0) return fail("count_dates_ignored");

  /** Prove one day. `after` is counted before `whole`, so a record filed in between never holds the day. */
  const proved = async (d: string, mine: number, after: number, end: string): Promise<number | null> => {
    if (after === 0) return null;
    const value = dayPrints(mine, ahead, after, await total(d, end));
    return value ?? fail("count_last_date_ignored");
  };

  if (period !== undefined) {
    const last = addDays(period, COUNT_DAYS_AFTER);
    let end = last < today ? last : today;
    const mine = await total(period, period);
    let after = await total(addDays(period, 1), end);
    // Nothing for that long is a source that stopped for a while: any later record will do, as it does for a run.
    if (after === 0 && end < today) after = await total(addDays(period, 1), end = today);
    const value = await proved(period, mine, after, end);
    return value === null ? [] : [{ period, value }];
  }

  // The newest day the source has gone on from. The days passed on the way to it wait for the next record.
  const out = new Map<string, number>();
  let after = await total(today, today);
  let day = newest;
  for (; ; day = addDays(day, -1)) {
    // Two questions a day at most from here: its own count, and the check.
    if (day < since || !more()) return fail("count_behind");
    const mine = await total(day, day);
    const value = await proved(day, mine, after, today);
    if (value !== null) { out.set(day, value); break; }
    after += mine;
  }

  for (const d of dayOrder(since, addDays(day, -1), ctx.have, ctx.now)) {
    if (!more()) break;
    try {
      out.set(d, await total(d, d));
    } catch (e) {
      console.warn(`count_day_failed ${new URL(f.ask).host} ${d} ${e instanceof Error ? e.message : "failed"}`);
      // A day that cannot be read does not keep the others out. A source that says it is asked too fast is left alone.
      if (e instanceof Error && e.message === "count_http_429") break;
    }
  }
  return [...out].sort(([x], [y]) => (x < y ? -1 : 1)).map(([p, value]) => ({ period: p, value }));
}
