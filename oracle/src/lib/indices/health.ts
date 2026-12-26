/**
 * The health family (Dec 7 2026): new medical devices the US Food and Drug Administration lets onto the market.
 * $CLEARED counts the FDA's 510(k) clearances and De Novo grants by decision date, from openFDA.
 *
 * Same shape as federal.ts: a pure parser (exported for the tests) and a reader that takes injected getters and
 * returns one number per month. Nothing here writes. The parser fails closed: an answer that does not look like the
 * one the rule describes throws, and the month stays open. The source contract is in docs/Source Contracts Fringe
 * Indexes 2026-11-12.md, the health family.
 */
import { addDays, dayOf, type Observation } from "./fetchers";
import { firstWholeMonth } from "./fringe";
import type { HumanCtx } from "./human";
import { asText } from "../asText";

class HealthSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new HealthSourceError(code); };

const DAY = 864e5;
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
const nextMonth = (m: string) => monthOf(addDays(m, 32));

/**
 * openFDA's device 510(k) endpoint (open.fda.gov/apis/device/510k, read Dec 7 2026). Every record dated from 2012
 * carries one of six decision codes: substantially equivalent (SESE and its variants SESK, SESU, SEKD, SESD) or a De
 * Novo request granted (DENG). The query names the six, so a code openFDA adds later is not counted. No key: openFDA allows 240 requests a minute and 1,000 a day to an address without one; a run makes at most
 * six. The count query returns one bucket per decision day, so one request reads a year.
 */
/** Own traffic names itself (AGENTS.md: User-Agent tickerz-agent/<lane>). */
export const FDA_UA = "tickerz-agent/indices (https://tickerz.com; desk@tickerz.com)";
export const OPENFDA_510K = "https://api.fda.gov/device/510k.json";
export const FDA_DECISION_CODES = ["SESE", "SESK", "SESU", "SEKD", "SESD", "DENG"] as const;
export const fdaYearUrl = (year: number) =>
  `${OPENFDA_510K}?search=decision_date:[${year}0101+TO+${year}1231]+AND+decision_code:(${FDA_DECISION_CODES.join("+")})&count=decision_date&limit=1000`;
/**
 * openFDA reloads the 510(k) data about weekly and stamps meta.last_updated. A month prints once that stamp is this many
 * days past the month's end, so decisions made in its last days have had time to load.
 */
export const FDA_SETTLE_DAYS = 21;
/** A stamp older than this means openFDA has stopped reloading, and nothing new prints. */
export const FDA_STALE_DAYS = 45;
/** Past years read in one run besides this year and last, newest first. */
export const FDA_YEARS_PER_RUN = 4;
/** The FDA decides 200 to 350 a month. A month over this is a misread. */
export const FDA_MAX_MONTH = 3_000;

/**
 * One year's count answer: { meta: { last_updated: "2026-11-23" }, results: [{ time: "20261102", count: 6 }, ...] }.
 * Fails closed on another shape, a day that is not a day or falls outside the year, a count that is not a positive
 * whole number, or one day given twice.
 */
export function parseFdaYear(body: unknown, year: number): { days: Map<string, number>; updated: string } {
  const b = body as { meta?: { last_updated?: unknown }; results?: unknown };
  const updated = asText(b?.meta?.last_updated);
  if (!isDay(updated)) return fail("fda_bad_meta");
  if (!Array.isArray(b.results)) return fail("fda_bad_shape");
  const days = new Map<string, number>();
  for (const r of b.results as { time?: unknown; count?: unknown }[]) {
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(asText(r?.time));
    if (!m) return fail("fda_bad_day");
    const day = `${m[1]}-${m[2]}-${m[3]}`;
    if (!isDay(day) || Number(m[1]) !== year) return fail("fda_bad_day");
    const n = r.count;
    if (typeof n !== "number" || !Number.isInteger(n) || n <= 0) return fail("fda_bad_count");
    if (days.has(day)) return fail("fda_duplicate_day");
    days.set(day, n);
  }
  return { days, updated };
}

/** Decisions per calendar month, for each month asked; a month with none is a true zero. */
export function fdaMonths(days: ReadonlyMap<string, number>, months: readonly string[]): Observation[] {
  const per = new Map<string, number>();
  for (const [d, n] of days) per.set(monthOf(d), (per.get(monthOf(d)) ?? 0) + n);
  return months.map((m) => {
    const n = per.get(m) ?? 0;
    if (n > FDA_MAX_MONTH) fail("fda_bad_month");
    return { period: m, value: n };
  });
}

/** The newest month that has settled: its end plus FDA_SETTLE_DAYS is on or before openFDA's stamp. */
export function newestSettled(updated: string): string {
  let m = monthOf(updated);
  // The month's last day plus FDA_SETTLE_DAYS: October settles on a stamp of Nov 21 or later.
  while (addDays(nextMonth(m), FDA_SETTLE_DAYS - 1) > updated) m = monthOf(addDays(m, -1));
  return m;
}

/**
 * $CLEARED. This year and last every run (the newest months again, so a late decision is kept as a revision); past
 * years only for months not on file, FDA_YEARS_PER_RUN a run, newest first, one after another. A month prints once
 * openFDA's stamp is FDA_SETTLE_DAYS past its end. A past year with no decision at all fails: the FDA clears thousands
 * of devices a year, so an empty year is a broken answer.
 */
export async function readFdaClearances(f: { from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const today = dayOf(ctx.now);
  const thisYear = Number(today.slice(0, 4));
  // The first whole month on or after the window's first day: the record holds periods from that day on, so a month
  // that starts before it would always look missing and cost a past year's read every run.
  const windowStart = firstWholeMonth(dayOf(ctx.now - ctx.window * DAY));
  const first = f.from > windowStart ? f.from : windowStart;

  const years = new Set<number>([thisYear, thisYear - 1]);
  const past = new Set<number>();
  for (let m = first; m < monthOf(today); m = nextMonth(m)) {
    const y = Number(m.slice(0, 4));
    if (!ctx.have.has(m) && !years.has(y)) past.add(y);
  }
  for (const y of [...past].sort((a, b) => b - a).slice(0, FDA_YEARS_PER_RUN)) years.add(y);

  const days = new Map<string, number>();
  const read = new Set<number>();
  let updated = "";
  let emptyThisYear = false;
  for (const y of [...years].sort((a, b) => b - a)) {
    const res = await ctx.get(fdaYearUrl(y), { accept: "application/json", "user-agent": FDA_UA }, { timeoutMs: 20_000 });
    // openFDA answers 404 NOT_FOUND to a query with no match: a new year's first days. Whether that is allowed is
    // decided once a stamp is known, below: past the year's first settled month it is a broken answer.
    if (res.status === 404 && y === thisYear) { emptyThisYear = true; continue; }
    if (res.status !== 200) fail(`fda_http_${res.status}`);
    let body: unknown;
    try { body = JSON.parse(res.text); } catch { return fail("fda_bad_json"); }
    const got = parseFdaYear(body, y);
    // This year can be empty in its first weeks; once one of its months has settled, an empty answer would print that
    // month and every month before it as zero, so it fails (Codex on #1526, the same pattern in the CPSC reader).
    if (!got.days.size && (y < thisYear || newestSettled(got.updated) >= `${y}-01-01`)) fail("fda_empty_year");
    for (const [d, n] of got.days) days.set(d, n);
    if (got.updated > updated) updated = got.updated;
    read.add(y);
  }
  if (!updated) return fail("fda_no_meta");
  // A 404 for this year once January has settled would leave its months out while the run looks whole (Codex, #1528).
  if (emptyThisYear && newestSettled(updated) >= `${thisYear}-01-01`) fail("fda_empty_year");
  if (updated < addDays(today, -FDA_STALE_DAYS)) fail("fda_behind");
  const newest = newestSettled(updated);
  const months: string[] = [];
  for (let m = first; m <= newest; m = nextMonth(m)) if (read.has(Number(m.slice(0, 4)))) months.push(m);
  const out = fdaMonths(days, months);
  if (!out.length) fail("fda_no_month");
  return out;
}
