/**
 * Disasters FEMA declared ($DISASTER), from OpenFEMA's FEMA Web Disaster Declarations (Jan 2 2027).
 *
 * One record per disaster. A disaster counts once, by its disaster number, in the month of its declaration date.
 * Major disasters, emergencies and fire management assistance all count. Fire suppression authorizations ended
 * before 2010 and are outside the window.
 *
 * A month prints 14 days after it ends: of 203 months from January 2010 through November 2026, 200 had their last
 * entry by then. March 2020 (COVID-19 declarations entered as late as 2022), August 2010 and August 2016 closed
 * later; a late entry is a revision beside the first number. A month with none prints 0: February 2020, November
 * 2021 and November 2025 had none.
 *
 * Counts only. The records name disasters and states, not people. Every check fails closed. Nothing here writes.
 * docs/Source Contracts FEMA Declarations 2027-01-02.md has the terms and how the source was tested.
 */
// Relative, not "@/": the public recount (tickerz-open) has no path alias and copies this file byte for byte.
import { nextMonth } from "./countIt";
import { addDays, dayOf, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";

class FemaSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new FemaSourceError(code); };

export const FEMA_DECLARATIONS = "https://www.fema.gov/api/open/v1/FemaWebDisasterDeclarations";
/** Days after a month ends before it prints. */
export const FEMA_SETTLE_DAYS = 14;
/** OpenFEMA: 200 requests in 5 minutes, at most 2 at once. One request at a time, this far apart. */
export const FEMA_GAP_MS = 1500;
const PAGE = 1000;
const TRY_MS = 20_000;
const TYPES = new Set(["Major Disaster", "Emergency", "Fire Management", "Fire Suppression"]);

export type Declaration = { number: number; day: string; type: string };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The address of one page of records declared on or after `from`. */
export function femaPageUrl(from: string, skip: number, until?: string): string {
  const filter = until
    ? `declarationDate ge '${from}T00:00:00.000z' and declarationDate lt '${until}T00:00:00.000z'`
    : `declarationDate ge '${from}T00:00:00.000z'`;
  const q = new URLSearchParams({
    $filter: filter,
    $select: "disasterNumber,declarationDate,declarationType",
    $orderby: "declarationDate asc",
    $top: String(PAGE),
    $skip: String(skip),
    $count: "true",
  });
  return `${FEMA_DECLARATIONS}?${q}`;
}

/** One page. The count is the source's own, and every row has to read. */
export function parseFemaPage(text: string, today: string): { count: number; rows: Declaration[] } {
  let body: unknown;
  try { body = JSON.parse(text); } catch { return fail("fema_bad_json"); }
  if (body === null || typeof body !== "object") return fail("fema_bad_json");
  const meta = (body as { metadata?: { count?: unknown } }).metadata;
  const list = (body as { FemaWebDisasterDeclarations?: unknown }).FemaWebDisasterDeclarations;
  const count = meta?.count;
  if (!Number.isSafeInteger(count) || (count as number) < 0) return fail("fema_no_count");
  if (!Array.isArray(list)) return fail("fema_no_rows");
  const rows: Declaration[] = [];
  for (const raw of list) {
    if (raw === null || typeof raw !== "object") return fail("fema_bad_row");
    const r = raw as { disasterNumber?: unknown; declarationDate?: unknown; declarationType?: unknown };
    const number = r.disasterNumber;
    const at = typeof r.declarationDate === "string" ? r.declarationDate.slice(0, 10) : "";
    const type = r.declarationType;
    if (!Number.isSafeInteger(number) || (number as number) <= 0) return fail("fema_bad_row");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(at) || Number.isNaN(Date.parse(`${at}T00:00:00Z`)) || addDays(at, 0) !== at) return fail("fema_bad_day");
    if (at > today) return fail("fema_future_day");
    if (typeof type !== "string" || !TYPES.has(type)) return fail("fema_bad_type");
    rows.push({ number: number as number, day: at, type });
  }
  return { count: count as number, rows };
}

/** Declarations by month, each disaster number once. A number on two days is refused. */
export function countDeclarations(rows: readonly Declaration[], from: string): Map<string, number> {
  const seen = new Map<number, string>();
  const months = new Map<string, number>();
  for (const row of rows) {
    if (row.day < from) return fail("fema_other_day");
    const was = seen.get(row.number);
    if (was === undefined) seen.set(row.number, row.day);
    else if (was !== row.day) return fail("fema_two_days");
    else return fail("fema_repeat");
    const month = `${row.day.slice(0, 7)}-01`;
    months.set(month, (months.get(month) ?? 0) + 1);
  }
  return months;
}

/** Months that print, oldest first: those that ended FEMA_SETTLE_DAYS or more ago. A month with none is 0. */
export function femaMonths(counts: ReadonlyMap<string, number>, from: string, today: string): Observation[] {
  const out: Observation[] = [];
  for (let m = `${from.slice(0, 7)}-01`; addDays(nextMonth(m), FEMA_SETTLE_DAYS - 1) <= today; m = nextMonth(m)) {
    if (m < `${from.slice(0, 7)}-01`) continue;
    out.push({ period: m, value: counts.get(m) ?? 0 });
  }
  return out;
}

async function readPages(ctx: HumanCtx, from: string, until: string | undefined, today: string): Promise<Declaration[]> {
  const rows: Declaration[] = [];
  let skip = 0;
  let stated = -1;
  for (let n = 0; n < 20; n++) {
    if (n) await sleep(FEMA_GAP_MS);
    const res = await ctx.get(femaPageUrl(from, skip, until), {}, { timeoutMs: TRY_MS });
    if (res.status !== 200) return fail(`fema_http_${res.status}`);
    const page = parseFemaPage(res.text, today);
    if (stated < 0) stated = page.count;
    else if (page.count !== stated) return fail("fema_count_changed");
    rows.push(...page.rows);
    if (page.rows.length < PAGE) break;
    skip += PAGE;
  }
  if (stated < 0 || rows.length !== stated) return fail("fema_short");
  return rows;
}

/** Every month that may print, from `from` on. `named`: one month, for the Oracle. */
export async function readFemaDeclarations(f: { from: string }, ctx: HumanCtx, named?: string): Promise<Observation[]> {
  const today = dayOf(ctx.now);
  const window = addDays(today, -ctx.window);
  const from = named ?? (f.from > window ? f.from : window);
  if (from < f.from) return [];
  if (named !== undefined && (named < f.from || addDays(nextMonth(named), FEMA_SETTLE_DAYS - 1) > today)) return [];
  const start = named ?? `${from.slice(0, 7)}-01`;
  const until = named ? nextMonth(named) : undefined;
  const rows = await readPages(ctx, start, until, today);
  const counts = countDeclarations(rows, start);
  const months = femaMonths(counts, named ?? from, today);
  return named === undefined ? months.filter((o) => o.period >= `${from.slice(0, 7)}-01`) : months.filter((o) => o.period === named);
}
