/**
 * What a car's fuel costs (Dec 29 2026), three official weekly averages. $GALLON is a gallon of regular gasoline in the
 * United States, from the US Energy Information Administration. $LITRE is a litre of SP95-E10 petrol in mainland
 * France, from the French ecology ministry's energy and climate directorate (DGEC). $BENZINA is a litre of petrol at a
 * self-service pump in Italy, from the Italian energy ministry (MASE).
 *
 * Same shape as energy.ts: pure parsers (exported for the tests) and readers that take an injected getter and return
 * one number per week, keyed by the day the price is for: a Monday for EIA, a Friday for the DGEC. MASE averages a
 * whole week, Monday to Sunday, keyed by its Sunday. Nothing here
 * writes. The parsers fail closed: a page or a workbook that does not look like the one the rule describes throws,
 * and the week stays open. The source contracts are in docs/Source Contracts Fringe Indexes 2026-11-12.md, the fuel
 * prices section.
 */
import { addDays, dayOf, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";
import { EIA_UA } from "./energy";
import { excelSerialToDay, readXlsx, type XlsxSheet } from "../xlsxLite";

class FuelSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new FuelSourceError(code); };

const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const isDay = (d: string) => { const t = Date.parse(`${d}T00:00:00Z`); return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d; };
const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------------------------------------------------------
// $GALLON: EIA's weekly regular gasoline price, all formulations, United States, dollars a gallon, taxes included
// ---------------------------------------------------------------------------------------------------------------

export const EIA_GASOLINE_URL = "https://www.eia.gov/dnav/pet/hist/LeafHandler.ashx?n=PET&s=EMM_EPMR_PTE_NUS_DPG&f=W";
export const EIA_GASOLINE_TITLE = "Weekly U.S. Regular All Formulations Retail Gasoline Prices (Dollars per Gallon)";
/** The series ran from 0.907 to 5.006 dollars from 1990 to 2026 (read Dec 29 2026). A price outside this wider range is read as a broken page. */
export const GALLON_MIN = 0.5;
export const GALLON_MAX = 15;
/** EIA posts a Monday's price on the Tuesday, or the Wednesday in a holiday week. A newest price older than this means two were missed. */
export const GALLON_STALE_DAYS = 16;
/** EIA's own marks for a week with no number: no data reported, not applicable, not available, withheld. */
const EIA_NO_NUMBER = new Set(["-", "--", "NA", "W"]);
const EIA_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The history page: one table row per month, "2026-Dec", then five pairs of "12/21" and "3.324", blank where the month
 * has fewer Mondays. Oldest first, in dollars. A week EIA marks as having no number is left out. Fails closed on
 * another series, a row of another shape, a day that is not a Monday of its row's month, a day out of order, or a
 * value that is not a price to three decimals inside (GALLON_MIN, GALLON_MAX).
 */
export function parseEiaGasoline(html: string): Observation[] {
  if (!plain(/<title>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").includes(EIA_GASOLINE_TITLE)) return fail("eia_wrong_series");
  const out: Observation[] = [];
  let last = "";
  for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const body = row[1] ?? "";
    const cells = [...body.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => plain(c[1] ?? ""));
    const month = /^(\d{4})-([A-Z][a-z]{2})$/.exec(cells[0] ?? "");
    if (!month && !/class=['"]?B6\b/i.test(body)) continue;
    const mm = EIA_MONTHS.indexOf(month?.[2] ?? "") + 1;
    if (!month || !mm || cells.length !== 11) return fail("eia_bad_row");
    for (let i = 1; i < cells.length; i += 2) {
      const date = cells[i] ?? "";
      const value = cells[i + 1] ?? "";
      if (!date && !value) continue;
      const md = /^(\d{2})\/(\d{2})$/.exec(date);
      if (!md || Number(md[1]) !== mm) return fail("eia_bad_day");
      const day = `${month[1]}-${md[1]}-${md[2]}`;
      if (!isDay(day) || weekday(day) !== 1) return fail("eia_bad_day");
      if (day <= last) return fail("eia_out_of_order");
      last = day;
      if (EIA_NO_NUMBER.has(value)) continue;
      const usd = Number(value);
      if (!/^\d+\.\d{3}$/.test(value) || !(usd > GALLON_MIN && usd < GALLON_MAX)) return fail("eia_bad_value");
      out.push({ period: day, value: usd });
    }
  }
  if (!out.length) return fail("eia_no_week");
  return out;
}

/** $GALLON. One request for the whole history, every run, so a price EIA corrects is kept as a revision. */
export async function readEiaGasoline(f: { from: string }, ctx: HumanCtx, day?: string): Promise<Observation[]> {
  const res = await ctx.get(EIA_GASOLINE_URL, { accept: "text/html", "user-agent": EIA_UA }, { timeoutMs: 20_000 });
  if (res.status !== 200) fail(`eia_http_${res.status}`);
  const today = dayOf(ctx.now);
  const weeks = parseEiaGasoline(res.text);
  const newest = weeks.at(-1)?.period ?? "";
  if (newest > today) fail("eia_future_day");
  if (newest < addDays(today, -GALLON_STALE_DAYS)) fail("eia_behind");
  return inWindow(weeks, f.from, ctx, day);
}

// ---------------------------------------------------------------------------------------------------------------
// $LITRE: the DGEC's weekly average price of SP95-E10 in mainland France, euros a litre, taxes included
// ---------------------------------------------------------------------------------------------------------------

export const DGEC_PAGE = "https://www.ecologie.gouv.fr/politiques-publiques/prix-produits-petroliers";
/** The workbook's name on the page. The site adds _0, _1 when it replaces the file, so the page is asked each time. */
const DGEC_FILE = /^Prix HTT et TTC depuis janvier \d{4}(?:_\d+)?\.xlsx$/;
export const DGEC_SHEET = "Carburants routiers";
/** The price column: SP95-E10 in the group with taxes (column J), and the same fuel in the group without (column D). */
const WITH_TAX = "J";
const WITHOUT_TAX = "D";
/** SP95-E10 ran from 1.2153 to 2.1506 euros from 2020 to 2026 (read Dec 29 2026). A price outside this wider range is read as a broken file. */
export const LITRE_MIN = 0.5;
export const LITRE_MAX = 6;
/** The ministry posts a Friday's price on the Monday. A newest price older than this means two were missed. */
export const LITRE_STALE_DAYS = 18;

/** The workbook's address on the ministry's page, found by its name. Fails closed when the page links none, or more than one. */
export function dgecWorkbookUrl(html: string): string {
  const found = new Set<string>();
  for (const m of html.matchAll(/href="([^"]+\.xlsx)"/gi)) {
    let url: URL;
    let name: string;
    try {
      url = new URL((m[1] ?? "").replace(/&amp;/g, "&"), DGEC_PAGE);
      name = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    } catch { continue; } // an address that cannot be read is not the workbook's
    if (url.protocol === "https:" && url.hostname === "www.ecologie.gouv.fr" && DGEC_FILE.test(name)) found.add(url.href);
  }
  const [url, another] = [...found];
  if (!url) return fail("dgec_no_workbook");
  if (another) return fail("dgec_two_workbooks");
  return url;
}

/**
 * The weekly block of the sheet "Carburants routiers": row 1 names the groups, row 2 the fuels, then one row per
 * Friday from row 3, unbroken, to the first row with no date. Under it come the monthly averages (headed MOYENNES
 * MENSUELLES) and the yearly ones, which are never read: a month's average is dated the 1st, and a 1st can be a
 * Friday, so the block's end decides and not the weekday. Oldest first, in euros. Fails closed when the sheet, a
 * header or the averages' heading has moved, on a date that is not a Friday or is out of order, on a price that is not
 * to four decimals inside (LITRE_MIN, LITRE_MAX) (an average has more), or on one not above the same fuel's price
 * without tax. A Friday with an empty price is left out, so its week stays open.
 */
export function parseDgecPetrol(sheets: readonly XlsxSheet[]): { day: string; eur: number }[] {
  const rows = sheets.find((s) => s.name.trim() === DGEC_SHEET)?.rows;
  if (!rows) return fail("dgec_no_sheet");
  const at = new Map(rows.map((r) => [r.r, r.cells]));
  const text = (r: number, col: string) => String(at.get(r)?.[col] ?? "").replace(/\s+/g, " ").trim();
  const groups = Object.keys(at.get(1) ?? {}).filter((c) => text(1, c));
  if (groups.join() !== "B,H" || !/^PRIX DE VENTE H\.T\.T\. \(en euro par litre\)$/.test(text(1, "B")) || !/^PRIX DE VENTE T\.T\.C\. \(en euro par litre\)$/.test(text(1, "H"))) return fail("dgec_moved_header");
  if (text(2, "A") !== "Date" || text(2, WITH_TAX) !== "Super SP95-E10" || text(2, WITHOUT_TAX) !== "Super SP95-E10") return fail("dgec_moved_header");
  const out: { day: string; eur: number }[] = [];
  let last = "";
  let r = 3;
  for (; ; r++) {
    const cells = at.get(r);
    const serial = cells?.A;
    if (typeof serial !== "number") break;
    const day = Number.isInteger(serial) ? excelSerialToDay(serial) : null;
    if (!day || weekday(day) !== 5) return fail("dgec_not_a_friday");
    if (day <= last) return fail("dgec_out_of_order");
    last = day;
    const eur = cells?.[WITH_TAX];
    if (eur == null || eur === "") continue;
    if (typeof eur !== "number" || !(eur > LITRE_MIN && eur < LITRE_MAX) || Math.abs(eur * 1e4 - Math.round(eur * 1e4)) > 1e-6) return fail("dgec_bad_value");
    const before = cells?.[WITHOUT_TAX];
    if (typeof before !== "number" || !(before < eur)) return fail("dgec_bad_value");
    out.push({ day, eur: Math.round(eur * 1e4) / 1e4 });
  }
  // The block ends in blank rows and then the averages' heading. Anything else there and the sheet has changed shape.
  const next = rows.find((x) => x.r >= r && Object.values(x.cells).some((c) => c != null && c !== ""));
  if (String(next?.cells.A ?? "").trim() !== "MOYENNES MENSUELLES") return fail("dgec_moved_averages");
  if (!out.length) return fail("dgec_no_week");
  return out;
}

/**
 * The official average price of SP95-E10 in mainland France, one row per Friday since January 2020, oldest first, in
 * euros a litre with taxes. Two requests: the ministry's page for the workbook's address, then the workbook.
 */
export async function readFrancePetrol(ctx: HumanCtx): Promise<{ day: string; eur: number }[]> {
  return (await dgecBook(ctx)).weeks;
}

/** The same weeks, and the day the ministry last changed the file, yyyymmdd in UTC: its licence asks for that day in the credit. */
async function dgecBook(ctx: HumanCtx): Promise<{ weeks: { day: string; eur: number }[]; updated: number | null }> {
  const page = await ctx.get(DGEC_PAGE, { accept: "text/html" }, { timeoutMs: 12_000 });
  if (page.status !== 200) fail(`dgec_page_http_${page.status}`);
  const file = await ctx.bytes(dgecWorkbookUrl(page.text), { timeoutMs: 12_000 });
  if (file.status !== 200) fail(`dgec_file_http_${file.status}`);
  let sheets: XlsxSheet[];
  try { sheets = readXlsx(file.bytes); } catch { return fail("dgec_bad_workbook"); }
  const weeks = parseDgecPetrol(sheets);
  const today = dayOf(ctx.now);
  const newest = weeks.at(-1)?.day ?? "";
  if (newest > today) fail("dgec_future_day");
  if (newest < addDays(today, -LITRE_STALE_DAYS)) fail("dgec_behind");
  const changed = Date.parse(file.modified ?? "");
  return { weeks, updated: Number.isFinite(changed) ? Number(dayOf(changed).replaceAll("-", "")) : null };
}

/** $LITRE: the same weeks as observations. The newest one carries the day the file was last changed (format.ts sourceDay). */
export async function readDgecPetrol(f: { from: string }, ctx: HumanCtx, day?: string): Promise<Observation[]> {
  const { weeks, updated } = await dgecBook(ctx);
  return inWindow(weeks.map((w, i) => ({ period: w.day, value: w.eur, ...(updated && i === weeks.length - 1 ? { raw: updated } : {}) })), f.from, ctx, day);
}

// ---------------------------------------------------------------------------------------------------------------
// $BENZINA: MASE's weekly average self-service price of petrol in Italy, euros a litre, taxes included
// ---------------------------------------------------------------------------------------------------------------

/** The ministry's own open data export, every week since January 2005, about 300 KB. */
export const MASE_PRICES_URL = "https://sisen.mase.gov.it/dgsaie/api/v1/weekly-prices/report/export?format=JSON&lang=it";
/** Petrol ran from 1.35675 to 2.18458 euros from 2020 to 2026 (read Dec 29 2026). A price outside this wider range is read as a broken file. */
export const BENZINA_MIN = 0.5;
export const BENZINA_MAX = 6;
/** The ministry posts a week on the Tuesday after it ends. A newest week older than this means two were missed. */
export const BENZINA_STALE_DAYS = 17;
/** The first week read. Older ones are in the file, some of them two weeks apart. */
export const BENZINA_FROM = "2020-01-05";

/**
 * The export: one row per survey, oldest first, with euros per 1,000 litres to at most two decimals in BENZINA. A survey
 * is dated the Monday after the week it averages (one, January 1 2023, the Sunday that ends it), so each is keyed by
 * that Sunday. Fails closed on a missing column, another weekday, a week out of order or a price that is not one. A week
 * with an empty price is left out, so it stays open.
 */
export function parseMasePetrol(json: string): { day: string; eur: number }[] {
  let rows: unknown;
  try { rows = JSON.parse(json); } catch { return fail("mase_bad_json"); }
  if (!Array.isArray(rows)) return fail("mase_bad_json");
  const out: { day: string; eur: number }[] = [];
  let last = "";
  for (const r of rows as Record<string, unknown>[]) {
    const survey = r?.DATA_RILEVAZIONE;
    if (typeof survey !== "string" || !isDay(survey) || !("BENZINA" in r) || !("GASOLIO_AUTO" in r)) return fail("mase_moved_columns");
    if (survey < BENZINA_FROM) continue;
    const on = weekday(survey);
    if (on !== 1 && on !== 0) return fail("mase_bad_day");
    const day = on === 1 ? addDays(survey, -1) : survey;
    if (day <= last) return fail("mase_out_of_order");
    last = day;
    const v = r.BENZINA;
    if (v == null || v === "") continue;
    const eur = Number(v) / 1000;
    if (typeof v !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(v) || !(eur > BENZINA_MIN && eur < BENZINA_MAX)) return fail("mase_bad_value");
    out.push({ day, eur: Math.round(eur * 1e5) / 1e5 });
  }
  if (!out.length) return fail("mase_no_week");
  return out;
}

/** The official average price of petrol in Italy, one row per week since January 2020, oldest first, in euros a litre with taxes. One request. */
export async function readItalyPetrol(ctx: HumanCtx): Promise<{ day: string; eur: number }[]> {
  const res = await ctx.get(MASE_PRICES_URL, { accept: "application/json, text/plain" }, { timeoutMs: 20_000 });
  if (res.status !== 200) fail(`mase_http_${res.status}`);
  const weeks = parseMasePetrol(res.text);
  const today = dayOf(ctx.now);
  const newest = weeks.at(-1)?.day ?? "";
  if (newest > today) fail("mase_future_day");
  if (newest < addDays(today, -BENZINA_STALE_DAYS)) fail("mase_behind");
  return weeks;
}

/** $BENZINA: the same weeks as observations. */
export async function readMasePetrol(f: { from: string }, ctx: HumanCtx, day?: string): Promise<Observation[]> {
  return inWindow((await readItalyPetrol(ctx)).map((w) => ({ period: w.day, value: w.eur })), f.from, ctx, day);
}

/** The weeks on or after both the index's first day and the window's, or from day when the Oracle asks for an older week. */
function inWindow(weeks: Observation[], from: string, ctx: HumanCtx, day?: string): Observation[] {
  const window = addDays(dayOf(ctx.now), -ctx.window);
  const start = day && day < window ? day : window;
  return weeks.filter((w) => w.period >= from && w.period >= start);
}
