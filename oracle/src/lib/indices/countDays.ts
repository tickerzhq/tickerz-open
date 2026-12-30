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
 * A day with no record after it yet waits, however long the quiet lasts. A source whose records come in late says how
 * long to wait (`settleDays`): the record from after the day has to be from that many days after it.
 *
 * An index can leave out some of the source's records (`less`): the same question asked for those, taken off the day's
 * count. The three checks are asked of everything the source holds, so only the day itself costs a second question.
 *
 * When a day may print, and what is left of it, is stated in lean/CountDays.lean and tied to this file by countDays.test.ts. Nothing here writes.
 */
import { COUNT_AHEAD, COUNT_RUN_MS, COUNT_TRY_MS, askTotal, countPace, countUrl, fillDays, type CountMonths } from "./countMonths";
import { addDays, type Getter, type Observation, type Poster } from "./fetchers";
import type { HumanCtx } from "./human";

export type CountDays = Pick<CountMonths, "from" | "ask" | "total" | "refuse" | "most" | "gapMs"> & {
  /** The time zone the publisher's day is in. */
  zone: string;
  /** The most questions one run asks, from the publisher's own limit a minute. */
  perRun: number;
  /** How many questions a run may have open at once, for a publisher that is slow to answer and sets no limit: 1 when not given. The Oracle always asks one at a time. */
  atOnce?: number;
  /** For an API asked by POST: the JSON sent to `ask`, with the same blanks. */
  body?: string;
  /** The records left out: the same question asked for them alone, as an address or, with `body`, as the JSON sent. */
  less?: string;
  /**
   * How old a day is, in days, when a source that holds back the records left out lets them in: from, to. Such a day is
   * not counted, since a load between its two questions would take off records its total never had. An older day must
   * hold some of them, or the source no longer knows the filter.
   */
  lessDue?: [number, number];
  /** A day prints once the source holds a record from this many days after it: 1 when not given. */
  settleDays?: number;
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
 * What is left of a day once the records left out are taken off, or null for an answer that cannot be right. `old` is
 * whether the source should hold some of them by now. A source that no longer knows the filter answers with none of
 * them, or with everything it holds. lean/CountDays.lean is this rule.
 */
export function dayLess(all: number, left: number, old: boolean): number | null {
  if (left > all || (left === all && all > 0) || (old && left === 0)) return null;
  return all - left;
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

/** The days from `from` that may print by now and are not on file, oldest first. The newest may only be waiting for a later record. */
export function countDaysMissing(f: Pick<CountDays, "from" | "zone" | "settleDays">, o: { now: number; window: number; have: ReadonlySet<string> }): string[] {
  const today = dayIn(f.zone, o.now);
  const window = addDays(today, -o.window);
  const out: string[] = [];
  const open = addDays(today, 1 - (f.settleDays ?? 1));
  for (let d = f.from > window ? f.from : window; d < open; d = addDays(d, 1)) if (!o.have.has(d)) out.push(d);
  return out;
}

/** The count of each day that may print, from `from` on. `period`: one day for the Oracle, proved on its own. */
export async function readCountDays(f: CountDays, ctx: HumanCtx & { post?: Poster }, period?: string): Promise<Observation[]> {
  const started = Date.now();
  const today = dayIn(f.zone, ctx.now);
  const settle = f.settleDays ?? 1;
  const newest = addDays(today, -settle);
  const window = addDays(today, -ctx.window);
  const since = f.from > window ? f.from : window;
  if (newest < since || (period !== undefined && (period < since || period > newest))) return [];

  const atOnce = period === undefined ? f.atOnce ?? 1 : 1;
  let asked = 0;
  /** Days being read side by side now. */
  let reading = 0;
  /** Every request counts against the run's limit, one asked again too. */
  const get: Getter = (...a) => { asked++; return ctx.get(...a); };
  const post = (body: string): Getter => (url, _headers, o) => {
    if (!ctx.post) return fail("count_no_post");
    asked++;
    return ctx.post(url, body, o);
  };
  const timeoutMs = (): number => {
    const left = period === undefined ? COUNT_RUN_MS - (Date.now() - started) : COUNT_TRY_MS;
    if (left < 1000) throw Object.assign(new Error("count_out_of_time"), { name: "TimeoutError" });
    return Math.min(COUNT_TRY_MS, left);
  };
  /** The source's count from the start of `first` to the last moment of `last`. */
  const total = (first: string, last: string, of: string = f.body ?? f.ask): Promise<number> => {
    const next = addDays(last, 1);
    return f.body === undefined
      ? askTotal(get, countUrl(of, first, next), f, timeoutMs, atOnce)
      : askTotal(post(fillDays(of, first, next)), f.ask, f, timeoutMs, atOnce);
  };
  /** The questions one day costs, before its check. */
  const cost = f.less === undefined ? 1 : 2;
  const more = (): boolean => asked + cost * (reading + 1) <= f.perRun && Date.now() - started + cost * (f.gapMs * countPace.scale + 2000) < COUNT_RUN_MS;
  /** Whether the records left out may be coming in for a day right now. */
  const due = (d: string): boolean => f.lessDue !== undefined && d >= addDays(today, -f.lessDue[1]) && d <= addDays(today, -f.lessDue[0]);
  /** Everything the source holds for a day, and what is left of it. */
  const count = async (d: string): Promise<{ all: number; value: number }> => {
    if (f.less === undefined) {
      const all = await total(d, d);
      return { all, value: all };
    }
    const old = f.lessDue !== undefined && d < addDays(today, -f.lessDue[1]);
    const [all, left] = atOnce > 1 ? await Promise.all([total(d, d), total(d, d, f.less)]) : [await total(d, d), await total(d, d, f.less)];
    return { all, value: dayLess(all, left, old) ?? fail("count_less_ignored") };
  };

  const ahead = await total(addDays(today, COUNT_AHEAD.from), addDays(today, COUNT_AHEAD.from + COUNT_AHEAD.days - 1));
  if (ahead !== 0) return fail("count_dates_ignored");

  /**
   * Prove one day. `after` is the count from the day that shows it has settled on, and is asked before `whole`, so a
   * record filed in between never holds the day.
   */
  const proved = async (d: string, mine: { all: number; value: number }, after: number, end: string): Promise<number | null> => {
    if (after === 0) return null;
    if (dayPrints(mine.all, ahead, after, await total(d, end)) === null) return fail("count_last_date_ignored");
    return mine.value;
  };

  if (period !== undefined) {
    if (due(period)) return [];
    const from = addDays(period, settle);
    const last = addDays(from, COUNT_DAYS_AFTER - 1);
    let end = last < today ? last : today;
    const mine = await count(period);
    let after = await total(from, end);
    // Nothing for that long is a source that stopped for a while: any later record will do, as it does for a run.
    if (after === 0 && end < today) after = await total(from, end = today);
    const value = await proved(period, mine, after, end);
    return value === null ? [] : [{ period, value }];
  }

  // The newest day the source has gone on from, by `settle` days. The days passed on the way to it wait for the next record.
  const out = new Map<string, number>();
  let after = await total(today, today);
  let day = newest;
  for (; ; day = addDays(day, -1)) {
    // Each day passed costs one question. The one that prints costs its own count, and the check.
    if (day < since || !more()) return fail("count_behind");
    if (after === 0 && settle > 1) { after = await total(addDays(day, settle - 1), today); continue; }
    const mine = await count(day);
    const value = await proved(day, mine, after, today);
    if (value !== null) { out.set(day, value); break; }
    after += mine.all;
  }

  const queue = dayOrder(since, addDays(day, -1), ctx.have, ctx.now).filter((d) => !due(d))[Symbol.iterator]();
  let refused = false;
  const reader = async (): Promise<void> => {
    while (!refused && more()) {
      const { value: d, done } = queue.next();
      if (done) return;
      reading++;
      try {
        out.set(d, (await count(d)).value);
      } catch (e) {
        console.warn(`count_day_failed ${new URL(f.ask).host} ${d} ${e instanceof Error ? e.message : "failed"}`);
        // A day that cannot be read does not keep the others out. A source that says it is asked too fast is left alone.
        if (e instanceof Error && e.message === "count_http_429") refused = true;
      } finally {
        reading--;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.floor(atOnce / cost)) }, reader));
  return [...out].sort(([x], [y]) => (x < y ? -1 : 1)).map(([p, value]) => ({ period: p, value }));
}
