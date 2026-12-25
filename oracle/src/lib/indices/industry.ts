/**
 * The industry family (Dec 7 2026): what gets made and has to be fixed. $LEMON reads NHTSA's recall campaigns through
 * the shared Socrata reader (fringe.ts, socrata_months). $RECALLED, consumer product recalls the US Consumer Product
 * Safety Commission announces, is read here.
 *
 * Same shape as federal.ts: a pure parser (exported for the tests) and a reader that takes injected getters and
 * returns one number per month. Nothing here writes. The parser fails closed: an answer that does not look like the
 * one the rule describes throws, and the month stays open. The source contract is in docs/Source Contracts Fringe
 * Indexes 2026-11-12.md, the industry family.
 */
import { addDays, dayOf, type Observation } from "./fetchers";
import { firstWholeMonth } from "./fringe";
import type { HumanCtx } from "./human";
import { asText } from "../asText";

class IndustrySourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new IndustrySourceError(code); };

const DAY = 864e5;
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
const nextMonth = (m: string) => monthOf(addDays(m, 32));

// ---------------------------------------------------------------------------------------------------------------
// $RECALLED: consumer product recalls per month, from the CPSC's recalls API
// ---------------------------------------------------------------------------------------------------------------

/**
 * The CPSC's recall retrieval web service (cpsc.gov, CPSC Recalls Application Program Interface, read Dec 7 2026). No
 * key. One calendar year of recalls is about 1.3 MB of JSON and answered in under a second on Dec 7 2026.
 */
export const CPSC_API = "https://www.saferproducts.gov/RestWebServices/Recall";
export const cpscUrl = (start: string, end: string) => `${CPSC_API}?format=json&RecallDateStart=${start}&RecallDateEnd=${end}`;
/** Own traffic names itself (AGENTS.md: User-Agent tickerz-agent/<lane>). */
export const CPSC_UA = "tickerz-agent/indices (https://tickerz.com; desk@tickerz.com)";
/** Past years read in one run besides this year and last, newest first. */
export const CPSC_YEARS_PER_RUN = 4;
/** The CPSC announces 20 to 60 recalls a month. A month over this is a misread. */
export const CPSC_MAX_MONTH = 1_000;

export type CpscRecall = { number: string; day: string };

/**
 * The service's answer: an array of recalls, each with RecallNumber and RecallDate ("2026-11-25T00:00:00"). Fails
 * closed on an answer that is not an array, a recall with no number, a date that is not a day, a recall dated outside
 * the range asked for, or one number given two dates.
 */
export function parseCpsc(body: unknown, start: string, end: string): CpscRecall[] {
  if (!Array.isArray(body)) return fail("cpsc_not_array");
  const seen = new Map<string, string>();
  for (const r of body as Record<string, unknown>[]) {
    const number = asText(r?.RecallNumber).trim();
    if (!number) return fail("cpsc_no_number");
    const day = asText(r?.RecallDate).slice(0, 10);
    if (!isDay(day)) return fail("cpsc_bad_date");
    if (day < start || day > end) return fail("cpsc_out_of_range");
    const had = seen.get(number);
    if (had !== undefined && had !== day) return fail("cpsc_number_conflict");
    seen.set(number, day);
  }
  return [...seen].map(([number, day]) => ({ number, day }));
}

/** Distinct recall numbers per calendar month of the recall date, for each month asked; a month with none is a true zero. */
export function cpscMonths(recalls: readonly CpscRecall[], months: readonly string[]): Observation[] {
  const per = new Map<string, number>();
  for (const r of recalls) per.set(monthOf(r.day), (per.get(monthOf(r.day)) ?? 0) + 1);
  return months.map((m) => {
    const n = per.get(m) ?? 0;
    if (n > CPSC_MAX_MONTH) fail("cpsc_bad_month");
    return { period: m, value: n };
  });
}

/**
 * $RECALLED. A month prints `lagDays` after it ends. This year and last are read every run (the newest months again, so
 * a recall the CPSC posts late is kept as a revision); past years only for months not on file, CPSC_YEARS_PER_RUN a
 * run, newest first, one after another. A year that answers nothing at all fails: the CPSC has announced recalls every
 * year since 1973, so an empty year is a broken answer, not a quiet one.
 */
export async function readCpscMonths(f: { from: string; lagDays: number }, ctx: HumanCtx): Promise<Observation[]> {
  const today = dayOf(ctx.now);
  // The newest month whose end plus lagDays has passed.
  let newest = monthOf(today);
  while (addDays(nextMonth(newest), f.lagDays) > today) newest = monthOf(addDays(newest, -1));
  // The first whole month on or after the window's first day: the record holds periods from that day on, so a month
  // that starts before it would always look missing and cost a past year's read every run.
  const windowStart = firstWholeMonth(dayOf(ctx.now - ctx.window * DAY));
  const first = f.from > windowStart ? f.from : windowStart;
  const months: string[] = [];
  for (let m = first; m <= newest; m = nextMonth(m)) months.push(m);
  if (!months.length) return fail("cpsc_no_month");

  const thisYear = Number(today.slice(0, 4));
  const years = new Set<number>([thisYear, thisYear - 1]);
  const past = new Set<number>();
  for (const m of months) if (!ctx.have.has(m) && !years.has(Number(m.slice(0, 4)))) past.add(Number(m.slice(0, 4)));
  for (const y of [...past].sort((a, b) => b - a).slice(0, CPSC_YEARS_PER_RUN)) years.add(y);

  const recalls: CpscRecall[] = [];
  const read = new Set<number>();
  for (const y of [...years].sort((a, b) => b - a)) {
    if (`${y}-01-01` > today) continue;
    const start = `${y}-01-01`;
    const end = `${y}-12-31`;
    const res = await ctx.get(cpscUrl(start, end), { accept: "application/json", "user-agent": CPSC_UA }, { timeoutMs: 20_000 });
    if (res.status !== 200) fail(`cpsc_http_${res.status}`);
    let body: unknown;
    try { body = JSON.parse(res.text); } catch { return fail("cpsc_bad_json"); }
    const got = parseCpsc(body, start, end);
    // This year can be empty for its first days, before any of its months is due; any year before it cannot. An empty
    // answer once a month of this year is due would print that month, and every month before it, as zero.
    if (!got.length && (y < thisYear || months.some((m) => Number(m.slice(0, 4)) === y))) fail("cpsc_empty_year");
    recalls.push(...got);
    read.add(y);
  }
  const out = cpscMonths(recalls, months.filter((m) => read.has(Number(m.slice(0, 4)))));
  if (!out.length) fail("cpsc_no_month");
  return out;
}
