/**
 * One reader for any API that answers "how many, between these two dates" (Dec 25 2026). An index says the question in
 * its registry entry, so a new source needs no code: the address with blanks for the month, where the total sits in the
 * answer, and how fast the publisher lets us ask.
 *
 * A count API fails in quiet ways, and each one is refused here rather than printed:
 *   - it answers with an error page, a string or an estimate where the total should be: no whole number, no month;
 *   - it stops a list at a cap and calls that the total: a total at or over `most` is refused;
 *   - it drops a filter it no longer knows and counts everything: `all` asks the same question without the filter, for
 *     every month read, and a count that is not under it is refused;
 *   - it drops the dates, or the first one: a question about days still to come must answer 0, or the run is refused;
 *   - it drops the last date, or its own feed stops inside the month: the month and the one after it together must hold
 *     more than the month alone, asked for the first month a run reads;
 *   - it answers 0 because it is broken: a 0 prints only when the same source holds other records in that month.
 *
 * When a month may print is stated in lean/CountMonths.lean and tied to this file by countMonths.test.ts. Nothing
 * here writes. A month is keyed by its first day, YYYY-MM-01.
 */
import { nextMonth } from "./countIt";
import { addDays, dayOf, type Getter, type Observation } from "./fetchers";
import { firstWholeMonth, newestClosedMonth } from "./fringe";
import type { HumanCtx } from "./human";
import { must } from "../must";

export type CountMonths = {
  /** The first month counted. */
  from: string;
  /** Days after a month ends before it is asked for. */
  lagDays: number;
  /**
   * The question. {first} and {last} are the range's first and last day and {next} the day after it, as 2026-11-01.
   * {first8} is 20261101 and {first/} is 2026/11/01; the same for the others.
   */
  ask: string;
  /** The same question without the index's own filter. Left out only when the index counts everything the source holds. */
  all?: string;
  /** Where the total is: a path into JSON ("meta.total"), or the name of an XML tag ("<opensearch:totalResults>"). */
  total: string;
  /** Words found only in the source's error answers, which can carry a total of their own. */
  refuse?: string;
  /** A total no month can reach, and never above the API's own cap: at or over it the answer is refused. */
  most: number;
  /** Milliseconds between two requests to this host, from the publisher's own limit. */
  gapMs: number;
};

class CountSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new CountSourceError(code); };

/** A run ends by this, whatever is still open: the cron gives a source 28 seconds in all, and past them loses every month it read. */
export const COUNT_RUN_MS = 26_000;
/** The longest one request may take. The NVD answers in a fifth of a second, and over 8 s for an old month nobody has asked for lately (Dec 25 2026). */
export const COUNT_TRY_MS = 10_000;

/** A question's blanks filled for the days from `first` up to, not including, `next`. */
export function fillDays(template: string, first: string, next: string): string {
  const day: Record<string, string> = { first, last: addDays(next, -1), next };
  return template.replace(/\{(first|last|next)(8|\/)?\}/g, (_, k: string, as?: string) => (as === "8" ? must(day[k]).replaceAll("-", "") : as === "/" ? must(day[k]).replaceAll("-", "/") : must(day[k])));
}

/** The address for the days from `first` up to, not including, `next`. */
export function countUrl(template: string, first: string, next: string): string {
  const url = fillDays(template, first, next);
  if (/[{}]/.test(url)) fail("count_unknown_blank");
  return url;
}

/** The whole number at `total` in one answer. Anything else, a cap reached, or an error answer throws. */
export function parseTotal(text: string, f: Pick<CountMonths, "total" | "refuse" | "most">): number {
  if (f.refuse && text.includes(f.refuse)) return fail("count_refused");
  let found: unknown;
  const tag = /^<([\w:.-]+)>$/.exec(f.total)?.[1];
  if (tag) {
    const hits = [...text.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`, "g"))];
    if (hits.length !== 1) return fail("count_no_total");
    found = must(must(hits[0])[1]).trim();
  } else {
    try { found = JSON.parse(text); } catch { return fail("count_bad_json"); }
    for (const key of f.total.split(".")) {
      if (found === null || typeof found !== "object" || !Object.hasOwn(found, key)) return fail("count_no_total");
      found = (found as Record<string, unknown>)[key];
    }
  }
  // PubMed writes its total as a string of digits. No other string is a count, and neither is an empty one.
  const n = typeof found === "number" ? found : typeof found === "string" && /^\d+$/.test(found) ? Number(found) : NaN;
  if (!Number.isSafeInteger(n) || n < 0) return fail("count_bad_total");
  if (n >= f.most) return fail("count_at_cap");
  return n;
}

/**
 * What a month prints, or null while it stays open. `mine` is the index's count, `everything` the count without its
 * filter for the same month (null when the index has no filter), `ahead` the source's count for days still to come, and
 * `reached` whether it holds more once the next month is added. `waits` is true for the month a run asks that of: the
 * first it reads, which is the newest until that is on file. lean/CountMonths.lean is this rule.
 */
export function countPrints(mine: number, everything: number | null, ahead: number, waits: boolean, reached: boolean): number | null {
  if (ahead !== 0) return null;
  if (waits && !reached) return null;
  if (everything !== null && everything <= mine) return null;
  if (mine === 0 && everything === null) return null;
  return mine;
}

// ---------------------------------------------------------------------------------------------------------------
// One request at a time to each host unless its index says more, `gapMs` apart, across every index in the process
// ---------------------------------------------------------------------------------------------------------------

/** The tests set `scale` to 0 so nothing waits. */
export const countPace = { scale: 1 };
/** `open`: requests sent and not answered. `next`: lets the one behind go, held while as many are open as may be. */
type Line = { tail: Promise<void>; sentAt: number; open: number; next?: (() => void) | undefined };
const lines = new Map<string, Line>();
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Runs `send` once fewer than `atOnce` requests before it to the same host are unanswered and the gap since the last one
 * was sent has passed.
 */
async function inTurn<T>(host: string, gapMs: number, send: () => Promise<T>, atOnce = 1): Promise<T> {
  const line: Line = lines.get(host) ?? { tail: Promise.resolve(), sentAt: Number.NEGATIVE_INFINITY, open: 0 };
  lines.set(host, line);
  const before = line.tail;
  let done!: () => void;
  line.tail = new Promise<void>((r) => { done = r; });
  await before;
  try {
    const gap = gapMs * countPace.scale;
    // A clock set back would put the last request in the future: never wait from later than now.
    line.sentAt = Math.min(line.sentAt, Date.now());
    for (let wait = line.sentAt + gap - Date.now(); wait > 0; wait = line.sentAt + gap - Date.now()) await sleep(wait);
    const was = line.sentAt;
    const sent = line.sentAt = Date.now();
    line.open++;
    if (line.open < atOnce) done();
    else line.next = done;
    try {
      return await send();
    } catch (e) {
      // A request that could not leave cost the publisher nothing, so the next need not wait for it. One that was sent
      // and never answered did.
      if ((e as { name?: unknown } | null)?.name !== "TimeoutError" && line.sentAt === sent) line.sentAt = was;
      throw e;
    }
  } finally {
    line.open--;
    line.next?.();
    line.next = undefined;
  }
}

const BUSY = new Set([429, 500, 502, 503, 504]);

/** One total. A busy answer, or none in time, is asked once more in its turn. */
export async function askTotal(get: Getter, url: string, f: Pick<CountMonths, "total" | "refuse" | "most" | "gapMs">, timeoutMs: () => number, atOnce = 1): Promise<number> {
  for (let attempt = 0; ; attempt++) {
    let res: { status: number; text: string };
    try {
      res = await inTurn(new URL(url).host, f.gapMs, () => get(url, {}, { timeoutMs: timeoutMs() }), atOnce);
    } catch (e) {
      if ((e as { name?: unknown } | null)?.name !== "TimeoutError" || attempt > 0) throw e;
      // Out of time is out of time: no gap is waited for a request that cannot be sent.
      timeoutMs();
      continue;
    }
    if (res.status === 200) return parseTotal(res.text, f);
    if (!BUSY.has(res.status) || attempt > 0) return fail(`count_http_${res.status}`);
  }
}

// Two indexes of one source ask the same unfiltered questions in a run ("everything in November"): asked once. Kept for
// one run, never for the Oracle's own read, whose snapshot must hold every answer it used.
let sharedRun = -1;
const shared = new Map<string, Promise<number>>();

/** Days asked about that have not come yet: from the day after tomorrow, so no time zone is there already, for four weeks. */
export const COUNT_AHEAD = { from: 2, days: 28 };

/**
 * The months a run asks for, in order. History comes in newest first. A month that can never be read must not hold up
 * the months before it, so one run in four starts one to three months further back, and the months it passed are asked
 * for once the rest is in. Then the newest two on file, since records can be added or withdrawn late, and any month
 * still missing: the next run starts at the next of these, so a slow source gets to each. One run in eight starts with
 * them, or an oldest month that can never be read would keep them out for good. A turn moves by one, hourly or daily.
 */
export function countOrder(months: readonly string[], have: ReadonlySet<string>, now: number): string[] {
  const newest = months.at(-1)!;
  const turn = <T>(list: T[], by: number): T[] => (list.length ? [...list.slice(by % list.length), ...list.slice(0, by % list.length)] : list);
  const oldest = months.find((m) => have.has(m)) ?? newest;
  const missing = months.filter((m) => m !== newest && !have.has(m)).reverse();
  const run = Math.floor(now / 36e5) + Math.floor(now / 864e5);
  const back = turn(missing.filter((m) => m < oldest), run % 4 === 3 ? 1 + (Math.floor(run / 4) % 3) : 0);
  const again = [...months.slice(-2).filter((m) => have.has(m)).reverse(), ...missing.filter((m) => m > oldest)];
  const rest = turn(again, back.length ? Math.floor(run / 8) : run);
  return [...(have.has(newest) ? [] : [newest]), ...(run % 8 === 5 ? [...rest, ...back] : [...back, ...rest])];
}

/**
 * The count of each month that has ended at least `lagDays` ago, from `from` on. Every month read is checked against its
 * count without the filter, and the first of a run also proves that the source keeps to the dates (countPrints). A run
 * that has to read the newest month fails if that fails. `period`: one month for the Oracle, asked from nothing kept.
 */
export async function readCountMonths(f: CountMonths, ctx: HumanCtx, period?: string): Promise<Observation[]> {
  const started = Date.now();
  const today = dayOf(ctx.now);
  const newest = newestClosedMonth(ctx.now, f.lagDays);
  const window = firstWholeMonth(dayOf(ctx.now - ctx.window * 864e5));
  const since = f.from > window ? f.from : window;
  const months: string[] = [];
  for (let m = since; m <= newest; m = nextMonth(m)) months.push(m);
  if (!months.length || (period !== undefined && !months.includes(period))) return [];

  if (sharedRun !== ctx.now) { shared.clear(); sharedRun = ctx.now; }
  /** A request may take COUNT_TRY_MS, or what is left of the run. */
  const timeoutMs = (): number => {
    const left = period === undefined ? COUNT_RUN_MS - (Date.now() - started) : COUNT_TRY_MS;
    if (left < 1000) throw Object.assign(new Error("count_out_of_time"), { name: "TimeoutError" });
    return Math.min(COUNT_TRY_MS, left);
  };
  const total = (template: string, first: string, next: string): Promise<number> => {
    const url = countUrl(template, first, next);
    if (period !== undefined || template !== f.all) return askTotal(ctx.get, url, f, timeoutMs);
    const kept = shared.get(url);
    if (kept) return kept;
    const p = askTotal(ctx.get, url, f, timeoutMs);
    shared.set(url, p);
    // A failed answer is not kept: the next index asks again.
    p.catch(() => shared.delete(url));
    return p;
  };
  const whole = f.all ?? f.ask;
  /** Whether a month of this run has shown that the source keeps to both dates. */
  let dated = false;

  /** One month, or null when it stays open. */
  const month = async (m: string): Promise<number | null> => {
    const mine = await total(f.ask, m, nextMonth(m));
    const everything = f.all ? await total(f.all, m, nextMonth(m)) : null;
    if (everything !== null && everything > 0 && mine >= everything) return fail("count_filter_ignored");
    if (dated) return countPrints(mine, everything, 0, false, true);
    const ahead = await total(whole, addDays(today, COUNT_AHEAD.from), addDays(today, COUNT_AHEAD.from + COUNT_AHEAD.days));
    if (ahead !== 0) return fail("count_dates_ignored");
    // Two months, or up to today: a source that lost the last date answers this and the month alone with one number.
    const after = nextMonth(nextMonth(m));
    const tomorrow = addDays(today, 1);
    const reached = (await total(whole, m, after < tomorrow ? after : tomorrow)) > (everything ?? mine);
    dated = reached;
    return countPrints(mine, everything, ahead, true, reached);
  };

  if (period !== undefined) {
    const value = await month(period);
    return value === null ? [] : [{ period, value }];
  }
  const out = new Map<string, number>();
  let failed: unknown;
  for (const [i, m] of countOrder(months, ctx.have, ctx.now).entries()) {
    // A month is started when its requests, each a gap after the last, still leave the last one two seconds.
    const requests = (f.all ? 2 : 1) + (dated ? 0 : 2);
    if (i && Date.now() - started + requests * f.gapMs * countPace.scale + 2000 > COUNT_RUN_MS) break;
    try {
      const n = await month(m);
      if (n !== null) out.set(m, n);
      else failed ??= new CountSourceError("count_behind");
    } catch (e) {
      failed ??= e;
      console.warn(`count_month_failed ${new URL(f.ask).host} ${m} ${e instanceof Error ? e.message : "failed"}`);
      // A source that refuses, or ignored what it was asked, is not asked for more in this run.
      if ((e as { name?: unknown } | null)?.name !== "TimeoutError") break;
    }
    // Nothing older goes in before the newest month has.
    if (failed && !ctx.have.has(newest) && !out.has(newest)) break;
  }
  if (!out.size && failed) throw failed;
  return [...out].sort(([x], [y]) => (x < y ? -1 : 1)).map(([p, value]) => ({ period: p, value }));
}
