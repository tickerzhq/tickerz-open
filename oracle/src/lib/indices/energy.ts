/**
 * The energy family (Dec 7 2026): how much electricity the country uses. $GRID is the Lower 48's electricity demand a
 * day, averaged over the week, from the US Energy Information Administration's grid data (form EIA-930).
 *
 * Same shape as federal.ts: a pure parser (exported for the tests) and a reader that takes an injected getter and
 * returns one number per week. Nothing here writes. The parser fails closed: an answer that does not look like the
 * one the rule describes throws, and the week stays open. The source contract is in docs/Source Contracts Fringe
 * Indexes 2026-11-12.md, the energy family.
 */
import { addDays, dayOf, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";
import { asText } from "../asText";

class EnergySourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new EnergySourceError(code); };

const DAY = 864e5;
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const saturdayOf = (day: string) => addDays(day, 6 - weekday(day));

/**
 * Two doors to the same EIA-930 series. With no key (the default), the reader asks the Hourly Electric Grid Monitor's
 * own data service, the one eia.gov/electricity/gridmonitor draws its charts from: no key, one request for every day
 * since Jan 1 2019 (about 2,900 days; the answer says how many it holds and how many there are). Read Dec 14 2026: its
 * US48 daily demand for Dec 1 to 13 matched API v2's to the megawatt hour once rounded, as API v2 rounds. With
 * EIA_API_KEY set, the reader asks EIA's API v2, daily region data (eia.gov/opendata/documentation.php, read Dec 7
 * 2026), the documented door. It never uses DEMO_KEY: api.data.gov allows that 10 requests an hour per address, shared
 * with everyone else on Vercel's addresses (verifier, Dec 8 2026); a demo key reads as no key.
 */
export const EIA_KEY_ENV = "EIA_API_KEY";
export const EIA_DAILY_REGION = "https://api.eia.gov/v2/electricity/rto/daily-region-data/data/";
/** Own traffic names itself (AGENTS.md: User-Agent tickerz-agent/<lane>). */
export const EIA_UA = "tickerz-agent/indices (https://tickerz.com; desk@tickerz.com)";
export const GRID_FIRST_DAY = "2019-01-01";
export function gridUrl(start: string, key: string): string {
  const p = new URLSearchParams();
  p.set("api_key", key);
  p.set("frequency", "daily");
  p.append("data[0]", "value");
  p.append("facets[respondent][]", "US48");
  p.append("facets[type][]", "D");
  p.append("facets[timezone][]", "Eastern");
  p.set("start", start);
  p.append("sort[0][column]", "period");
  p.append("sort[0][direction]", "asc");
  p.set("length", "5000");
  return `${EIA_DAILY_REGION}?${p.toString()}`;
}
/** The Grid Monitor's data service: US48 demand (type D), daily, Eastern days. Dates go as MMDDYYYY 00:00:00. */
export const EIA_GRID_MONITOR = "https://www.eia.gov/electricity/930-api/region_data/series_data";
const mdy = (day: string) => `${day.slice(5, 7)}${day.slice(8, 10)}${day.slice(0, 4)} 00:00:00`;
export function gridMonitorUrl(start: string, end: string): string {
  const p = new URLSearchParams();
  p.append("type[0]", "D");
  p.append("respondent[0]", "US48");
  p.set("start", mdy(start));
  p.set("end", mdy(end));
  p.set("frequency", "daily");
  p.set("timezone", "Eastern");
  p.set("limit", "10000");
  p.set("offset", "0");
  return `${EIA_GRID_MONITOR}?${p.toString()}`;
}
/** The Lower 48 used 8.4 to 15.4 million megawatt hours a day from 2019 to 2026 (read Dec 7 2026). A day outside this wider range is read as a broken answer. */
export const GRID_MIN_DAY = 3_000_000;
export const GRID_MAX_DAY = 30_000_000;
/** EIA posts a day the next day. A newest day older than this means the series has stopped. */
export const GRID_STALE_DAYS = 6;

/**
 * The answer: { response: { total, data: [{ period: "2026-12-06", respondent: "US48", type: "D", timezone: "Eastern",
 * value: "10762701", "value-units": "megawatthours" }] } }. Keyed by day, in megawatt hours. Fails closed on another
 * shape, a row of another respondent, type, timezone or unit, a day that is not a day, a value that is not a whole
 * count inside (GRID_MIN_DAY, GRID_MAX_DAY), a day given twice, or an answer that holds fewer rows than its total.
 */
export function parseGrid(body: unknown): Map<string, number> {
  const r = (body as { response?: { total?: unknown; data?: unknown } })?.response;
  if (!r || !Array.isArray(r.data)) return fail("eia_bad_shape");
  if (Number(r.total) !== r.data.length) return fail("eia_partial_answer");
  const out = new Map<string, number>();
  for (const row of r.data as Record<string, unknown>[]) {
    if (row.respondent !== "US48" || row.type !== "D" || row.timezone !== "Eastern") return fail("eia_wrong_series");
    if (row["value-units"] !== "megawatthours") return fail("eia_wrong_unit");
    const day = asText(row.period);
    if (!isDay(day)) return fail("eia_bad_day");
    const raw = asText(row.value);
    if (!/^\d+$/.test(raw)) return fail("eia_bad_value");
    const v = Number(raw);
    if (!(v > GRID_MIN_DAY && v < GRID_MAX_DAY)) return fail("eia_bad_value");
    if (out.has(day)) return fail("eia_duplicate_day");
    out.set(day, v);
  }
  return out;
}

/**
 * The Grid Monitor's answer: [{ data: [{ RESPONDENT_ID: "US48", TYPE_ID: "D", TIME_ZONE: "Eastern", FREQUENCY: "D",
 * VALUES: { DATES: ["2026-12-01", ...], DATA: [11624606.416, ...] } }], recordCount: 50, totalCount: 50 }]. Each day is
 * rounded to the whole megawatt hour, half up, as API v2 gives it, so both doors print the same week. A day the service
 * leaves null is left out, so its week stays open. Fails closed on another shape, another series, an answer that holds
 * fewer records than it counts, dates and values of different lengths, a day that is not a day, a value outside
 * (GRID_MIN_DAY, GRID_MAX_DAY), or a day given twice.
 */
export function parseGridMonitor(body: unknown): Map<string, number> {
  const top = Array.isArray(body) && body.length === 1 ? (body[0] as { data?: unknown; recordCount?: unknown; totalCount?: unknown }) : null;
  if (!top || !Array.isArray(top.data) || top.data.length !== 1) return fail("eia_bad_shape");
  if (Number(top.recordCount) !== Number(top.totalCount)) return fail("eia_partial_answer");
  const series = top.data[0] as Record<string, unknown> & { VALUES?: { DATES?: unknown; DATA?: unknown } };
  if (series.RESPONDENT_ID !== "US48" || series.TYPE_ID !== "D" || series.TIME_ZONE !== "Eastern" || series.FREQUENCY !== "D") return fail("eia_wrong_series");
  const dates = series.VALUES?.DATES;
  const data = series.VALUES?.DATA;
  if (!Array.isArray(dates) || !Array.isArray(data) || dates.length !== data.length) return fail("eia_bad_shape");
  if (Number(top.recordCount) !== dates.length) return fail("eia_partial_answer");
  const out = new Map<string, number>();
  dates.forEach((d, i) => {
    const day = String(d ?? "");
    if (!isDay(day)) fail("eia_bad_day");
    const raw = data[i];
    if (raw === null) return;
    if (typeof raw !== "number" || !Number.isFinite(raw)) fail("eia_bad_value");
    const v = Math.round(raw as number);
    if (!(v > GRID_MIN_DAY && v < GRID_MAX_DAY)) fail("eia_bad_value");
    if (out.has(day)) fail("eia_duplicate_day");
    out.set(day, v);
  });
  return out;
}

/**
 * Weekly averages, Sunday to Saturday, keyed by the Saturday: the seven days summed, divided by seven, in gigawatt
 * hours a day, rounded to the nearest whole gigawatt hour. Only a week with all seven days in prints.
 */
export function gridWeeks(days: ReadonlyMap<string, number>, saturdays: readonly string[]): Observation[] {
  const out: Observation[] = [];
  for (const sat of saturdays) {
    let sum = 0;
    let whole = true;
    for (let i = 6; i >= 0; i--) {
      const v = days.get(addDays(sat, -i));
      if (v === undefined) { whole = false; break; }
      sum += v;
    }
    if (whole) out.push({ period: sat, value: Math.round(sum / 7 / 1000) });
  }
  return out;
}

/**
 * $GRID. One request for every day from the window's first Sunday (or Jan 1 2019), every run, so revisions are kept.
 * Days run on Eastern time, so a week prints only once its Saturday has ended there: from 05:00 UTC on the Sunday
 * (EST; under EDT that is an hour after midnight). Days before Jan 1 2019 are dropped, so the first week is the one to
 * Jan 12 2019 whichever door answers. With a key, a refusal from API v2 falls back to the keyless door once.
 */
export const EASTERN_LAG_MS = 5 * 36e5;
export async function readGridWeekly(f: { from: string }, ctx: HumanCtx, key = process.env[EIA_KEY_ENV] ?? ""): Promise<Observation[]> {
  const keyed = Boolean(key.trim()) && key.trim().toUpperCase() !== "DEMO_KEY";
  const today = dayOf(ctx.now);
  const easternToday = dayOf(ctx.now - EASTERN_LAG_MS);
  const windowStart = dayOf(ctx.now - ctx.window * DAY);
  const from = f.from > windowStart ? f.from : windowStart;
  const firstSat = saturdayOf(from < GRID_FIRST_DAY ? GRID_FIRST_DAY : from);
  const start = addDays(firstSat, -6);
  const headers = { accept: "application/json", "user-agent": EIA_UA };
  const ask = async (url: string, parse: (b: unknown) => Map<string, number>) => {
    const res = await ctx.get(url, headers, { timeoutMs: 20_000 });
    if (res.status !== 200) fail(`eia_http_${res.status}`);
    let body: unknown;
    try { body = JSON.parse(res.text); } catch { return fail("eia_bad_json"); }
    return parse(body);
  };
  const keyless = () => ask(gridMonitorUrl(start, addDays(easternToday, -1)), parseGridMonitor);
  let days: Map<string, number>;
  if (!keyed) days = await keyless();
  else {
    try { days = await ask(gridUrl(start, key), parseGrid); } catch (e) {
      if (!String((e as Error)?.message).startsWith("eia_http_")) throw e;
      days = await keyless();
    }
  }
  for (const d of days.keys()) if (d < GRID_FIRST_DAY || d >= easternToday) days.delete(d);
  const newest = [...days.keys()].sort().pop();
  if (!newest || newest < addDays(today, -GRID_STALE_DAYS)) fail("eia_behind");
  const saturdays: string[] = [];
  for (let s = firstSat; s < easternToday; s = addDays(s, 7)) saturdays.push(s);
  const out = gridWeeks(days, saturdays);
  if (!out.length) fail("eia_no_week");
  return out;
}
