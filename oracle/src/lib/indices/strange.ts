/**
 * The strange numbers batch (Dec 24 2026): pledges at Singapore's pawnshops ($PAWN), rated chess games on Lichess
 * ($CHESS), how far the day runs past 24 hours ($LONGDAY), when Britain's weekday electricity demand is halfway up its
 * morning climb ($MORNING) and the sunspot number NOAA's forecasters count ($SUNSPOT).
 *
 * Same shape as space.ts: pure parsers (exported for the tests) and readers that take an injected getter and return one
 * number per month, keyed YYYY-MM-01. Every parser fails closed: a file that does not look like the file the rule
 * describes throws, and the month stays open.
 */
import { addDays, dayOf, type Observation } from "./fetchers";
import { newestClosedMonth } from "./fringe";
import type { HumanCtx } from "./human";
import { asText } from "../asText";
import { must } from "../must";

class StrangeSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new StrangeSourceError(code); };

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
const nextMonth = (m: string) => monthOf(addDays(m, 32));

/** The months of `all` inside the index's own start and its window, and over for at least `lagDays`, oldest first. */
function finished(all: Map<string, number>, from: string, ctx: HumanCtx, code: string, lagDays = 0): Observation[] {
  const start = monthOf(dayOf(ctx.now - ctx.window * 864e5));
  const since = from > start ? from : start;
  const newest = newestClosedMonth(ctx.now, lagDays);
  const out = [...all].filter(([m]) => m >= since && m <= newest).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (!out.length) fail(`${code}_empty`);
  return out.map(([period, value]) => ({ period, value }));
}

async function text(ctx: HumanCtx, url: string, code: string, timeoutMs = 25_000): Promise<string> {
  const res = await ctx.get(url, {}, { timeoutMs });
  if (res.status !== 200) fail(`${code}_http_${res.status}`);
  return res.text;
}

function parseJson(body: string, code: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return fail(`${code}_bad_json`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// $PAWN: pledges received at Singapore's pawnshops, from the Registry of Pawnbrokers on data.gov.sg
// ---------------------------------------------------------------------------------------------------------------

export const SG_PAWN_URL = "https://data.gov.sg/api/action/datastore_search?resource_id=d_9d2e91a2094615fdbcf4ba558751d506&limit=100";
export const SG_PAWN_SERIES = "Number Of Pledges Received";

/** The table is wide: one row per series, one column per month, named 2026Jul. The series must appear exactly once. */
export function parsePawnPledges(body: unknown): Map<string, number> {
  const b = body as { success?: unknown; result?: { records?: unknown } };
  if (b?.success !== true || !Array.isArray(b.result?.records)) return fail("sg_pawn_bad_shape");
  const rows = (b.result.records as Record<string, unknown>[]).filter((r) => asText(r.DataSeries).trim() === SG_PAWN_SERIES);
  if (rows.length !== 1) return fail("sg_pawn_series_not_once");
  const out = new Map<string, number>();
  for (const [col, raw] of Object.entries(must(rows[0]))) {
    if (col === "DataSeries" || col === "_id") continue;
    const p = /^(\d{4})([A-Z][a-z]{2})$/.exec(col);
    const k = p ? MONTH_ABBR.indexOf(must(p[2])) : -1;
    if (!p || k < 0) return fail("sg_pawn_bad_month");
    const s = asText(raw).trim();
    // A month the registry has not filled in is no reading.
    if (s === "" || s === "na" || s === "-") continue;
    if (!/^[1-9]\d*$/.test(s)) return fail("sg_pawn_bad_value");
    out.set(`${p[1]}-${String(k + 1).padStart(2, "0")}-01`, Number(s));
  }
  return out;
}

export async function readPawnPledges(f: { from: string }, ctx: HumanCtx): Promise<Observation[]> {
  return finished(parsePawnPledges(parseJson(await text(ctx, SG_PAWN_URL, "sg_pawn"), "sg_pawn")), f.from, ctx, "sg_pawn");
}

// ---------------------------------------------------------------------------------------------------------------
// $CHESS: rated standard games in each month's Lichess export
// ---------------------------------------------------------------------------------------------------------------

export const LICHESS_COUNTS = "https://database.lichess.org/standard/counts.txt";

/** One line per monthly export: "lichess_db_standard_rated_2026-11.pgn.zst 95146393". */
export function parseLichessCounts(txt: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of txt.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const p = /^lichess_db_standard_rated_(\d{4}-(?:0[1-9]|1[0-2]))\.pgn\.zst ([1-9]\d*)$/.exec(line.trim());
    if (!p) return fail("lichess_bad_row");
    if (out.has(`${p[1]}-01`)) return fail("lichess_two_rows_in_a_month");
    out.set(`${p[1]}-01`, Number(p[2]));
  }
  return out;
}

export async function readLichessGames(f: { from: string; lagDays: number }, ctx: HumanCtx): Promise<Observation[]> {
  return finished(parseLichessCounts(await text(ctx, LICHESS_COUNTS, "lichess")), f.from, ctx, "lichess", f.lagDays);
}

// ---------------------------------------------------------------------------------------------------------------
// $LONGDAY: how far the Earth's day runs past 24 hours, from the US Naval Observatory's Bulletin A file
// ---------------------------------------------------------------------------------------------------------------

/** Bulletin A values since 1992, written each Thursday (about 2.5 MB). Columns: maia.usno.navy.mil/ser7/readme.finals2000A. */
export const USNO_FINALS = "https://maia.usno.navy.mil/ser7/finals2000A.data";
/** A file whose newest measured day is older than this has stopped. */
export const USNO_STALE_DAYS = 28;
const MJD_UNIX_EPOCH = 40587;

/**
 * Measured length of day by UTC day, in ten-thousandths of a millisecond past 86,400 seconds: columns 80 to 86 of the
 * days flagged I in column 58. Predicted days (P) carry none and are never read. The date must agree with the row's own
 * Modified Julian Date, so a shifted column fails.
 */
export function parseLengthOfDay(txt: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of txt.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const mjd = Number(line.slice(7, 15));
    if (!Number.isInteger(mjd) || mjd < MJD_UNIX_EPOCH) return fail("usno_bad_row");
    const day = dayOf((mjd - MJD_UNIX_EPOCH) * 864e5);
    const two = (a: number) => line.slice(a, a + 2).trim().padStart(2, "0");
    if (`${two(0)}-${two(2)}-${two(4)}` !== day.slice(2)) return fail("usno_date_mismatch");
    if (line[57] !== "I") continue;
    const lod = line.slice(79, 86).trim();
    if (!lod) continue;
    if (!/^-?\d?\.\d{4}$/.test(lod) || Math.abs(Number(lod)) >= 10) return fail("usno_bad_value");
    if (out.has(day)) return fail("usno_two_rows_in_a_day");
    out.set(day, Math.round(Number(lod) * 1e4));
  }
  if (!out.size) fail("usno_empty");
  return out;
}

/** Each month's mean in milliseconds to two decimals, half away from zero, for months with every day measured (lean/LongDay.lean). */
export function lengthOfDayMonths(days: Map<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of new Set([...days.keys()].map(monthOf))) {
    let sum = 0;
    let n = 0;
    let whole = true;
    for (let d = m; d < nextMonth(m); d = addDays(d, 1)) {
      const v = days.get(d);
      if (v === undefined) { whole = false; break; }
      sum += v;
      n++;
    }
    if (!whole) continue;
    const hundredths = Math.round(Math.abs(sum) / (n * 100));
    out.set(m, hundredths === 0 ? 0 : (Math.sign(sum) * hundredths) / 100);
  }
  return out;
}

export async function readLengthOfDay(f: { from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const days = parseLengthOfDay(await text(ctx, USNO_FINALS, "usno"));
  const newest = [...days.keys()].sort().pop()!;
  if (newest < addDays(dayOf(ctx.now), -USNO_STALE_DAYS)) fail("usno_behind");
  return finished(lengthOfDayMonths(days), f.from, ctx, "usno");
}

// ---------------------------------------------------------------------------------------------------------------
// $MORNING: when Britain's weekday electricity demand is halfway up its morning climb, from Elexon
// ---------------------------------------------------------------------------------------------------------------

export const ELEXON_DEMAND = "https://data.elexon.co.uk/bmrs/api/v1/demand/outturn/stream";
/** Weekdays a month needs with all 48 half hours; a month has at least 20. */
export const MORNING_MIN_DAYS = 15;
/** Months asked for again on every run. */
export const MORNING_REREAD_MONTHS = 2;
/** Most months of history one run asks for beyond those (about 300 KB a month). */
export const MORNING_BACKFILL_MONTHS = 24;

/** Twice the highest demand Britain has ever had is no reading, and keeps every product below inside whole number range. */
export const ELEXON_MAX_MW = 120_000;

export const elexonDemandUrl = (first: string, last: string) => `${ELEXON_DEMAND}?settlementDateFrom=${first}&settlementDateTo=${last}&format=json`;

/** Initial demand outturn (MW) by settlement date and half hour, 1 to 50. The same half hour served twice must agree. */
export function parseElexonDemand(body: unknown): Map<string, Map<number, number>> {
  if (!Array.isArray(body)) return fail("elexon_bad_shape");
  const out = new Map<string, Map<number, number>>();
  for (const r of body as Record<string, unknown>[]) {
    const [d, p, mw] = [asText(r?.settlementDate), r?.settlementPeriod, r?.initialDemandOutturn];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || typeof p !== "number" || !Number.isInteger(p) || p < 1 || p > 50) return fail("elexon_bad_row");
    // A half hour with no figure leaves its day short, and a short day is not used.
    if (mw === null || mw === undefined) continue;
    // Whole megawatts, as Elexon writes them: the rule below is exact on whole numbers.
    if (typeof mw !== "number" || !Number.isInteger(mw) || mw <= 0 || mw > ELEXON_MAX_MW) return fail("elexon_bad_value");
    const day = out.get(d) ?? new Map<number, number>();
    if (day.has(p) && day.get(p) !== mw) return fail("elexon_two_values");
    day.set(p, mw);
    out.set(d, day);
  }
  return out;
}

/** A time in minutes after midnight as an exact fraction, n / d. */
export type Minute = { n: number; d: number };

/**
 * When a day's demand is halfway from its overnight low to its morning high, UK clock time. The low is the lowest half
 * hour from midnight to 6:00, the first on a tie; the high the highest after it, to noon. Each half hour's figure stands
 * at its middle, and the time is read on a straight line between the two half hours around halfway. Null for a day
 * without exactly 48 half hours (the clocks change, or some are missing) or with no climb. Whole numbers throughout:
 * lean/Morning.lean states the same rule, and a differential test holds the two together.
 */
export function halfwayMinute(day: Map<number, number>): Minute | null {
  if (day.size !== 48) return null;
  const v: number[] = [];
  for (let p = 1; p <= 48; p++) {
    const mw = day.get(p);
    if (mw === undefined) return null;
    v.push(mw);
  }
  let low = 0;
  for (let i = 1; i < 12; i++) if (must(v[i]) < must(v[low])) low = i;
  let high = low + 1;
  for (let i = low + 2; i < 24; i++) if (must(v[i]) > must(v[high])) high = i;
  if (must(v[high]) <= must(v[low])) return null;
  const sum = must(v[low]) + must(v[high]);
  let i = low + 1;
  while (2 * must(v[i]) < sum) i++;
  // Halfway sits (sum / 2 - v[i - 1]) / (v[i] - v[i - 1]) of the way from the middle of half hour i - 1, 30 minutes on.
  const d = must(v[i]) - must(v[i - 1]);
  return { n: (30 * i - 15) * d + 15 * (sum - 2 * must(v[i - 1])), d };
}

/** The median of exact times, rounded to a whole minute, half up. */
export function medianMinute(times: readonly Minute[]): number {
  const xs = [...times].sort((a, b) => a.n * b.d - b.n * a.d);
  const k = xs.length >> 1;
  // BigInt: the mean of two days' fractions can pass 2^53 on its way.
  const big = (x: Minute): [bigint, bigint] => [BigInt(x.n), BigInt(x.d)];
  const [an, ad] = big(must(xs[xs.length % 2 ? k : k - 1])), [bn, bd] = big(must(xs[k]));
  const n = an * bd + bn * ad, d = 2n * ad * bd;
  return Number((2n * n + d) / (2n * d));
}

/** The month's median over Monday to Friday, public holidays included, in whole minutes; null under MORNING_MIN_DAYS days. */
export function morningMonth(days: Map<string, Map<number, number>>, month: string): number | null {
  const xs: Minute[] = [];
  for (let d = month; d < nextMonth(month); d = addDays(d, 1)) {
    const weekday = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const m = days.has(d) ? halfwayMinute(days.get(d)!) : null;
    if (m !== null) xs.push(m);
  }
  return xs.length < MORNING_MIN_DAYS ? null : medianMinute(xs);
}

export async function readMorning(f: { from: string; lagDays: number }, ctx: HumanCtx): Promise<Observation[]> {
  const start = monthOf(dayOf(ctx.now - ctx.window * 864e5));
  const newest = newestClosedMonth(ctx.now, f.lagDays);
  const all: string[] = [];
  for (let m = f.from > start ? f.from : start; m <= newest; m = nextMonth(m)) all.push(m);
  const missing = all.slice(0, -MORNING_REREAD_MONTHS).filter((m) => !ctx.have.has(m)).slice(-MORNING_BACKFILL_MONTHS);
  const ask = [...missing, ...all.slice(-MORNING_REREAD_MONTHS)];
  // One request for each run of months in a row.
  const runs: [string, string][] = [];
  for (const m of ask) {
    const last = runs.at(-1);
    if (last && nextMonth(last[1]) === m) last[1] = m;
    else runs.push([m, m]);
  }
  const out: Observation[] = [];
  for (const [a, b] of runs) {
    const days = parseElexonDemand(parseJson(await text(ctx, elexonDemandUrl(a, addDays(nextMonth(b), -1)), "elexon"), "elexon"));
    for (let m = a; m <= b; m = nextMonth(m)) {
      const value = morningMonth(days, m);
      if (value !== null) out.push({ period: m, value });
    }
  }
  if (!out.length) fail("elexon_empty");
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// $SUNSPOT: the monthly mean of the sunspot number counted by NOAA's Space Weather Prediction Center
// ---------------------------------------------------------------------------------------------------------------

/**
 * NOAA's file also carries the international sunspot number (ssn, from Brussels, CC BY-NC) and the 10.7 cm radio flux
 * (measured in Canada). Tickerz reads only the month and observed_swpc_ssn, NOAA's own count, and never those columns.
 */
export const SWPC_CYCLE = "https://services.swpc.noaa.gov/json/solar-cycle/observed-solar-cycle-indices.json";

/**
 * NOAA writes -1 for a month without a value. It divides by every day of the month, a day it has not counted yet as
 * zero, so a month read before the file is whole comes out low: the reader waits `lagDays` after the month ends.
 */
export function parseSwpcSunspots(body: unknown): Map<string, number> {
  if (!Array.isArray(body)) return fail("swpc_bad_shape");
  const out = new Map<string, number>();
  for (const r of body as Record<string, unknown>[]) {
    const m = asText(r?.["time-tag"]);
    const v = r?.observed_swpc_ssn;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m) || typeof v !== "number" || !Number.isFinite(v) || v > 1000) return fail("swpc_bad_row");
    if (v === -1) continue;
    if (v < 0) return fail("swpc_bad_row");
    if (out.has(`${m}-01`)) return fail("swpc_two_rows_in_a_month");
    out.set(`${m}-01`, Math.round(v * 100) / 100);
  }
  return out;
}

export async function readSwpcSunspots(f: { from: string; lagDays: number }, ctx: HumanCtx): Promise<Observation[]> {
  return finished(parseSwpcSunspots(parseJson(await text(ctx, SWPC_CYCLE, "swpc"), "swpc")), f.from, ctx, "swpc", f.lagDays);
}
