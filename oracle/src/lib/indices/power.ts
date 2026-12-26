/**
 * The power batch (Dec 7 2026): two numbers on electricity where data centers are being built, from the grid
 * operators' own public files. $MWH, the day-ahead wholesale price at three hubs (ERCOT North and Houston in Texas,
 * CAISO NP15 in Northern California), and $QUEUE, how long projects waiting to connect to the Texas grid have waited.
 * The rules, the terms and the live checks are in docs/Source Contracts Fringe Indexes 2026-11-12.md, the power batch.
 *
 * Same shape as federal.ts: pure parsers (exported for the tests) and readers that take injected getters and return
 * one number per period. Nothing here writes. Every parser fails closed: a file that does not look like the one the
 * rule describes throws, and the period stays open.
 */
import { unzip, excelSerialToDay, readXlsx, type XlsxCell } from "../xlsxLite";
import { addDays, dayOf, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";
import { asText } from "../asText";
import { must } from "../must";

class PowerSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new PowerSourceError(code); };

const DAY = 864e5;
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

/** The nth Sunday (1 = first) of a month, as YYYY-MM-DD. */
function nthSunday(year: number, month: number, n: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return new Date(Date.UTC(year, month - 1, 1 + ((7 - first) % 7) + 7 * (n - 1))).toISOString().slice(0, 10);
}

/**
 * Hours in a delivery day in Texas and California, which keep US daylight time: 23 on the second Sunday of March, 25 on
 * the first Sunday of November, 24 on every other day. A day with any other count of hourly prices is incomplete and
 * fails closed, so it is never averaged over the hours that are there (Codex's finding on #1538).
 */
export function hoursIn(day: string): number {
  const year = Number(day.slice(0, 4));
  if (day === nthSunday(year, 3, 2)) return 23;
  if (day === nthSunday(year, 11, 1)) return 25;
  return 24;
}

// ---------------------------------------------------------------------------------------------------------------
// ERCOT's public report list (MIS), shared by both indexes
// ---------------------------------------------------------------------------------------------------------------

export const ERCOT_LIST = (reportTypeId: number) => `https://www.ercot.com/misapp/servlets/IceDocListJsonWS?reportTypeId=${reportTypeId}`;
export const ERCOT_DOWNLOAD = (docId: string) => `https://www.ercot.com/misdownload/servlets/mirDownload?doclookupId=${docId}`;

export type ErcotDoc = { id: string; name: string; constructed: string; published: string };

/** ERCOT's list answer: { ListDocsByRptTypeRes: { DocumentList: [{ Document: {...} }] } }. Fails on any other shape. */
export function parseErcotList(body: unknown): ErcotDoc[] {
  const list = (body as { ListDocsByRptTypeRes?: { DocumentList?: unknown } } | null)?.ListDocsByRptTypeRes?.DocumentList;
  if (!Array.isArray(list)) return fail("ercot_bad_list");
  return list.map((x) => {
    const d = (x as { Document?: Record<string, unknown> })?.Document;
    const id = asText(d?.DocID);
    const name = asText(d?.FriendlyName);
    const constructed = asText(d?.ConstructedName);
    const published = asText(d?.PublishDate);
    if (!/^\d+$/.test(id) || !name || !constructed || !/^\d{4}-\d{2}-\d{2}T/.test(published)) return fail("ercot_bad_list");
    return { id, name, constructed, published };
  });
}

async function ercotList(ctx: HumanCtx, reportTypeId: number): Promise<ErcotDoc[]> {
  const res = await ctx.get(ERCOT_LIST(reportTypeId), { accept: "application/json" }, { timeoutMs: 15_000 });
  if (res.status !== 200) fail(`ercot_http_${res.status}`);
  let body: unknown;
  try {
    body = JSON.parse(res.text);
  } catch {
    return fail("ercot_bad_json");
  }
  return parseErcotList(body);
}

async function download(ctx: HumanCtx, url: string, code: string): Promise<Uint8Array> {
  const res = await ctx.bytes(url, { timeoutMs: 20_000 });
  if (res.status !== 200) fail(`${code}_http_${res.status}`);
  return res.bytes;
}

// ---------------------------------------------------------------------------------------------------------------
// $MWH: the day-ahead price at three hubs, the simple mean of the three hub daily means
// ---------------------------------------------------------------------------------------------------------------

/** ERCOT report 12331, DAM Settlement Point Prices: one zipped CSV per delivery day, posted about 12:30 CT the day before. */
export const ERCOT_DAM_REPORT = 12331;
/** CAISO OASIS, the day-ahead LMP report, read as a zipped CSV (resultformat=6). */
export const OASIS_API = "https://oasis.caiso.com/oasisapi/SingleZip";
/** ERCOT keeps about 31 days of the daily file; older days are not read. */
export const MWH_DAYS_PER_RUN = 10;
/** OASIS caps a query's date range; one query covers at most this many delivery days. */
export const OASIS_MAX_DAYS = 28;
/** A list whose newest delivery day is this many days before today has stopped. */
export const MWH_STALE_DAYS = 3;
/** No hub hour on record comes near ERCOT's $5,000 offer cap times two; a cell past this is a misread. */
export const MWH_MAX_PRICE = 10_000;

/** A delivery day's hourly prices at one hub: 24 hours, 23 or 25 on the day the clocks change. */
export type HubDay = Map<string, number>;

const usDay = (s: string) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s.trim());
  const d = m ? `${m[3]}-${m[1]}-${m[2]}` : "";
  return isDay(d) ? d : null;
};

function price(s: string, code: string): number {
  const t = s.trim();
  if (!/^-?\d+(\.\d+)?$/.test(t)) return fail(code);
  const n = Number(t);
  if (!(Math.abs(n) < MWH_MAX_PRICE)) return fail(code);
  return n;
}

/** The delivery day an ERCOT DAM file is for: the day after the date in its name, which is the day it was posted. */
export function ercotDeliveryDay(doc: ErcotDoc): string | null {
  const m = /^cdr\.00012331\.\d+\.(\d{4})(\d{2})(\d{2})\.\d+\.DAMSPNP4190_csv\.zip$/.exec(doc.constructed);
  if (!m || !doc.name.endsWith("_csv")) return null;
  const posted = `${m[1]}-${m[2]}-${m[3]}`;
  return isDay(posted) ? addDays(posted, 1) : null;
}

/**
 * One ERCOT DAM CSV: DeliveryDate,HourEnding,SettlementPoint,SettlementPointPrice,DSTFlag. Keeps the hubs asked for,
 * keyed by hour ending and DST flag (the repeated hour on the day the clocks go back is flagged Y). Fails on another
 * header, a row for another day, an hour twice, a price that is not a number, or a hub with other than 23 to 25 hours.
 */
export function parseErcotDam(csv: string, day: string, hubs: readonly string[]): Map<string, HubDay> {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim());
  if (lines[0]?.trim() !== "DeliveryDate,HourEnding,SettlementPoint,SettlementPointPrice,DSTFlag") return fail("ercot_bad_header");
  const out = new Map<string, HubDay>(hubs.map((h) => [h, new Map()]));
  for (const line of lines.slice(1)) {
    const c = line.split(",");
    if (c.length !== 5) return fail("ercot_bad_row");
    const hub = out.get(must(c[2]).trim());
    if (!hub) continue;
    if (usDay(must(c[0])) !== day) return fail("ercot_wrong_day");
    if (!/^(0[1-9]|1\d|2[0-4]):00$/.test(must(c[1]).trim()) || !/^[YN]$/.test(must(c[4]).trim())) return fail("ercot_bad_hour");
    const key = `${must(c[1]).trim()}${must(c[4]).trim()}`;
    if (hub.has(key)) return fail("ercot_duplicate_hour");
    hub.set(key, price(must(c[3]), "ercot_bad_price"));
  }
  for (const h of out.values()) if (h.size !== hoursIn(day)) return fail("ercot_hours");
  return out;
}

/** The one CSV inside a zip, or a failure naming what came instead (OASIS answers an error as a zipped XML file). */
export function csvInZip(zip: Uint8Array, code: string): string {
  let files: Map<string, () => Buffer>;
  try {
    files = unzip(zip);
  } catch {
    return fail(`${code}_bad_zip`);
  }
  const csv = [...files.keys()].filter((n) => /\.csv$/i.test(n));
  if (csv.length !== 1) return fail(`${code}_no_csv`);
  return files.get(must(csv[0]))!().toString("utf8");
}

/** The OASIS query for the day-ahead LMP at one node over operating days `first` to `last`, both included. */
export function oasisUrl(node: string, first: string, last: string): string {
  // An operating day is Pacific time: it starts at 08:00 UTC (07:00 in summer), so this covers every hour of both ends.
  const stamp = (d: string, hh: string) => `${d.replace(/-/g, "")}T${hh}:00-0000`;
  const p = new URLSearchParams({
    queryname: "PRC_LMP", market_run_id: "DAM", node, startdatetime: stamp(first, "07"), enddatetime: stamp(addDays(last, 1), "08"), version: "1", resultformat: "6",
  });
  return `${OASIS_API}?${p.toString()}`;
}

/**
 * The OASIS PRC_LMP CSV: rows of LMP_TYPE LMP (the full price; MCE, MCC, MCL and MGHG are its parts) at `node`, by
 * operating day (OPR_DT) and hour (OPR_HR, 1 to 25), for the operating days `first` to `last` (the query's edges
 * reach an hour into the days either side, which are left out). A day in range must have 23 to 25 hours; an hour
 * twice fails.
 */
export function parseOasisLmp(csv: string, node: string, first: string, last: string): Map<string, HubDay> {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim());
  const head = (lines[0] ?? "").split(",");
  const col = (name: string) => head.indexOf(name);
  const dt = col("OPR_DT"), hr = col("OPR_HR"), nd = col("NODE"), run = col("MARKET_RUN_ID"), type = col("LMP_TYPE"), mw = col("MW");
  if ([dt, hr, nd, run, type, mw].some((i) => i < 0)) return fail("caiso_bad_header");
  const out = new Map<string, HubDay>();
  for (const line of lines.slice(1)) {
    const c = line.split(",");
    if (c.length !== head.length) return fail("caiso_bad_row");
    if (c[nd] !== node || c[type] !== "LMP") continue;
    if (c[run] !== "DAM") return fail("caiso_bad_market");
    const d = must(c[dt]), h = must(c[hr]);
    if (!isDay(d) || !/^([1-9]|1\d|2[0-5])$/.test(h)) return fail("caiso_bad_hour");
    if (d < first || d > last) continue;
    const day = out.get(d) ?? new Map<string, number>();
    if (day.has(h)) return fail("caiso_duplicate_hour");
    day.set(h, price(must(c[mw]), "caiso_bad_price"));
    out.set(d, day);
  }
  for (const [d, h] of out) if (h.size !== hoursIn(d)) return fail("caiso_hours");
  return out;
}

const mean = (h: HubDay) => [...h.values()].reduce((a, b) => a + b, 0) / h.size;
/** To the cent, half away from zero. */
export const toCents = (x: number) => Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-9) / 100;

/**
 * The day's level: each hub's mean of its hourly prices, then the simple mean of the hub means, to the cent. Null
 * when any hub is missing: the day is held, never averaged over fewer hubs.
 */
export function mwhLevel(hubDays: readonly (HubDay | undefined)[]): number | null {
  if (!hubDays.length || hubDays.some((h) => !h || !h.size)) return null;
  return toCents(hubDays.reduce((s, h) => s + mean(h!), 0) / hubDays.length);
}

/**
 * $MWH. One list request to ERCOT, one OASIS query for the days wanted, then the ERCOT files one at a time. Days
 * wanted: delivery days before today (UTC) in the window that are not on file, newest first, MWH_DAYS_PER_RUN at most,
 * within OASIS_MAX_DAYS of the newest. A day prints only with all three hubs in.
 */
export async function readDamHubs(f: { ercot: readonly string[]; caiso: string }, ctx: HumanCtx): Promise<Observation[]> {
  const today = dayOf(ctx.now);
  const windowStart = dayOf(ctx.now - ctx.window * DAY);
  const byDay = new Map<string, ErcotDoc>();
  for (const doc of await ercotList(ctx, ERCOT_DAM_REPORT)) {
    const day = ercotDeliveryDay(doc);
    if (!day) continue;
    const had = byDay.get(day);
    // A file posted again for the same day (a correction) replaces the first.
    if (!had || doc.published > had.published) byDay.set(day, doc);
  }
  const newest = [...byDay.keys()].sort().pop();
  if (!newest || newest < addDays(today, -MWH_STALE_DAYS)) fail("ercot_behind");

  const candidates = [...byDay.keys()].filter((d) => d < today && d >= windowStart && !ctx.have.has(d)).sort().reverse();
  const wanted = candidates.slice(0, MWH_DAYS_PER_RUN).filter((d, _, all) => d > addDays(must(all[0]), -OASIS_MAX_DAYS));
  if (!wanted.length) return [];

  const oldest = must(wanted[wanted.length - 1]), newestWanted = must(wanted[0]);
  const oasis = await ctx.bytes(oasisUrl(f.caiso, oldest, newestWanted), { timeoutMs: 20_000 });
  if (oasis.status !== 200) fail(`caiso_http_${oasis.status}`);
  const caiso = parseOasisLmp(csvInZip(oasis.bytes, "caiso"), f.caiso, oldest, newestWanted);

  const out: Observation[] = [];
  // One file at a time, oldest first, so the history fills in order.
  for (const day of [...wanted].reverse()) {
    const csv = csvInZip(await download(ctx, ERCOT_DOWNLOAD(byDay.get(day)!.id), "ercot"), "ercot");
    const ercot = parseErcotDam(csv, day, f.ercot);
    const value = mwhLevel([...f.ercot.map((h) => ercot.get(h)), caiso.get(day)]);
    if (value != null) out.push({ period: day, value });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// $QUEUE: the median wait of large generation projects still waiting to connect to ERCOT's grid
// ---------------------------------------------------------------------------------------------------------------

/** ERCOT report 15933: the monthly Generator Interconnection Status (GIS) report, one workbook a month. */
export const ERCOT_GIS_REPORT = 15933;
export const GIS_SHEET = "Project Details - Large Gen";
/** The newest month is read again on every run (a corrected report replaces it); older missing months, this many a run. */
export const QUEUE_MONTHS_PER_RUN = 3;
/** A month already on file is read again while its newest report is this many days old: how a correction reaches the record. */
export const QUEUE_RECHECK_DAYS = 7;
/** A report with fewer projects than this is not the whole list. */
export const QUEUE_MIN_PROJECTS = 200;
/** A waiting project with no screening start date is left out; more than this share left out fails the month. */
export const QUEUE_MAX_UNDATED = 0.1;

const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const monthIndex = (s: string) => MONTH_NAMES.indexOf(s.slice(0, 3).toLowerCase());

/** The month a GIS report file is for, from its name (GIS_Report_November2026, GIS_Report_June_2023_Corrected). */
export function gisMonth(doc: ErcotDoc): string | null {
  const m = /^GIS_Report_([A-Za-z]+)_?(\d{4})(_Corrected)?$/.exec(doc.name);
  if (!m || !/\.xlsx$/i.test(doc.constructed)) return null;
  const i = monthIndex(must(m[1]));
  return i < 0 ? null : `${m[2]}-${String(i + 1).padStart(2, "0")}-01`;
}

const text = (v: XlsxCell | undefined) => (v == null ? "" : String(v).trim());

export type QueueMonth = { asOf: string; projects: number; waiting: number; dated: number; median: number; mw: number };

/**
 * One GIS workbook. The as-of date is the end of the "GIM Activity: Nov 01, 2026 to Nov 30, 2026" line on its
 * Contents sheet. On the large generation sheet, the header row starts with INR and names the columns; a project is a
 * row whose INR is an interconnection request number (26INR0001). Waiting: Approved for Energization is blank. Its
 * wait: the as-of date minus Screening Study Started, in whole days; a blank date or ERCOT's 1-1-1900 placeholder
 * leaves the project out. The median of the waits, the mean of the middle two rounded half up when the count is even.
 */
export function parseGisReport(file: Uint8Array): QueueMonth {
  let sheets: ReturnType<typeof readXlsx>;
  try {
    sheets = readXlsx(file);
  } catch {
    return fail("gis_bad_workbook");
  }
  const contents = sheets.find((s) => s.name === "Contents");
  const line = contents?.rows.flatMap((r) => Object.values(r.cells).map(text)).find((t) => /^GIM Activity:/i.test(t)) ?? "";
  const m = /to\s+([A-Za-z]{3})[a-z]*\s+(\d{1,2}),\s+(\d{4})\s*$/.exec(line);
  const asOf = m && monthIndex(must(m[1])) >= 0 ? `${m[3]}-${String(monthIndex(must(m[1])) + 1).padStart(2, "0")}-${must(m[2]).padStart(2, "0")}` : "";
  if (!isDay(asOf)) return fail("gis_no_as_of");

  const sheet = sheets.find((s) => s.name === GIS_SHEET);
  if (!sheet) return fail("gis_no_sheet");
  const head = sheet.rows.find((r) => text(r.cells.A) === "INR");
  if (!head) return fail("gis_no_header");
  const colOf = (name: string) => {
    const cols = Object.entries(head.cells).filter(([, v]) => text(v) === name).map(([c]) => c);
    return cols.length === 1 ? must(cols[0]) : fail("gis_no_column");
  };
  const start = colOf("Screening Study Started"), energized = colOf("Approved for Energization"), mwCol = colOf("Capacity (MW)");

  const waits: number[] = [];
  let projects = 0;
  let waiting = 0;
  let mw = 0;
  for (const row of sheet.rows) {
    if (row.r <= head.r || !/^\d{2}INR\d{4}/i.test(text(row.cells.A))) continue;
    projects++;
    if (text(row.cells[energized]) !== "") continue;
    waiting++;
    const cap = row.cells[mwCol];
    if (typeof cap === "number") mw += cap;
    const raw = row.cells[start];
    if (text(raw) === "") continue;
    if (typeof raw !== "number") return fail("gis_bad_date");
    // excelSerialToDay answers null for the 1-1-1900 placeholder (serial 1 or 2): no actual date.
    const day = excelSerialToDay(raw);
    if (!day) {
      if (raw > 3) return fail("gis_bad_date");
      continue;
    }
    const wait = Math.round((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / DAY);
    if (wait < 0) return fail("gis_start_after_report");
    waits.push(wait);
  }
  if (projects < QUEUE_MIN_PROJECTS) return fail("gis_too_few_projects");
  if (!waits.length || (waiting - waits.length) / waiting > QUEUE_MAX_UNDATED) return fail("gis_undated");
  waits.sort((a, b) => a - b);
  const mid = waits.length >> 1;
  const median = waits.length % 2 ? must(waits[mid]) : Math.round((must(waits[mid - 1]) + must(waits[mid])) / 2);
  return { asOf, projects, waiting, dated: waits.length, median, mw: Math.round(mw * 10) / 10 };
}

/**
 * $QUEUE. One list request, then the workbooks one at a time: the newest month every run, any month on file whose
 * newest report is under QUEUE_RECHECK_DAYS old (a correction), and up to QUEUE_MONTHS_PER_RUN older months in the window
 * not yet on file, newest first. A month is keyed by the first of the
 * month the report is for, and its as-of date must fall in that month.
 */
export async function readGisQueue(f: { from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const windowStart = dayOf(ctx.now - ctx.window * DAY);
  const byMonth = new Map<string, ErcotDoc>();
  for (const doc of await ercotList(ctx, ERCOT_GIS_REPORT)) {
    const month = gisMonth(doc);
    if (!month) continue;
    const had = byMonth.get(month);
    if (!had || doc.published > had.published) byMonth.set(month, doc);
  }
  const months = [...byMonth.keys()].filter((p) => p >= f.from && p >= windowStart.slice(0, 7) + "-01").sort().reverse();
  if (!months.length) return fail("gis_no_report");
  // A correction is a new file for a month already printed: reread any month whose newest file is that recent, so the
  // record keeps the corrected number beside the first.
  const fresh = (p: string) => ctx.now - Date.parse(byMonth.get(p)!.published) < QUEUE_RECHECK_DAYS * DAY;
  const older = months.slice(1);
  const wanted = [
    must(months[0]),
    ...older.filter((p) => ctx.have.has(p) && fresh(p)),
    ...older.filter((p) => !ctx.have.has(p)).slice(0, QUEUE_MONTHS_PER_RUN),
  ];
  const out: Observation[] = [];
  for (const month of wanted.reverse()) {
    const q = parseGisReport(await download(ctx, ERCOT_DOWNLOAD(byMonth.get(month)!.id), "gis"));
    if (q.asOf.slice(0, 7) !== month.slice(0, 7)) fail("gis_month_mismatch");
    out.push({ period: month, value: q.median });
  }
  return out;
}
