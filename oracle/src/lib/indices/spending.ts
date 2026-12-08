/**
 * Government money (Dec 7 2026), in the Power family: $DEFENSE, the dollars the Department of Defense obligates on
 * contracts each month, from USAspending.gov.
 *
 * Same shape as federal.ts: a pure parser (exported for the tests) and a reader that takes injected transports and
 * returns one number per month. Nothing here writes. The parser fails closed: an answer that does not look like the
 * one the rule describes throws, and the month stays open. The source contract is in docs/Source Contracts Fringe
 * Indexes 2026-11-12.md, the power family.
 */
import { addDays, dayOf, type Observation, type Poster } from "./fetchers";
import { firstWholeMonth } from "./fringe";
import type { HumanCtx } from "./human";

class SpendingSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new SpendingSourceError(code); };

const DAY = 864e5;
const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
const nextMonth = (m: string) => monthOf(addDays(m, 32));
const prevMonth = (m: string) => monthOf(addDays(m, -1));

/**
 * USAspending's spending over time search (api.usaspending.gov/docs/endpoints, read Dec 7 2026): POST only, no key.
 * Searches start no earlier than 2007-10-01. Grouped by month, it answers fiscal years and fiscal months (month 1 is
 * October). The whole history from October 2011 took 9.4 s on Dec 7 2026, so only a backfill asks for it.
 */
export const USASPENDING_OVER_TIME = "https://api.usaspending.gov/api/v2/search/spending_over_time/";
/** Contract award types: BPA calls (A), purchase orders (B), delivery orders (C) and definitive contracts (D). */
export const CONTRACT_TYPES = ["A", "B", "C", "D"] as const;
/** Months read again every run, so late reports are kept as revisions. */
export const DEFENSE_REREAD_MONTHS = 12;
/** No month on record passed $150 billion; a month over this, or at or under zero, is a misread. */
export const DEFENSE_MAX_MONTH = 500e9;

export function defenseBody(start: string, end: string): string {
  return JSON.stringify({
    group: "month",
    filters: {
      time_period: [{ start_date: start, end_date: end }],
      award_type_codes: CONTRACT_TYPES,
      agencies: [{ type: "awarding", tier: "toptier", name: "Department of Defense" }],
    },
  });
}

/** Fiscal year and month (1 is October of the year before) to the calendar month key, YYYY-MM-01. */
export function calendarMonth(fiscalYear: number, fiscalMonth: number): string {
  const m0 = fiscalMonth + 8; // fiscal month 1 is calendar month 9 (zero based) of the year before
  const year = fiscalYear - 1 + Math.floor(m0 / 12);
  return `${year}-${String((m0 % 12) + 1).padStart(2, "0")}-01`;
}

/**
 * The answer: { group: "month", results: [{ time_period: { fiscal_year: "2026", month: "10" }, Contract_Obligations:
 * 46070000000.12, ... }] }. Contract obligations in dollars, rounded to the cent, keyed by calendar month. Fails closed
 * on another shape, a fiscal month outside 1 to 12, an amount that is not a number or is at or under zero or over
 * DEFENSE_MAX_MONTH, or one month given twice.
 */
export function parseDefense(body: unknown): Map<string, number> {
  const b = body as { group?: unknown; results?: unknown };
  if (b?.group !== "month" || !Array.isArray(b.results)) return fail("usaspending_bad_shape");
  const out = new Map<string, number>();
  for (const r of b.results as { time_period?: { fiscal_year?: unknown; month?: unknown }; Contract_Obligations?: unknown }[]) {
    const fy = Number(r?.time_period?.fiscal_year);
    const fm = Number(r?.time_period?.month);
    if (!Number.isInteger(fy) || fy < 2008 || !Number.isInteger(fm) || fm < 1 || fm > 12) return fail("usaspending_bad_period");
    const v = r.Contract_Obligations;
    if (typeof v !== "number" || !Number.isFinite(v)) return fail("usaspending_bad_amount");
    const m = calendarMonth(fy, fm);
    if (out.has(m)) return fail("usaspending_duplicate_month");
    out.set(m, Math.round(v * 100) / 100);
  }
  return out;
}

/**
 * $DEFENSE. A month prints `lagDays` after it ends: the federal procurement record (FPDS) publishes the Department
 * of Defense's contract actions 90 days after they are reported, on purpose (USAspending, About the data, read Dec 7
 * 2026). Each run asks for the newest DEFENSE_REREAD_MONTHS months and,
 * when months are missing from the record, everything back to the first missing one. Only months inside the range
 * asked are kept (the search can answer neighbours of it). A month with no answer, or one at or under zero, fails.
 */
export async function readDefenseObligations(f: { from: string; lagDays: number }, ctx: HumanCtx & { post: Poster }): Promise<Observation[]> {
  const today = dayOf(ctx.now);
  let newest = monthOf(today);
  while (addDays(nextMonth(newest), f.lagDays) > today) newest = prevMonth(newest);
  // The first whole month on or after the window's first day: the cron's record holds periods from that day on, so a
  // month that starts before it would always look missing and send the search back fifteen years.
  const windowStart = firstWholeMonth(dayOf(ctx.now - ctx.window * DAY));
  const first = f.from > windowStart ? f.from : windowStart;
  if (first > newest) return fail("usaspending_no_month");

  let start = newest;
  for (let i = 1; i < DEFENSE_REREAD_MONTHS && start > first; i++) start = prevMonth(start);
  for (let m = first; m < start; m = nextMonth(m)) if (!ctx.have.has(m)) { start = m; break; }

  const end = addDays(nextMonth(newest), -1);
  const res = await ctx.post(USASPENDING_OVER_TIME, defenseBody(start, end), { timeoutMs: 25_000 });
  if (res.status !== 200) fail(`usaspending_http_${res.status}`);
  let body: unknown;
  try { body = JSON.parse(res.text); } catch { return fail("usaspending_bad_json"); }
  const months = parseDefense(body);
  const out: Observation[] = [];
  for (let m = start; m <= newest; m = nextMonth(m)) {
    const v = months.get(m);
    if (v === undefined) fail("usaspending_missing_month");
    if (!(v! > 0 && v! < DEFENSE_MAX_MONTH)) fail("usaspending_bad_month");
    out.push({ period: m, value: v! });
  }
  return out;
}
