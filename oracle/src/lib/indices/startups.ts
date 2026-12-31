/**
 * The startups family (Dec 7 2026): where new money and new companies are starting, from two federal records.
 * $FORMD: new Form D notices filed with the SEC, the notice a company or fund files within 15 days of first selling
 * securities in a private offering, once for each issuer a notice names. $NEWBIZ: applications for a new business (an Employer Identification Number) the
 * Census Bureau counts from IRS filings each week.
 *
 * Same shape as federal.ts: pure parsers (exported for the tests) and readers that take injected getters and return
 * one number per week. Nothing here writes. Every parser fails closed: a file that does not look like the one the rule
 * describes throws, and the week stays open. The source contracts are in docs/Source Contracts Fringe Indexes
 * 2026-11-12.md, the startups family.
 */
import { gunzipSync } from "node:zlib";
import { addDays, dayOf, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";
import { pace } from "./edgar";
import { must } from "../must";

class StartupsSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new StartupsSourceError(code); };

const DAY = 864e5;
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
/** The Saturday a day's Sunday to Saturday week ends on. */
export const saturdayOf = (day: string) => addDays(day, 6 - weekday(day));

// ---------------------------------------------------------------------------------------------------------------
// $FORMD: new Form D notices per week, Sunday to Saturday, from EDGAR's quarterly form index
// ---------------------------------------------------------------------------------------------------------------

/**
 * EDGAR's full index by form type for one calendar quarter, gzipped (about 3.4 MB for 2026 Q4). The current quarter's
 * file is rebuilt every night through the previous business day (sec.gov/search-filings/edgar-search-assistance/
 * accessing-edgar-data, read Dec 7 2026). One request reads a whole quarter, so the backfill is a few dozen requests,
 * far under the SEC's 10 requests a second.
 */
export const formIndexUrl = (year: number, quarter: number) => `https://www.sec.gov/Archives/edgar/full-index/${year}/QTR${quarter}/form.gz`;
/** Past quarters read in one run, newest first, besides the quarter of today and the one before it. */
export const EDGAR_QUARTERS_PER_RUN = 4;
/** A business day files about 150 to 250 new Form D notices. A week over this is a misread. */
export const FORMD_MAX_WEEK = 20_000;
/** EDGAR posts the index every business night. A current quarter whose newest filing is older than this has stopped. */
export const EDGAR_STALE_DAYS = 6;

export const quarterOf = (day: string): [number, number] => [Number(day.slice(0, 4)), Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1];
const quarterKey = ([y, q]: [number, number]) => y * 4 + (q - 1);
const fromQuarterKey = (k: number): [number, number] => [Math.floor(k / 4), (k % 4) + 1];
/** The first day of a quarter and the first day of the next. */
export const quarterRange = ([y, q]: [number, number]): [string, string] => {
  const start = `${y}-${String((q - 1) * 3 + 1).padStart(2, "0")}-01`;
  const [ny, nq] = fromQuarterKey(quarterKey([y, q]) + 1);
  return [start, `${ny}-${String((nq - 1) * 3 + 1).padStart(2, "0")}-01`];
};

/**
 * One quarter's form index: a header, a line of dashes, then one fixed-width row per filing ("D                Acme
 * Inc.   1234567     2026-11-06  edgar/data/..."). Counts rows whose form type is exactly `D` (a new notice; `D/A`,
 * an amendment, is not counted) by the Date Filed column. A notice that names several issuers has a row for each, and
 * every row counts (noticesPerDay counts it once). Fails closed on a file with no dashed line, no D rows at all,
 * a D row whose date is not a day or falls outside the quarter, or a header that does not name the columns. A quarter
 * only a day or two old can hold no D row yet: `allowEmpty` (the current quarter only) lets it through with no days.
 */
export function parseFormIndex(text: string, quarter: [number, number], opts: { allowEmpty?: boolean } = {}): { days: Map<string, number>; newest: string } {
  const lines = text.split(/\r?\n/);
  const dash = lines.findIndex((l) => /^-{40,}\s*$/.test(l));
  if (dash < 1) return fail("edgar_no_table");
  if (!/^Form Type\s+Company Name\s+CIK\s+Date Filed\s+File Name/.test(must(lines[dash - 1]))) return fail("edgar_bad_header");
  const [start, end] = quarterRange(quarter);
  const days = new Map<string, number>();
  let newest = "";
  for (const line of lines.slice(dash + 1)) {
    if (!line.trim()) continue;
    // The row ends "CIK  YYYY-MM-DD  edgar/data/..."; the company name can hold any text, so read from the right.
    const m = /\s(\d{1,10})\s+(\d{4}-\d{2}-\d{2})\s+(edgar\/data\/\S+)\s*$/.exec(line);
    if (!m) return fail("edgar_bad_row");
    const day = must(m[2]);
    if (!isDay(day) || day < start || day >= end) return fail("edgar_bad_date");
    if (day > newest) newest = day;
    const form = line.slice(0, 17).trim();
    if (form !== "D") continue;
    days.set(day, (days.get(day) ?? 0) + 1);
  }
  if (!days.size && !opts.allowEmpty) return fail("edgar_no_form_d");
  return { days, newest };
}

/**
 * Different accession numbers on the rows of form type D, per Date Filed: the notices, each once. Not what $FORMD
 * counts. It measures how far the rows run above the notices (scripts/research/formd-notices.mts).
 */
export function noticesPerDay(text: string): Map<string, number> {
  const seen = new Set<string>();
  const days = new Map<string, number>();
  for (const line of text.split(/\r?\n/)) {
    if (line.slice(0, 17).trim() !== "D") continue;
    const m = /\s(\d{4}-\d{2}-\d{2})\s+edgar\/data\/\d+\/(\d{10}-\d{2}-\d{6})\.txt\s*$/.exec(line);
    if (!m) return fail("edgar_bad_row");
    const day = must(m[1]), accession = must(m[2]);
    if (seen.has(accession)) continue;
    seen.add(accession);
    days.set(day, (days.get(day) ?? 0) + 1);
  }
  return days;
}

/**
 * New notices per Sunday to Saturday week, keyed by the Saturday. A week prints only when EDGAR's index already holds a
 * filing dated after its Saturday (the next business day is in, so the week is whole, holidays included) and every
 * quarter the week touches was read. A week with no notice at all would be a broken file, not a quiet week: it fails.
 */
export function formDWeeks(days: ReadonlyMap<string, number>, saturdays: readonly string[], newest: string, readQuarters: ReadonlySet<number>): Observation[] {
  const out: Observation[] = [];
  for (const sat of saturdays) {
    if (newest <= sat) continue;
    const sun = addDays(sat, -6);
    if (!readQuarters.has(quarterKey(quarterOf(sun))) || !readQuarters.has(quarterKey(quarterOf(sat)))) continue;
    let n = 0;
    for (let i = 0; i < 7; i++) n += days.get(addDays(sun, i)) ?? 0;
    if (n <= 0 || n > FORMD_MAX_WEEK) fail("formd_bad_week");
    out.push({ period: sat, value: n });
  }
  return out;
}

async function formIndex(ctx: HumanCtx, quarter: [number, number]): Promise<{ status: number; text: string }> {
  // In line with every other EDGAR read in this process (edgar.ts): one request at a time, five a second at most.
  const turn = await pace();
  let res: { status: number; bytes: Uint8Array };
  try {
    const answer = ctx.bytes(formIndexUrl(...quarter), { timeoutMs: 20_000 });
    turn(true);
    res = await answer;
  } catch (e) {
    turn(false);
    throw e;
  }
  if (res.status !== 200) return { status: res.status, text: "" };
  try {
    return { status: 200, text: gunzipSync(res.bytes).toString("latin1") };
  } catch {
    return fail("edgar_bad_gzip");
  }
}

/** The weeks $FORMD covers: every Saturday from `from` (or the window's start) to the Saturday at least a week back. */
export function formDSaturdays(f: { from: string }, ctx: Pick<HumanCtx, "now" | "window">): string[] {
  const windowStart = dayOf(ctx.now - ctx.window * DAY);
  const lastSat = saturdayOf(addDays(dayOf(ctx.now), -7));
  const out: string[] = [];
  for (let s = saturdayOf(f.from > windowStart ? f.from : windowStart); s <= lastSat; s = addDays(s, 7)) out.push(s);
  return out;
}

/** Weeks $FORMD covers that are not on file: what the backfill reports when its passes stop short. */
export function formDMissing(f: { from: string }, ctx: Pick<HumanCtx, "now" | "window" | "have">): string[] {
  return formDSaturdays(f, ctx).filter((w) => !ctx.have.has(w));
}

/**
 * $FORMD. Today's quarter and the one before it every run (a week near a quarter's start spans both, and the newest
 * weeks are read again so a late correction is kept as a revision); past quarters only for weeks not on file, at most
 * EDGAR_QUARTERS_PER_RUN a run, newest first. Weeks are keyed by the Saturday they end on, from `from`.
 */
export async function readFormD(f: { from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const today = dayOf(ctx.now);
  const saturdays = formDSaturdays(f, ctx);

  const nowQ = quarterKey(quarterOf(today));
  const wantQ = new Set<number>([nowQ, nowQ - 1]);
  const pastQ = new Set<number>();
  for (const s of saturdays) {
    if (ctx.have.has(s)) continue;
    for (const d of [addDays(s, -6), s]) {
      const k = quarterKey(quarterOf(d));
      if (!wantQ.has(k)) pastQ.add(k);
    }
  }
  for (const k of [...pastQ].sort((a, b) => b - a).slice(0, EDGAR_QUARTERS_PER_RUN)) wantQ.add(k);

  const keys = [...wantQ].sort((a, b) => b - a);
  // One quarter after another: the SEC asks automated readers to keep a moderate pace.
  const days = new Map<string, number>();
  const read = new Set<number>();
  let newest = "";
  for (const k of keys) {
    const q = fromQuarterKey(k);
    const res = await formIndex(ctx, q);
    // A quarter not begun on EDGAR's side yet (the first night of a quarter) answers 403 or 404; its weeks wait.
    if (k === nowQ && (res.status === 403 || res.status === 404)) continue;
    if (res.status !== 200) fail(`edgar_http_${res.status}`);
    const parsed = parseFormIndex(res.text, q, { allowEmpty: k === nowQ });
    for (const [d, n] of parsed.days) days.set(d, n);
    if (parsed.newest > newest) newest = parsed.newest;
    read.add(k);
  }
  if (!newest || newest < addDays(today, -EDGAR_STALE_DAYS)) fail("edgar_behind");
  const out = formDWeeks(days, saturdays, newest, read);
  if (!out.length) fail("formd_no_week");
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// $NEWBIZ: business applications per week, Sunday to Saturday, from the Census Bureau's weekly file
// ---------------------------------------------------------------------------------------------------------------

/** Weekly business applications for the United States, not seasonally adjusted, since 2006. About 60 KB. */
/** Own traffic names itself (AGENTS.md: User-Agent tickerz-agent/<lane>). */
export const BFS_UA = "tickerz-agent/indices (https://tickerz.com; desk@tickerz.com)";
export const BFS_WEEKLY_CSV = "https://www.census.gov/econ/bfs/csv/bfs_us_apps_weekly_nsa.csv";
/** The Census Bureau's own table of each BFS week's first and last day. */
export const BFS_DATE_TABLE = "https://www.census.gov/econ/bfs/csv/date_table.csv";
/** The busiest week on record is under 200,000 applications. A cell over this is a misread. */
export const BFS_MAX_WEEK = 1_000_000;

const csvRows = (text: string) => text.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(",").map((c) => c.trim().replace(/^"|"$/g, "")));

/**
 * The date table: "Year,Week,Start date,End date" header then rows like "2026,48,11/29/2026,12/5/2026". Keyed by
 * "year-week" to the ISO end day, or to null for the one row that spans two weeks (2020 week 52, Dec 20 2020 to Jan 2
 * 2021): a two-week number is not a week, so that row is left out and its weeks have no print. Fails closed on any
 * other span, or a week that does not end on a Saturday.
 */
export function parseBfsDateTable(text: string): Map<string, string | null> {
  const rows = csvRows(text);
  if (!rows.length || must(must(rows[0])[0]).toLowerCase() !== "year" || must(rows[0])[1]?.toLowerCase() !== "week") return fail("bfs_bad_date_table");
  const iso = (s: string) => {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
    if (!m) return fail("bfs_bad_date");
    const d = `${m[3]}-${must(m[1]).padStart(2, "0")}-${must(m[2]).padStart(2, "0")}`;
    return isDay(d) ? d : fail("bfs_bad_date");
  };
  const out = new Map<string, string | null>();
  for (const r of rows.slice(1)) {
    if (r.length < 4) return fail("bfs_bad_date_row");
    const start = iso(must(r[2]));
    const end = iso(must(r[3]));
    if (weekday(end) !== 6) return fail("bfs_bad_week_span");
    if (addDays(start, 6) === end) out.set(`${Number(r[0])}-${Number(r[1])}`, end);
    else if (addDays(start, 13) === end) out.set(`${Number(r[0])}-${Number(r[1])}`, null);
    else return fail("bfs_bad_week_span");
  }
  return out;
}

/**
 * The weekly file: "Year,Week,BA_NSA,HBA_NSA,..." then one row per week. Reads BA_NSA, every business application, by
 * the column's name. A blank cell is a week not published yet and is skipped; a cell that is not a whole count fails.
 */
export function parseBfsWeekly(text: string, weekEnd: ReadonlyMap<string, string | null>): Observation[] {
  const rows = csvRows(text);
  if (!rows.length) return fail("bfs_empty");
  const head = must(rows[0]).map((h) => h.toUpperCase());
  const iy = head.indexOf("YEAR");
  const iw = head.indexOf("WEEK");
  const ib = head.indexOf("BA_NSA");
  if (iy < 0 || iw < 0 || ib < 0) return fail("bfs_bad_header");
  const out = new Map<string, number>();
  for (const r of rows.slice(1)) {
    const cell = r[ib] ?? "";
    if (cell === "") continue;
    if (!/^\d+$/.test(cell)) return fail("bfs_bad_number");
    const n = Number(cell);
    if (!(n > 0 && n < BFS_MAX_WEEK)) return fail("bfs_bad_number");
    const end = weekEnd.get(`${Number(r[iy])}-${Number(r[iw])}`);
    if (end === undefined) return fail("bfs_week_not_in_date_table");
    if (end === null) continue;
    if (out.has(end) && out.get(end) !== n) return fail("bfs_duplicate_week");
    out.set(end, n);
  }
  return [...out].sort((a, b) => a[0].localeCompare(b[0])).map(([period, value]) => ({ period, value }));
}

/** $NEWBIZ. Both files every run (about 60 KB together); weeks from `from` through the window, ended weeks only. */
export async function readBfsWeekly(f: { from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const today = dayOf(ctx.now);
  const windowStart = dayOf(ctx.now - ctx.window * DAY);
  const since = f.from > windowStart ? f.from : windowStart;
  const [table, file] = await Promise.all([
    ctx.get(BFS_DATE_TABLE, { accept: "text/csv", "user-agent": BFS_UA }, { timeoutMs: 20_000 }),
    ctx.get(BFS_WEEKLY_CSV, { accept: "text/csv", "user-agent": BFS_UA }, { timeoutMs: 20_000 }),
  ]);
  if (table.status !== 200) fail(`bfs_http_${table.status}`);
  if (file.status !== 200) fail(`bfs_http_${file.status}`);
  const weeks = parseBfsWeekly(file.text, parseBfsDateTable(table.text)).filter((o) => o.period >= since && o.period < today);
  if (!weeks.length) fail("bfs_no_week");
  return weeks;
}
