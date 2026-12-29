/**
 * The seventh batch (Nov 13 2026), the first from space and the planet: new near-Earth asteroids ($ROCKS), close
 * approaches ($FLYBY), carbon dioxide at Mauna Loa ($PPM), big earthquakes ($BIGQUAKE) and days with a geomagnetic
 * storm ($KPSTORM).
 *
 * Same shape as fringe.ts: pure parsers (exported for the tests) and readers that take injected getters and return
 * one number per month. Nothing here writes. Every parser fails closed: a file that does not look like the file the
 * rule describes throws, and the month stays open. A month is keyed by its first day, YYYY-MM-01.
 */
import { addDays, dayOf, type Observation } from "./fetchers";
import { newestClosedMonth } from "./fringe";
import type { HumanCtx } from "./human";
import { must } from "../must";

class SpaceSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new SpaceSourceError(code); };

const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
const nextMonth = (m: string) => monthOf(addDays(m, 32));
const sortByPeriod = (m: Map<string, number>): Observation[] =>
  [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([period, value]) => ({ period, value }));

/** The first month a reader asks for: the index's own start, or the start of its window, whichever is later. */
function firstMonth(ctx: Pick<HumanCtx, "now" | "window">, from: string): string {
  const windowStart = monthOf(dayOf(ctx.now - ctx.window * 864e5));
  return from > windowStart ? from : windowStart;
}

/** Every month from `a` through `b`, both included. */
function monthsBetween(a: string, b: string): string[] {
  const out: string[] = [];
  for (let m = a; m <= b; m = nextMonth(m)) out.push(m);
  return out;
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

/**
 * Counts per month from `since` through `newest`, a month with no entries a true zero. The newest month must have
 * at least one: a source that has stopped updating fails instead of printing its silence as zero.
 */
function monthlyCounts(byMonth: Map<string, number>, since: string, newest: string, code: string): Observation[] {
  if (!byMonth.get(newest)) fail(`${code}_behind`);
  const out = new Map<string, number>();
  for (const m of monthsBetween(since, newest)) out.set(m, byMonth.get(m) ?? 0);
  return sortByPeriod(out);
}

// ---------------------------------------------------------------------------------------------------------------
// $ROCKS: near-Earth asteroids and comets by the month they were first observed, from JPL's Small-Body Database
// ---------------------------------------------------------------------------------------------------------------

/** Every near-Earth object's first observation date, in one request (about 650 KB, 43,277 objects on Nov 13 2026). */
export const JPL_NEO_FIRST_OBS = "https://ssd-api.jpl.nasa.gov/sbdb_query.api?sb-group=neo&fields=first_obs";
/** Fewer near-Earth objects than this is a cut answer, not the catalogue. */
export const JPL_NEO_MIN = 30_000;

/** The SBDB query answer with fields=first_obs: { fields: ["first_obs"], data: [[date|null], ...], count }. */
export function parseNeoFirstObs(body: unknown): Map<string, number> {
  const b = body as { fields?: unknown; data?: unknown; count?: unknown };
  if (!b || !Array.isArray(b.fields) || b.fields.length !== 1 || b.fields[0] !== "first_obs" || !Array.isArray(b.data)) return fail("jpl_neo_bad_shape");
  if (Number(b.count) !== b.data.length) fail("jpl_neo_count_mismatch");
  if (b.data.length < JPL_NEO_MIN) fail("jpl_neo_short");
  const out = new Map<string, number>();
  for (const row of b.data as unknown[]) {
    if (!Array.isArray(row) || row.length !== 1) return fail("jpl_neo_bad_row");
    // A handful of objects carry no first observation date: they belong to no month.
    if (row[0] === null) continue;
    const d = String(row[0]);
    // JPL writes an unknown month or day as ??: "2008-??-??" (old objects) has no month and belongs to none.
    const p = /^(\d{4})-(\d{2}|\?\?)-(\d{2}|\?\?)$/.exec(d);
    if (!p) return fail("jpl_neo_bad_row");
    if (p[2] === "??") continue;
    const m = `${p[1]}-${p[2]}-01`;
    out.set(m, (out.get(m) ?? 0) + 1);
  }
  return out;
}

export async function readNeoFirstObs(f: { from: string; lagDays: number }, ctx: HumanCtx): Promise<Observation[]> {
  const byMonth = parseNeoFirstObs(parseJson(await text(ctx, JPL_NEO_FIRST_OBS, "jpl_neo"), "jpl_neo"));
  return monthlyCounts(byMonth, firstMonth(ctx, f.from), newestClosedMonth(ctx.now, f.lagDays), "jpl_neo");
}

// ---------------------------------------------------------------------------------------------------------------
// $FLYBY: close approaches to Earth within a set distance, from JPL's Close Approach Data
// ---------------------------------------------------------------------------------------------------------------

export const JPL_CAD_API = "https://ssd-api.jpl.nasa.gov/cad.api";
const CAD_MONTHS: Record<string, string> = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };

/** The CAD answer: { count, fields: [..., "cd", ...], data }. `cd` is the approach time, "2026-Oct-01 00:03" (TDB). */
export function parseCloseApproaches(body: unknown): Map<string, number> {
  const b = body as { fields?: unknown; data?: unknown; count?: unknown };
  if (!b || typeof b !== "object") return fail("jpl_cad_bad_shape");
  // No approach in the range comes back as { count: "0" } with no fields: an empty answer, read as no months.
  if (Number(b.count) === 0 && b.data === undefined) return new Map();
  if (!Array.isArray(b.fields) || !Array.isArray(b.data)) return fail("jpl_cad_bad_shape");
  const i = b.fields.indexOf("cd");
  if (i < 0) fail("jpl_cad_no_date");
  if (Number(b.count) !== b.data.length) fail("jpl_cad_count_mismatch");
  // One approach is one object at one time.
  const des = b.fields.indexOf("des");
  if (des < 0) fail("jpl_cad_no_object");
  if (new Set((b.data as (unknown[] | null)[]).map((row) => `${String(row?.[des])}/${String(row?.[i])}`)).size !== b.data.length) fail("jpl_cad_repeats_records");
  const out = new Map<string, number>();
  for (const row of b.data as unknown[]) {
    const cd = Array.isArray(row) ? String(row[i]) : "";
    const p = /^(\d{4})-([A-Z][a-z]{2})-(\d{2}) \d{2}:\d{2}$/.exec(cd);
    if (!p || !CAD_MONTHS[must(p[2])]) return fail("jpl_cad_bad_row");
    const m = `${p[1]}-${CAD_MONTHS[must(p[2])]}-01`;
    out.set(m, (out.get(m) ?? 0) + 1);
  }
  return out;
}

export function closeApproachUrl(since: string, newest: string, distAu: number): string {
  const lastDay = addDays(nextMonth(newest), -1);
  return `${JPL_CAD_API}?date-min=${since}T00:00:00&date-max=${lastDay}T23:59:59&dist-max=${distAu}`;
}

export async function readCloseApproaches(f: { from: string; lagDays: number; distAu: number }, ctx: HumanCtx): Promise<Observation[]> {
  const since = firstMonth(ctx, f.from);
  const newest = newestClosedMonth(ctx.now, f.lagDays);
  const byMonth = parseCloseApproaches(parseJson(await text(ctx, closeApproachUrl(since, newest, f.distAu), "jpl_cad"), "jpl_cad"));
  return monthlyCounts(byMonth, since, newest, "jpl_cad");
}

// ---------------------------------------------------------------------------------------------------------------
// $BIGQUAKE: earthquakes of a set magnitude or more worldwide, from the USGS catalogue's count service
// ---------------------------------------------------------------------------------------------------------------

export const USGS_COUNT_API = "https://earthquake.usgs.gov/fdsnws/event/1/count";
/** Months asked for again on every run: USGS reviews and adds events for days after a month ends. */
export const USGS_REREAD_MONTHS = 2;
/** Most months of history one run asks for, beyond the reread months; asked four at a time. */
export const USGS_BACKFILL_MONTHS = 36;

export function quakeCountUrl(month: string, minMagnitude: number): string {
  return `${USGS_COUNT_API}?starttime=${month}T00:00:00&endtime=${nextMonth(month)}T00:00:00&minmagnitude=${minMagnitude}&eventtype=earthquake&format=geojson`;
}

/** The count service answers { count, maxAllowed }. The world has over a hundred magnitude 5 quakes a month, so 0 is no answer. */
export function parseQuakeCount(body: unknown): number {
  const n = (body as { count?: unknown })?.count;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0) return fail("usgs_bad_answer");
  if (n === 0) fail("usgs_zero");
  return n;
}

export async function readQuakeMonths(f: { from: string; lagDays: number; minMagnitude: number; backfillMonths?: number }, ctx: HumanCtx): Promise<Observation[]> {
  const since = firstMonth(ctx, f.from);
  const newest = newestClosedMonth(ctx.now, f.lagDays);
  const all = monthsBetween(since, newest);
  const reread = all.slice(-USGS_REREAD_MONTHS);
  const missing = all.slice(0, -USGS_REREAD_MONTHS).filter((m) => !ctx.have.has(m)).slice(-(f.backfillMonths ?? USGS_BACKFILL_MONTHS));
  const ask = [...missing, ...reread];
  const out = new Map<string, number>();
  for (let i = 0; i < ask.length; i += 4) {
    const batch = ask.slice(i, i + 4);
    const counts = await Promise.all(batch.map(async (m) => parseQuakeCount(parseJson(await text(ctx, quakeCountUrl(m, f.minMagnitude), "usgs", 15_000), "usgs"))));
    batch.forEach((m, j) => out.set(m, must(counts[j])));
  }
  return sortByPeriod(out);
}

// ---------------------------------------------------------------------------------------------------------------
// $PPM: carbon dioxide at Mauna Loa, the monthly mean, from NOAA's Global Monitoring Laboratory
// ---------------------------------------------------------------------------------------------------------------

export const NOAA_CO2_MLO = "https://gml.noaa.gov/webdata/ccgg/trends/co2/co2_mm_mlo.csv";
const CO2_HEADER = "year,month,decimal date,average,deseasonalized,ndays,sdev,unc";
/** NOAA posts a month a week or two after it ends, on no fixed day; a file whose newest month is older than this many days past its end has stopped. */
export const NOAA_CO2_STALE_DAYS = 45;

/** The monthly file: comment lines with #, the header, then year, month, decimal date, average (ppm) and more. */
export function parseCo2Monthly(csv: string): Map<string, number> {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("#"));
  if (lines[0]?.trim() !== CO2_HEADER) fail("noaa_co2_bad_header");
  const out = new Map<string, number>();
  for (const line of lines.slice(1)) {
    const c = line.split(",").map((x) => x.trim());
    const [y, mo, avg] = [c[0] ?? "", c[1] ?? "", Number(c[3])];
    if (!/^\d{4}$/.test(y) || !/^\d{1,2}$/.test(mo) || Number(mo) < 1 || Number(mo) > 12 || !Number.isFinite(avg) || avg < 250 || avg > 1000) return fail("noaa_co2_bad_row");
    out.set(`${y}-${mo.padStart(2, "0")}-01`, Math.round(avg * 100) / 100);
  }
  return out;
}

export async function readCo2Monthly(f: { from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const months = parseCo2Monthly(await text(ctx, NOAA_CO2_MLO, "noaa_co2"));
  const since = firstMonth(ctx, f.from);
  const thisMonth = monthOf(dayOf(ctx.now));
  for (const m of months.keys()) if (m < since || m >= thisMonth) months.delete(m);
  const newest = [...months.keys()].sort().pop();
  if (!newest || newest < newestClosedMonth(ctx.now, NOAA_CO2_STALE_DAYS)) fail("noaa_co2_behind");
  return sortByPeriod(months);
}

// ---------------------------------------------------------------------------------------------------------------
// $KPSTORM: days a month with a geomagnetic storm, from GFZ's planetary Kp index
// ---------------------------------------------------------------------------------------------------------------

/**
 * GFZ's file of Kp since 1932, one line per UT day (about 5.5 MB). It also carries the international sunspot
 * number, which is CC BY-NC: Tickerz reads only the date and the eight Kp values and never the sunspot column.
 */
export const GFZ_KP_FILE = "https://kp.gfz.de/app/files/Kp_ap_Ap_SN_F107_since_1932.txt";
/** Kp 5o, the lowest storm level (NOAA's G1). Kp is given in thirds, so 5- (4.667) is below it. */
export const KP_STORM = 5;
/** A file whose newest complete day is older than this has stopped. */
export const GFZ_STALE_DAYS = 3;

/** Each UT day with all eight Kp values present, and whether any reached KP_STORM. */
export function parseKpDays(txt: string): Map<string, boolean> {
  const lines = txt.split(/\r?\n/);
  if (!lines.some((l) => /^#YYY MM DD\s+days\s+days_m\s+Bsr\s+dB\s+Kp1\s+Kp2/.test(l))) fail("gfz_kp_bad_header");
  const out = new Map<string, boolean>();
  for (const line of lines) {
    if (!line.trim() || line.startsWith("#")) continue;
    const c = line.trim().split(/\s+/);
    if (c.length < 15 || !/^\d{4}$/.test(must(c[0])) || !/^\d{2}$/.test(must(c[1])) || !/^\d{2}$/.test(must(c[2]))) return fail("gfz_kp_bad_row");
    // Columns 7 to 14 are Kp1 to Kp8. Nothing to the right of them is read.
    const kp = c.slice(7, 15).map(Number);
    if (kp.some((k) => !Number.isFinite(k) || k > 9)) return fail("gfz_kp_bad_row");
    // GFZ marks a slot not yet measured -1: the day is not complete and belongs to no count.
    if (kp.some((k) => k < 0)) continue;
    out.set(`${c[0]}-${c[1]}-${c[2]}`, kp.some((k) => k >= KP_STORM - 1e-6));
  }
  return out;
}

/** Storm days per month, for months whose every UT day is complete in the file. */
export function kpStormMonths(days: Map<string, boolean>, since: string, until: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of monthsBetween(since, until)) {
    let storms = 0;
    let whole = true;
    for (let d = m; d < nextMonth(m); d = addDays(d, 1)) {
      const s = days.get(d);
      if (s === undefined) { whole = false; break; }
      if (s) storms++;
    }
    if (whole) out.set(m, storms);
  }
  return out;
}

export async function readKpStorms(f: { from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const days = parseKpDays(await text(ctx, GFZ_KP_FILE, "gfz_kp", 28_000));
  const newestDay = [...days.keys()].sort().pop();
  if (!newestDay || newestDay < addDays(dayOf(ctx.now), -GFZ_STALE_DAYS)) fail("gfz_kp_behind");
  const lastMonth = monthOf(addDays(monthOf(dayOf(ctx.now)), -1));
  const months = kpStormMonths(days, firstMonth(ctx, f.from), lastMonth);
  if (!months.size) fail("gfz_kp_empty");
  return sortByPeriod(months);
}

// ---------------------------------------------------------------------------------------------------------------
// $REENTRY: objects that fell back to Earth from orbit, from Jonathan McDowell's General Catalog of Artificial Space Objects
// ---------------------------------------------------------------------------------------------------------------

const GCAT = "https://planet4589.org/space/gcat/tsv/cat";
/**
 * The standard catalog is two files: numbers up to 69999, which ran out in July 2026, and 100000 on. The second holds
 * every launch since, so a count of the first alone falls a little lower each month.
 */
export const GCAT_FILES = [`${GCAT}/satcat.tsv`, `${GCAT}/satcat100k.tsv`] as const;
/** The first file is full: it holds every number from 1 to 69999, once. */
export const GCAT_FULL = 69_999;
/** Each header names the day the file was last updated. Older than this and the newest month may be short. */
export const GCAT_STALE_DAYS = 14;
/** Something is launched every few days. A second file whose newest launch is older than this was cut short, or is full too. */
export const GCAT_LAUNCH_DAYS = 30;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * One file: objects per month of descent, how many objects it lists, its newest launch and the day it was updated. Status
 * R fell from its orbit into the atmosphere, whether it drifted down or its operator lowered it first and let it go. One
 * brought down by a last burn (D), landed (L) or still attached to another object (AR) has another status. A date given
 * only to the year is in no month and is left out. The columns are found by name, and a file without them fails.
 */
export function parseGcat(body: string): { updated: string; launched: string; ids: Set<string>; months: Map<string, number> } {
  const lines = body.split("\n");
  const head = must(lines[0]).replace(/^#/, "").split("\t").map((h) => h.trim());
  const col = (name: string) => head.indexOf(name);
  const [id, ldate, primary, ddate, status] = [col("JCAT"), col("LDate"), col("Primary"), col("DDate"), col("Status")] as const;
  if ([id, ldate, primary, ddate, status].some((i) => i < 0)) return fail("gcat_bad_columns");
  const mm = (name: string) => String(MONTHS.indexOf(name) + 1).padStart(2, "0");
  const dayIn = (text: string) => {
    const d = /^(\d{4}) ([A-Z][a-z]{2}) +(\d{1,2})\b/.exec(text);
    return d && MONTHS.includes(must(d[2])) ? `${must(d[1])}-${mm(must(d[2]))}-${must(d[3]).padStart(2, "0")}` : null;
  };
  const updated = dayIn((lines[1] ?? "").replace(/^# Updated /, ""));
  if (!updated) return fail("gcat_no_update_day");
  const months = new Map<string, number>();
  const ids = new Set<string>();
  let launched = "";
  for (const line of lines) {
    if (!line || line.startsWith("#")) continue;
    const c = line.split("\t");
    // Every row has the header's width, so each column the header names is in it.
    const cell = (i: number) => must(c[i], `GCAT column ${i}`);
    if (c.length !== head.length || ids.has(cell(id))) return fail("gcat_bad_row");
    ids.add(cell(id));
    const up = dayIn(cell(ldate));
    if (up && up > launched) launched = up;
    if (cell(status).trim() !== "R" || cell(primary).trim() !== "Earth") continue;
    const at = /^(\d{4}) ([A-Z][a-z]{2})\b/.exec(cell(ddate));
    if (!at) continue;
    const year = must(at[1]), mon = must(at[2]);
    if (!MONTHS.includes(mon)) return fail("gcat_bad_date");
    const month = `${year}-${mm(mon)}-01`;
    months.set(month, (months.get(month) ?? 0) + 1);
  }
  return { updated, launched, ids, months };
}

export async function readGcatReentries(f: { from: string; lagDays: number }, ctx: HumanCtx): Promise<Observation[]> {
  const [first, second] = (await Promise.all(GCAT_FILES.map((url) => text(ctx, url, "gcat", 28_000)))).map(parseGcat);
  const newest = newestClosedMonth(ctx.now, f.lagDays);
  if (must(first).ids.size !== GCAT_FULL) return fail("gcat_short");
  if (must(second).launched < addDays(must(second).updated, -GCAT_LAUNCH_DAYS)) return fail("gcat_short");
  if ([...must(second).ids].some((x) => must(first).ids.has(x))) return fail("gcat_bad_row");
  for (const { updated } of [must(first), must(second)]) if (updated < addDays(dayOf(ctx.now), -GCAT_STALE_DAYS) || updated < nextMonth(newest)) return fail("gcat_behind");
  const months = new Map(must(first).months);
  for (const [m, n] of must(second).months) months.set(m, (months.get(m) ?? 0) + n);
  return monthlyCounts(months, firstMonth(ctx, f.from), newest, "gcat");
}
