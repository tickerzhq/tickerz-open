/**
 * The second strange numbers batch (Dec 24 2026): electricity used by Denmark's telecom and IT companies
 * ($DKTECH), organ donor pledges in Malaysia ($PLEDGE), bear sightings in Japan ($BEARS) and passes at one counter on
 * Zurich's Bahnhofstrasse ($STROLL).
 *
 * Same shape as world.ts: pure parsers (exported for the tests) and readers that take an injected getter and return one
 * number per month, keyed YYYY-MM-01. Every parser fails closed: a file that does not look like the file the rule
 * describes throws, and the month stays open. When a month may print is stated in lean/DanishTech.lean, Pledge.lean, Bears.lean
 * and Stroll.lean and tied to this file by leanTraces.test.ts. docs/Source Contracts Strange Numbers 2 2026-12-24.md has each source's
 * terms and limits, and the candidates that were turned down.
 */
import { pdfPieces, pdfRows } from "../pdfText";
import { addDays, dayOf, type Observation } from "./fetchers";
import { newestClosedMonth } from "./fringe";
import type { HumanCtx } from "./human";
import { asText } from "../asText";
import { must } from "../must";

class TraceSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new TraceSourceError(code); };

const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
const nextMonth = (m: string) => monthOf(addDays(m, 32));
const daysIn = (m: string) => Math.round((Date.parse(`${nextMonth(m)}T00:00:00Z`) - Date.parse(`${m}T00:00:00Z`)) / 864e5);

/** The first month a read covers: the index's own start or its window's, whichever is later. */
function firstMonth(from: string, ctx: HumanCtx): string {
  const start = monthOf(dayOf(ctx.now - ctx.window * 864e5));
  return from > start ? from : start;
}

/** The months of `all` from the first one wanted to the newest over for at least `lagDays`, oldest first. */
function finished(all: Map<string, number>, from: string, ctx: HumanCtx, code: string, lagDays = 0): Observation[] {
  const since = firstMonth(from, ctx);
  const newest = newestClosedMonth(ctx.now, lagDays);
  const out = [...all].filter(([m]) => m >= since && m <= newest).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (!out.length) fail(`${code}_empty`);
  return out.map(([period, value]) => ({ period, value }));
}

/** The sum of a month's parts, or null when any is missing: never a smaller sum. */
export function wholeSum(parts: readonly (number | null)[]): number | null {
  let sum = 0;
  for (const p of parts) {
    if (p === null) return null;
    sum += p;
  }
  return parts.length ? sum : null;
}

async function text(ctx: HumanCtx, url: string, code: string): Promise<string> {
  const res = await ctx.get(url, {}, { timeoutMs: 25_000 });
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
 * The months an hourly source is asked for, as runs of months in a row: the newest `reread` every time, and up to
 * `backfill` older ones not on file yet, newest first.
 */
export function monthRuns(from: string, ctx: HumanCtx, reread: number, backfill: number): [string, string][] {
  const all: string[] = [];
  const thisMonth = monthOf(dayOf(ctx.now));
  for (let m = firstMonth(from, ctx); m < thisMonth; m = nextMonth(m)) all.push(m);
  const missing = all.slice(0, -reread).filter((m) => !ctx.have.has(m)).slice(-backfill);
  const runs: [string, string][] = [];
  for (const m of [...missing, ...all.slice(-reread)]) {
    const last = runs.at(-1);
    if (last && nextMonth(last[1]) === m) last[1] = m;
    else runs.push([m, m]);
  }
  return runs;
}

// ---------------------------------------------------------------------------------------------------------------
// $DKTECH: electricity used by Denmark's telecom and IT companies, from Energinet
// ---------------------------------------------------------------------------------------------------------------

export const ENERGINET_API = "https://api.energidataservice.dk/dataset/ConsumptionDK3619IndustryHour";
/** Statistics Denmark's groups JB (telecommunications) and JC (IT and information services), which Energinet joins. */
export const DKTECH_CODE = "JB_JC";
/** The least share of a month's hours that must be left, in tenths. Energinet has left out whole days, two in June 2026. */
export const DKTECH_MIN_TENTHS = 9;
/** Months asked for again on every run: Energinet may revise for up to six months. */
export const DKTECH_REREAD_MONTHS = 7;
/** Most months of history one run asks for beyond those (about 70 KB a month). */
export const HOURLY_BACKFILL_MONTHS = 36;

/** `end` is left out by the API's own rule, and both are Danish time. */
export const energinetUrl = (start: string, end: string) => `${ENERGINET_API}?${new URLSearchParams({
  start: `${start}T00:00`, end: `${end}T00:00`, filter: JSON.stringify({ DK36Code: [DKTECH_CODE] }),
  columns: "TimeUTC,TimeDK,DK36Code,Consumption_MWh", sort: "TimeUTC", limit: "0",
}).toString()}`;

export type HourSum = { sum: number; n: number };

/** Hours and watt hours by Danish day. Two rows for one hour, or a row of another group, fail the read. */
export function parseEnerginet(body: unknown): Map<string, HourSum> {
  const b = body as { total?: unknown; records?: unknown };
  if (!Array.isArray(b?.records) || b.total !== b.records.length) return fail("energinet_bad_shape");
  const seen = new Set<string>();
  const out = new Map<string, HourSum>();
  for (const r of b.records as Record<string, unknown>[]) {
    const [utc, dk, mwh] = [asText(r?.TimeUTC), asText(r?.TimeDK), r?.Consumption_MWh];
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:00:00$/.test(utc) || !/^\d{4}-\d{2}-\d{2}T\d{2}:00:00$/.test(dk) || r?.DK36Code !== DKTECH_CODE) return fail("energinet_bad_row");
    if (seen.has(utc)) return fail("energinet_two_rows_in_an_hour");
    seen.add(utc);
    // An hour with no figure is an hour left out.
    if (mwh === null || mwh === undefined) continue;
    if (typeof mwh !== "number" || !(mwh > 0) || mwh >= 10_000) return fail("energinet_bad_value");
    const cur = out.get(dk.slice(0, 10)) ?? { sum: 0, n: 0 };
    out.set(dk.slice(0, 10), { sum: cur.sum + Math.round(mwh * 1e6), n: cur.n + 1 });
  }
  return out;
}

/**
 * The days of a month that are not broken. A day is broken, and counts as missing, when its average is under half or
 * over twice the median of the month's daily averages. The group runs day and night, so no working day comes near
 * either line: the furthest whole day from Jan 2021 to Nov 2026 is at 0.72 (Jul 23 2023), and it stays in.
 */
export function soundDays(days: readonly HourSum[]): HourSum[] {
  const mean = (d: HourSum) => Math.round(d.sum / d.n);
  const xs = days.map(mean).sort((a, b) => a - b);
  // Twice the median, so an even number of days needs no half.
  const twice = xs.length ? must(xs[(xs.length - 1) >> 1]) + must(xs[xs.length >> 1]) : 0;
  return days.filter((d) => 4 * mean(d) >= twice && mean(d) <= twice);
}

/** Average megawatts over the hours of a month's sound days, to one decimal; null when too few hours are left. */
export function averageMegawatts(month: string, days: readonly HourSum[]): number | null {
  const kept = soundDays(days);
  const n = kept.reduce((s, d) => s + d.n, 0);
  if (n === 0 || 10 * n < DKTECH_MIN_TENTHS * 24 * daysIn(month)) return null;
  return Math.round(kept.reduce((s, d) => s + d.sum, 0) / (1e5 * n)) / 10;
}

export async function readDanishTech(f: { from: string; lagDays: number }, ctx: HumanCtx): Promise<Observation[]> {
  // One request, from the oldest month wanted up to today. Energinet allows about one per dataset in five minutes, so a
  // second is refused with a 429: asking for old and new months apart failed every read from Dec 25 2026. Reading up to
  // today shows, by a row in a later month, that a month has been filled past its end.
  const start = monthRuns(f.from, ctx, DKTECH_REREAD_MONTHS, HOURLY_BACKFILL_MONTHS)[0]?.[0] ?? fail("energinet_empty");
  const days = parseEnerginet(parseJson(await text(ctx, energinetUrl(start, addDays(dayOf(ctx.now), 1)), "energinet"), "energinet"));
  const newest = monthOf([...days.keys()].sort().pop() ?? fail("energinet_empty"));
  const byMonth = new Map<string, HourSum[]>();
  for (const [d, h] of days) byMonth.set(monthOf(d), [...(byMonth.get(monthOf(d)) ?? []), h]);
  const out = new Map<string, number>();
  for (const [m, hs] of byMonth) {
    const v = m < newest ? averageMegawatts(m, hs) : null;
    if (v !== null) out.set(m, v);
  }
  return finished(out, f.from, ctx, "energinet", f.lagDays);
}

// ---------------------------------------------------------------------------------------------------------------
// $PLEDGE: organ donor pledges in Malaysia, from the National Transplant Resource Centre on data.gov.my
// ---------------------------------------------------------------------------------------------------------------

export const MY_PLEDGES_CSV = "https://storage.data.gov.my/healthcare/organ_pledges.csv";

/** The file is "date,pledges", one row a day. From `from` on, a day of 0 is a broken day, not a quiet one, and fails the read: the least since October 2022 is 11. */
export function parsePledges(csv: string, from: string): Map<string, number> {
  const [head, ...rows] = csv.trim().split(/\r?\n/);
  if (head !== "date,pledges") return fail("my_pledges_bad_header");
  const out = new Map<string, number>();
  for (const row of rows) {
    const p = /^(\d{4}-\d{2}-\d{2}),(\d+)$/.exec(row);
    if (!p) return fail("my_pledges_bad_row");
    const day = must(p[1]);
    if (out.has(day)) return fail("my_pledges_two_rows_in_a_day");
    if (day >= from && Number(p[2]) === 0) return fail("my_pledges_day_of_zero");
    out.set(day, Number(p[2]));
  }
  return out;
}

/** Each month's pledges, for months with every day in the file. */
export function pledgeMonths(days: Map<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of new Set([...days.keys()].map(monthOf))) {
    const v = wholeSum(Array.from({ length: daysIn(m) }, (_, i) => days.get(addDays(m, i)) ?? null));
    if (v !== null) out.set(m, v);
  }
  return out;
}

export async function readPledges(f: { from: string; lagDays: number }, ctx: HumanCtx): Promise<Observation[]> {
  return finished(pledgeMonths(parsePledges(await text(ctx, MY_PLEDGES_CSV, "my_pledges"), f.from)), f.from, ctx, "my_pledges", f.lagDays);
}

// ---------------------------------------------------------------------------------------------------------------
// $BEARS: bear sightings reported in Japan, from the Ministry of the Environment's PDF
// ---------------------------------------------------------------------------------------------------------------

export const JP_BEARS_PDF = "https://www.env.go.jp/nature/choju/effort/effort12/syutubotu.pdf";
/** The table runs April to March, five fiscal years side by side under each month, then five yearly totals. */
const JP_YEARS = 5;
const JP_MONTHS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3];

/** The prefectures in the table: 47, less the eight of Kyushu and Okinawa, which have no bears. */
export const JP_PREFECTURES = 39;

/** Full width letters and digits, which the ministry mixes with plain ones, as plain ones. */
const plain = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");
/** A cell's count, or null for a dash: a prefecture that gives no figure. */
const jpCount = (s: string): number | null => {
  if (/^[-‐-―−]$/.test(s)) return null;
  return /^\d{1,3}(,\d{3})*$|^\d+$/.test(s) ? Number(s.replace(/,/g, "")) : fail("jp_bears_bad_count");
};

/** One prefecture's row: a count, a dash (null) or nothing at all (undefined) by year and month, and its yearly totals. */
type BearRow = { months: (number | null | undefined)[][]; totals: number[] };

/** Only the newest fiscal year's months still to come can be blank, so a row's length says how many of them it has. */
function bearRow(cells: readonly string[]): BearRow {
  const blank = JP_YEARS * (JP_MONTHS.length + 1) - (cells.length - 1);
  if (blank < 0 || blank > JP_MONTHS.length) return fail("jp_bears_bad_row");
  const filled = JP_MONTHS.length - blank;
  const months: (number | null | undefined)[][] = Array.from({ length: JP_YEARS }, () => []);
  let at = 1;
  for (let k = 0; k < JP_MONTHS.length; k++) {
    for (let y = 0; y < JP_YEARS; y++) must(months[y]).push(y === JP_YEARS - 1 && k >= filled ? undefined : jpCount(must(cells[at++])));
  }
  const totals = cells.slice(at).map((c) => jpCount(c) ?? 0);
  if (months.some((ms, y) => ms.reduce<number>((s, v) => s + (v ?? 0), 0) !== totals[y])) return fail("jp_bears_months_do_not_add_up");
  return { months, totals };
}

/**
 * Whether a month prints: its national figure when that is above 0, every prefecture that reports has a figure for it
 * and those figures add up to it; null otherwise. `parts` holds null for a prefecture whose figure is not in yet, and 0
 * for one that gives none all year.
 */
export function bearMonth(national: number, parts: readonly (number | null)[]): number | null {
  return national > 0 && wholeSum(parts) === national ? national : null;
}

/**
 * National sightings by month. The file is read only when it adds up: each row's months make its yearly totals, and the
 * prefectures' yearly totals make the national ones. A month still to come stands at 0 in the national row. A month
 * that only some prefectures have filled is not read, and neither is any after it.
 */
export function parseBears(rows: readonly { cells: readonly { text: string }[] }[]): Map<string, number> {
  const cells = rows.map((r) => r.cells.map((c) => plain(c.text)));
  const width = (JP_MONTHS.length + 1) * JP_YEARS;
  const heads = cells.filter((r) => r.length === width && r.every((c) => /^R\d{2}$/.test(c)));
  if (heads.length !== 1) return fail("jp_bears_no_header");
  const years = must(heads[0]).slice(0, JP_YEARS).map((c) => 2018 + Number(c.slice(1)));
  if (must(heads[0]).some((c, i) => 2018 + Number(c.slice(1)) !== years[i % JP_YEARS]) || years.some((y, i) => i > 0 && y !== must(years[i - 1]) + 1)) return fail("jp_bears_bad_years");
  const monthHeads = cells.filter((r) => r.length === JP_MONTHS.length + 1 && r.at(-1) === "合計");
  if (monthHeads.length !== 1 || must(monthHeads[0]).slice(0, -1).some((c, i) => c !== `${JP_MONTHS[i]}月`)) return fail("jp_bears_bad_months");
  const totals = cells.filter((r) => r[0] === "計");
  if (totals.length !== 1 || must(totals[0]).length !== width + 1) return fail("jp_bears_no_total_row");
  const national = bearRow(must(totals[0]));
  const prefectures = cells.filter((r) => r !== totals[0] && r.length > width - JP_MONTHS.length && !/^R?\d/.test(must(r[0]))).map(bearRow);
  if (prefectures.length !== JP_PREFECTURES) return fail("jp_bears_prefectures_missing");
  // A prefecture reports in a fiscal year when it gives any figure in it, or, in the newest, in the year before.
  const gives = (p: BearRow, y: number) => must(p.months[y]).some((v) => typeof v === "number");
  const reports = (p: BearRow, y: number) => gives(p, y) || (y === JP_YEARS - 1 && gives(p, y - 1));
  const out = new Map<string, number>();
  years.forEach((year, y) => {
    if (prefectures.reduce((s, p) => s + must(p.totals[y]), 0) !== national.totals[y]) return fail("jp_bears_prefectures_do_not_add_up");
    let open = true;
    JP_MONTHS.forEach((month, k) => {
      const all = must(national.months[y])[k] ?? 0;
      const v = open ? bearMonth(all, prefectures.map((p) => must(p.months[y])[k] ?? (reports(p, y) || must(p.months[y])[k] === undefined ? null : 0))) : null;
      if (v !== null) out.set(`${month < 4 ? year + 1 : year}-${String(month).padStart(2, "0")}-01`, v);
      else if (y < JP_YEARS - 1) return fail("jp_bears_month_not_whole");
      else open = false;
    });
  });
  return out;
}

export async function readBears(f: { from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const res = await ctx.bytes(JP_BEARS_PDF, { timeoutMs: 25_000 });
  if (res.status !== 200) fail(`jp_bears_http_${res.status}`);
  return finished(parseBears(pdfRows(pdfPieces(res.bytes))), f.from, ctx, "jp_bears");
}

// ---------------------------------------------------------------------------------------------------------------
// $STROLL: passes at the middle counter on Zurich's Bahnhofstrasse, from the City of Zurich
// ---------------------------------------------------------------------------------------------------------------

export const ZURICH_SQL_API = "https://data.stadt-zuerich.ch/api/3/action/datastore_search_sql";
export const ZURICH_COUNTS = "ec1fc740-8e54-4116-aab7-3394575b4666";
/** Bahnhofstrasse (Mitte). The contract says why the other three counters are left out. */
export const ZURICH_LOCATION = "329";
/**
 * The counter writes 0 while it is down. From this hour to midnight the street is never empty (the least of any such
 * hour since April 2022 is 39), so a 0 there is a counter that stopped, and its month does not print.
 */
export const ZURICH_WALK_FROM = 6;
export const ZURICH_REREAD_MONTHS = 2;
/** The portal's own limit on the rows of one answer. */
const ZURICH_ROW_CAP = 32_000;

const ZURICH_CLOCK = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
const zurichHour = (ms: number) => {
  const p = Object.fromEntries(ZURICH_CLOCK.formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}`;
};
/** The moment a month starts in Zurich, one or two hours before it does in UTC. */
export function zurichMonthStart(month: string): number {
  const utc = Date.parse(`${month}T00:00:00Z`);
  for (const h of [1, 2]) if (zurichHour(utc - h * 36e5) === `${month}T00`) return utc - h * 36e5;
  return fail("zurich_no_midnight");
}
const stamp = (ms: number) => `${new Date(ms).toISOString().slice(0, 19)}Z`;

export const zurichUrl = (from: number, to: number) => `${ZURICH_SQL_API}?${new URLSearchParams({
  sql: `SELECT timestamp, pedestrians_count, unverified FROM "${ZURICH_COUNTS}" WHERE location_id = '${ZURICH_LOCATION}' AND timestamp >= '${stamp(from)}' AND timestamp < '${stamp(to)}' ORDER BY timestamp`,
}).toString()}`;

/** One hour at the counter. `verified` is the city's own mark: its newest hours stand unverified for some hours. */
export type CounterHour = { passes: number; verified: boolean };

/** Hours keyed by the moment each starts. Two rows for one hour fail the read. */
export function parseZurich(body: unknown): Map<number, CounterHour> {
  const b = body as { success?: unknown; result?: { records?: unknown } };
  if (b?.success !== true || !Array.isArray(b.result?.records)) return fail("zurich_bad_shape");
  if (b.result.records.length >= ZURICH_ROW_CAP) return fail("zurich_cut_off");
  const out = new Map<number, CounterHour>();
  for (const r of b.result.records as Record<string, unknown>[]) {
    const [t, n, u] = [asText(r?.timestamp), asText(r?.pedestrians_count), r?.unverified];
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:00:00Z$/.test(t) || (u !== "True" && u !== "False")) return fail("zurich_bad_row");
    // An hour with no figure leaves its month short.
    if (n === "") continue;
    if (!/^\d+$/.test(n)) return fail("zurich_bad_value");
    if (out.has(Date.parse(t))) return fail("zurich_two_rows_in_an_hour");
    out.set(Date.parse(t), { passes: Number(n), verified: u === "False" });
  }
  return out;
}

/** A Zurich month's passes: every hour on file and verified, and none from 6:00 to midnight at 0. Null otherwise. */
export function zurichMonth(hours: ReadonlyMap<number, CounterHour>, month: string): number | null {
  const parts: (number | null)[] = [];
  const end = zurichMonthStart(nextMonth(month));
  for (let t = zurichMonthStart(month); t < end; t += 36e5) {
    const h = hours.get(t);
    const stopped = h?.passes === 0 && Number(zurichHour(t).slice(11)) >= ZURICH_WALK_FROM;
    parts.push(h?.verified && !stopped ? h.passes : null);
  }
  return wholeSum(parts);
}

export async function readZurichPasses(f: { from: string; lagDays: number }, ctx: HumanCtx): Promise<Observation[]> {
  const out = new Map<string, number>();
  for (const [a, b] of monthRuns(f.from, ctx, ZURICH_REREAD_MONTHS, HOURLY_BACKFILL_MONTHS)) {
    const hours = parseZurich(parseJson(await text(ctx, zurichUrl(zurichMonthStart(a), zurichMonthStart(nextMonth(b))), "zurich"), "zurich"));
    for (let m = a; m <= b; m = nextMonth(m)) {
      const v = zurichMonth(hours, m);
      if (v !== null) out.set(m, v);
    }
  }
  return finished(out, f.from, ctx, "zurich", f.lagDays);
}
