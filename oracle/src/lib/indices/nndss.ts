/**
 * The CDC's weekly tables of notifiable diseases (NNDSS), dataset x9gk-5huc on data.cdc.gov. Every state reports its cases
 * to the CDC, and the CDC posts one table a week, usually on the Wednesday after the Saturday it ends on. A case reported
 * late is in a later table's running total for the year, and in no table's count for the week.
 *
 * So a week here is what the year's running total grew by between two tables: every case the CDC added that week, late
 * ones too. It can fall below zero, when the CDC takes back more cases than it adds. A case that reaches the CDC after a
 * year's last table is in no week. The source contract is docs/Source Contracts Measles 2026-12-30.md.
 *
 * Pure parser and a reader that takes an injected getter, as in startups.ts. An answer that does not look like the table
 * the rule describes fails whole. A total marked not reported leaves its own week open, and the next one of the same year.
 */
import { addDays, dayOf, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";

class NndssSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new NndssSourceError(code); };

export const NNDSS_API = "https://data.cdc.gov/resource/x9gk-5huc.json";
/** A country's year of one disease is far below this; a larger total is a broken file. */
const MAX_YEAR = 10_000_000;

/**
 * The Saturday a CDC week ends on. Weeks run Sunday to Saturday, and week 1 is the first with at least four days in the
 * new year, so it ends on the first Saturday from January 4.
 */
export function cdcWeekEnd(year: number, week: number): string {
  const jan4 = `${year}-01-04`;
  return addDays(jan4, 6 - new Date(`${jan4}T00:00:00Z`).getUTCDay() + (week - 1) * 7);
}

/** A running total as the table gives it: a whole number, "-" for none, or "N" or "U" for not reported, which is null and never a zero. */
function runningTotal(row: Record<string, unknown>): number | null {
  if (row.m3 === undefined || row.m3 === null) return row.m3_flag === "-" ? 0 : row.m3_flag === "N" || row.m3_flag === "U" ? null : fail("nndss_blank_total");
  const n = typeof row.m3 === "string" && /^\d+(\.0+)?$/.test(row.m3) ? Number(row.m3) : NaN;
  return n <= MAX_YEAR ? n : fail("nndss_bad_number");
}

/**
 * National rows to one number a week: the growth of the year's running total, all `labels` added up. A week is left out
 * unless each label has its number in that week's table and in the one before.
 */
export function parseNndssWeeks(rows: readonly Record<string, unknown>[], labels: readonly string[]): Observation[] {
  const tables = new Map<string, Map<string, number | null>>();
  for (const r of rows) {
    const year = Number(r.year), week = Number(r.week), label = r.label;
    if (typeof r.states !== "string" || r.states.toUpperCase() !== "TOTAL" || typeof label !== "string" || !labels.includes(label)) return fail("nndss_other_row");
    if (!Number.isInteger(year) || year < 2022 || year > 2100 || !Number.isInteger(week) || week < 1 || week > 53) return fail("nndss_bad_week");
    const end = cdcWeekEnd(year, week);
    // A year with 52 weeks has no 53rd: its Saturday belongs to the next year's week 1.
    if (week === 53 && end === cdcWeekEnd(year + 1, 1)) return fail("nndss_bad_week");
    const table = tables.get(`${year}-${week}`) ?? new Map<string, number | null>();
    if (table.has(label)) return fail("nndss_duplicate_row");
    tables.set(`${year}-${week}`, table.set(label, runningTotal(r)));
  }
  const total = (year: number, week: number): number | null => {
    const table = tables.get(`${year}-${week}`);
    if (table?.size !== labels.length) return null;
    let sum = 0;
    for (const n of table.values()) { if (n === null) return null; sum += n; }
    return sum;
  };
  const out: Observation[] = [];
  for (const key of tables.keys()) {
    const [year, week] = key.split("-").map(Number) as [number, number];
    const now = total(year, week), before = week === 1 ? 0 : total(year, week - 1);
    if (now !== null && before !== null) out.push({ period: cdcWeekEnd(year, week), value: now - before });
  }
  return out.sort((a, b) => (a.period < b.period ? -1 : 1));
}

export async function readNndssWeekly(f: { labels: readonly string[]; from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const today = dayOf(ctx.now), windowStart = dayOf(ctx.now - ctx.window * 864e5);
  const since = f.from > windowStart ? f.from : windowStart;
  // A year's last week can end on one of the first days of January, so the ask starts a year early.
  const query = new URLSearchParams({
    $select: "states,year,week,label,m3,m3_flag",
    $where: `upper(states)='TOTAL' AND year>='${Math.max(2022, Number(since.slice(0, 4)) - 1)}' AND label in(${f.labels.map((l) => `'${l}'`).join(",")})`,
    $order: "sort_order",
    $limit: "5000",
  });
  const res = await ctx.get(`${NNDSS_API}?${query}`, { accept: "application/json" }, { timeoutMs: 20_000 });
  if (res.status !== 200) return fail(`nndss_http_${res.status}`);
  let rows: unknown;
  try { rows = JSON.parse(res.text); } catch { return fail("nndss_not_json"); }
  if (!Array.isArray(rows) || rows.length >= 5000) return fail("nndss_bad_answer");
  const weeks = parseNndssWeeks(rows as Record<string, unknown>[], f.labels).filter((o) => o.period >= since && o.period < today);
  return weeks.length ? weeks : fail("nndss_no_week");
}
