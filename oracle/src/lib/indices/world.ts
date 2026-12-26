/**
 * The world batch (Dec 14 2026): public series from original publishers outside the US cities and agencies the board
 * already read. The US Treasury's Monthly Treasury Statement on Fiscal Data, the European Central Bank's data portal and Ireland's Central
 * Statistics Office. Leads came from one Exa Agent run; every source, its terms and its numbers were read again here on
 * the publisher's own site.
 *
 * Same shape as fringe.ts: pure parsers (exported for the tests) and readers that take an injected getter and return
 * one number per month, keyed YYYY-MM-01. Every parser fails closed: a file that does not look like the file the rule
 * describes throws, and nothing prints from it until it does. A bad row anywhere in the window fails the read on
 * purpose: a file that serves one row wrongly is not trusted for the rest. Values are whole numbers of the index's smallest unit times 10^-decimals:
 * no value is negative, so the Lean rule over the publisher's rows (lean/indices) holds as written.
 */
import { dayOf, type Getter, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";
import { asText } from "../asText";
import { must } from "../must";

class WorldSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new WorldSourceError(code); };

const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
const sortByPeriod = (m: Map<string, number>): Observation[] =>
  [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([period, value]) => ({ period, value }));
const windowMonth = (ctx: HumanCtx, from: string) => {
  const start = monthOf(dayOf(ctx.now - ctx.window * 864e5));
  return from > start ? from : start;
};

async function body(get: Getter, url: string, code: string, timeoutMs = 25_000): Promise<string> {
  const res = await get(url, {}, { timeoutMs });
  if (res.status !== 200) fail(`${code}_http_${res.status}`);
  return res.text;
}
function parseJson(text: string, code: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return fail(`${code}_bad_json`);
  }
}

/** A decimal string as the publisher wrote it, scaled to whole units and rounded to `decimals`. Never negative. */
export function scaled(raw: unknown, scale: number, decimals: number, code: string): number {
  const s = asText(raw).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return fail(`${code}_bad_value`);
  const f = 10 ** decimals;
  const v = Math.round(Number(s) * scale * f) / f;
  if (!Number.isFinite(v) || v < 0) return fail(`${code}_bad_value`);
  return v;
}

// ---------------------------------------------------------------------------------------------------------------
// $TARIFF and $REFUNDS: the US Treasury's Fiscal Data API
// ---------------------------------------------------------------------------------------------------------------

export const FISCAL_DATA_API = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service";

export type FiscalMonth = {
  /** The dataset path under the API, e.g. v1/accounting/mts/mts_table_4. */
  dataset: string;
  /** Fiscal Data filters beside the date, e.g. classification_desc:eq:Customs Duties. */
  filter?: string;
  /** The field read. */
  field: string;
  /** Multiplies the published figure into the index's unit (1e6 for a table in millions of dollars). */
  scale: number;
  decimals: number;
  from: string;
};

/** Fiscal Data rows of record_date and the field, one statement record a month; a second record for a month fails. */
export function parseFiscalMonths(b: unknown, f: Pick<FiscalMonth, "field" | "scale" | "decimals">): Map<string, number> {
  const data = (b as { data?: unknown })?.data;
  if (!Array.isArray(data)) return fail("fiscal_bad_shape");
  const out = new Map<string, number>();
  for (const r of data as Record<string, unknown>[]) {
    const day = asText(r.record_date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail("fiscal_bad_date");
    const m = monthOf(day);
    if (out.has(m)) return fail("fiscal_two_rows_in_a_month");
    out.set(m, scaled(r[f.field], f.scale, f.decimals, "fiscal"));
  }
  return out;
}

export function fiscalUrl(f: FiscalMonth, since: string): string {
  const q = new URLSearchParams({
    fields: `record_date,${f.field}`,
    filter: [`record_date:gte:${since}`, f.filter].filter(Boolean).join(","),
    sort: "record_date",
    "page[size]": "10000",
  });
  return `${FISCAL_DATA_API}/${f.dataset}?${q.toString()}`;
}

export async function readFiscalMonths(f: FiscalMonth, ctx: HumanCtx): Promise<Observation[]> {
  const since = windowMonth(ctx, f.from);
  const b = parseJson(await body(ctx.get, fiscalUrl(f, since), "fiscal"), "fiscal");
  const meta = (b as { meta?: { "total-pages"?: number } }).meta;
  if (meta?.["total-pages"] !== undefined && meta["total-pages"] > 1) fail("fiscal_more_than_one_page");
  const months = parseFiscalMonths(b, f);
  const thisMonth = monthOf(dayOf(ctx.now));
  for (const m of months.keys()) if (m < f.from || m < since || m >= thisMonth) months.delete(m);
  if (!months.size) fail("fiscal_empty");
  return sortByPeriod(months);
}

// ---------------------------------------------------------------------------------------------------------------
// $EUROCASH: euro banknotes in circulation, from the ECB Data Portal
// ---------------------------------------------------------------------------------------------------------------

export const ECB_DATA_API = "https://data-api.ecb.europa.eu/service/data";

/** Splits one CSV line, quotes and doubled quotes as RFC 4180 writes them. */
export function csvCells(line: string): string[] {
  const out: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { out.push(cell); cell = ""; }
    else cell += c;
  }
  out.push(cell);
  return out;
}

/**
 * The ECB's csvdata for one monthly series key: TIME_PERIOD YYYY-MM and OBS_VALUE times 10^UNIT_MULT, SDMX's own
 * meaning of the value. A row for another key, or a status of missing (M) or not applicable (L), is left out or fails.
 */
export function parseEcbMonths(csv: string, key: string): Map<string, number> {
  const lines = csv.split(/\r?\n/).filter((l) => l.length);
  if (!lines.length) return fail("ecb_empty_file");
  const head = csvCells(must(lines[0]));
  const col = (name: string) => {
    const i = head.indexOf(name);
    return i < 0 ? fail(`ecb_no_${name.toLowerCase()}`) : i;
  };
  const [K, T, V, S, U] = [col("KEY"), col("TIME_PERIOD"), col("OBS_VALUE"), col("OBS_STATUS"), col("UNIT_MULT")];
  const out = new Map<string, number>();
  for (const line of lines.slice(1)) {
    const c = csvCells(line);
    if (c[K] !== key) return fail("ecb_wrong_series");
    if (!/^\d{4}-\d{2}$/.test(c[T] ?? "")) return fail("ecb_bad_period");
    if (c[S] === "M" || c[S] === "L" || c[V] === "") continue;
    const mult = Number(c[U] || "0");
    if (!Number.isInteger(mult) || mult < 0 || mult > 9) return fail("ecb_bad_unit_mult");
    if (out.has(`${c[T]}-01`)) return fail("ecb_two_rows_in_a_month");
    out.set(`${c[T]}-01`, scaled(c[V], 10 ** mult, 0, "ecb"));
  }
  return out;
}

export async function readEcbMonths(f: { flow: string; key: string; from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const since = windowMonth(ctx, f.from);
  const url = `${ECB_DATA_API}/${f.flow}/${f.key}?format=csvdata&startPeriod=${since.slice(0, 7)}`;
  const months = parseEcbMonths(await body(ctx.get, url, "ecb"), `${f.flow}.${f.key}`);
  const thisMonth = monthOf(dayOf(ctx.now));
  for (const m of months.keys()) if (m < since || m >= thisMonth) months.delete(m);
  if (!months.size) fail("ecb_empty");
  return sortByPeriod(months);
}

// ---------------------------------------------------------------------------------------------------------------
// JSON-stat 2.0 cubes: CSO Ireland's PxStat ($IRISHHOMES, $IRISHCARS, $IRISHMILK) and Statistics Norway's PxWeb ($NORHYDRO)
// ---------------------------------------------------------------------------------------------------------------

export const CSO_PXSTAT_API = "https://ws.cso.ie/public/api.restful/PxStat.Data.Cube_API.ReadDataset";
export const SSB_PXWEB_API = "https://data.ssb.no/api/pxwebapi/v2/tables";

type JsonStatDim = { category?: { index?: string[] | Record<string, number> } };

/** How a cube names its month dimension and writes a month: CSO TLIST(M1) 202609, SSB Tid 2026M09. */
export type MonthAxis = { dim: string; code: RegExp };
export const CSO_MONTHS: MonthAxis = { dim: "TLIST(M1)", code: /^(\d{4})(0[1-9]|1[0-2])$/ };
export const SSB_MONTHS: MonthAxis = { dim: "Tid", code: /^(\d{4})M(0[1-9]|1[0-2])$/ };

/**
 * One series from a JSON-stat 2.0 cube: every dimension but the month fixed by code, the month free, times `scale`
 * when the table is in millions. A code the cube does not carry, or a dimension left unfixed, fails. `table` is checked
 * against the cube's own table id where the cube names one (CSO extension.matrix, SSB extension.px.tableid).
 */
export function parseJsonStatMonths(b: unknown, table: string, fixed: Record<string, string>, axis: MonthAxis, decimals: number, scale = 1, code = "jsonstat"): Map<string, number> {
  const d = b as { class?: string; id?: string[]; size?: number[]; dimension?: Record<string, JsonStatDim>; value?: (number | null)[]; extension?: { matrix?: string; px?: { tableid?: string } } };
  if (d?.class !== "dataset" || !Array.isArray(d.id) || !Array.isArray(d.size) || !d.dimension || !Array.isArray(d.value)) return fail(`${code}_bad_shape`);
  const named = d.extension?.matrix ?? d.extension?.px?.tableid;
  if (named !== undefined && named !== table) return fail(`${code}_wrong_table`);
  const codes = (id: string): string[] => {
    const idx = d.dimension![id]?.category?.index;
    if (Array.isArray(idx)) return idx;
    if (idx && typeof idx === "object") return Object.keys(idx).sort((a, b2) => must((idx as Record<string, number>)[a]) - must((idx as Record<string, number>)[b2]));
    return fail(`${code}_bad_dimension`);
  };
  if (d.size.length !== d.id.length || d.value.length !== d.size.reduce((a, n) => a * n, 1)) return fail(`${code}_bad_shape`);
  for (let i = 0; i < d.id.length; i++) if (codes(must(d.id[i])).length !== d.size[i]) return fail(`${code}_bad_shape`);
  const strides = d.size.map((_, i) => d.size!.slice(i + 1).reduce((a, n) => a * n, 1));
  let base = 0;
  let monthAxis = -1;
  for (let i = 0; i < d.id.length; i++) {
    const id = must(d.id[i]);
    if (id === axis.dim) { monthAxis = i; continue; }
    const want = fixed[id];
    if (want === undefined) return fail(`${code}_unfixed_${id}`);
    const at = codes(id).indexOf(want);
    if (at < 0) return fail(`${code}_no_code_${id}`);
    base += at * must(strides[i]);
  }
  if (monthAxis < 0) return fail(`${code}_no_months`);
  for (const k of Object.keys(fixed)) if (!d.id.includes(k)) return fail(`${code}_no_dimension_${k}`);
  const out = new Map<string, number>();
  codes(axis.dim).forEach((c, j) => {
    const m = axis.code.exec(c);
    if (!m) return fail(`${code}_bad_month`);
    const v = d.value![base + j * must(strides[monthAxis])];
    if (v === null || v === undefined) return;
    out.set(`${m[1]}-${m[2]}-01`, scaled(String(v), scale, decimals, code));
  });
  return out;
}

/** CSO cubes, kept under its own name for the readers and tests that used it first. */
export const parseCsoMonths = (b: unknown, table: string, fixed: Record<string, string>, decimals: number, scale = 1) =>
  parseJsonStatMonths(b, table, fixed, CSO_MONTHS, decimals, scale, "cso");

export async function readCsoMonths(f: { table: string; fixed: Record<string, string>; scale?: number; decimals: number; from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const since = windowMonth(ctx, f.from);
  const url = `${CSO_PXSTAT_API}/${f.table}/JSON-stat/2.0/en`;
  const months = parseCsoMonths(parseJson(await body(ctx.get, url, "cso"), "cso"), f.table, f.fixed, f.decimals, f.scale ?? 1);
  const thisMonth = monthOf(dayOf(ctx.now));
  for (const m of months.keys()) if (m < since || m >= thisMonth) months.delete(m);
  if (!months.size) fail("cso_empty");
  return sortByPeriod(months);
}

/** Statistics Norway's PxWeb API v2: the fixed codes and the months from the window start, as JSON-stat 2.0. */
export function ssbUrl(f: { table: string; fixed: Record<string, string> }, since: string): string {
  const q = new URLSearchParams({ lang: "en" });
  for (const [k, v] of Object.entries(f.fixed)) q.set(`valueCodes[${k}]`, v);
  q.set("valueCodes[Tid]", `from(${since.slice(0, 4)}M${since.slice(5, 7)})`);
  q.set("outputFormat", "json-stat2");
  return `${SSB_PXWEB_API}/${f.table}/data?${q.toString()}`;
}

export async function readSsbMonths(f: { table: string; fixed: Record<string, string>; scale?: number; decimals: number; from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const since = windowMonth(ctx, f.from);
  const months = parseJsonStatMonths(parseJson(await body(ctx.get, ssbUrl(f, since), "ssb"), "ssb"), f.table, f.fixed, SSB_MONTHS, f.decimals, f.scale ?? 1, "ssb");
  const thisMonth = monthOf(dayOf(ctx.now));
  for (const m of months.keys()) if (m < since || m >= thisMonth) months.delete(m);
  if (!months.size) fail("ssb_empty");
  return sortByPeriod(months);
}

// ---------------------------------------------------------------------------------------------------------------
// $UKJOBLESS and $GBONLINE: one ONS time series each
// ---------------------------------------------------------------------------------------------------------------

export const ONS_SITE = "https://www.ons.gov.uk";
const MONTH_ABBR = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/**
 * An ONS time series' JSON (the /data view of a series page): its monthly observations, date "2026 AUG". The file must
 * name the series asked for (description.cdid); a quarterly or yearly entry is not read.
 */
export function parseOnsMonths(b: unknown, cdid: string, decimals: number): Map<string, number> {
  const d = b as { description?: { cdid?: string }; months?: unknown };
  if (!d?.description || !Array.isArray(d.months)) return fail("ons_bad_shape");
  if (String(d.description.cdid ?? "").toUpperCase() !== cdid.toUpperCase()) return fail("ons_wrong_series");
  const out = new Map<string, number>();
  for (const r of d.months as Record<string, unknown>[]) {
    const m = /^(\d{4}) ([A-Z]{3})$/.exec(asText(r.date));
    const k = m ? MONTH_ABBR.indexOf(must(m[2])) : -1;
    if (!m || k < 0) return fail("ons_bad_month");
    if (r.value === "" || r.value === null || r.value === undefined) continue;
    const key = `${m[1]}-${String(k + 1).padStart(2, "0")}-01`;
    if (out.has(key)) return fail("ons_two_rows_in_a_month");
    out.set(key, scaled(r.value, 1, decimals, "ons"));
  }
  return out;
}

export async function readOnsMonths(f: { path: string; cdid: string; decimals: number; from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const since = windowMonth(ctx, f.from);
  const months = parseOnsMonths(parseJson(await body(ctx.get, `${ONS_SITE}/${f.path}/data`, "ons"), "ons"), f.cdid, f.decimals);
  const thisMonth = monthOf(dayOf(ctx.now));
  for (const m of months.keys()) if (m < since || m >= thisMonth) months.delete(m);
  if (!months.size) fail("ons_empty");
  return sortByPeriod(months);
}

// ---------------------------------------------------------------------------------------------------------------
// $ARGCPI: Argentina's consumer price index, from INDEC
// ---------------------------------------------------------------------------------------------------------------

export const INDEC_CPI_URL = "https://www.indec.gob.ar/ftp/cuadros/economia/serie_ipc_divisiones.csv";

/**
 * INDEC's CPI divisions file: semicolon separated, decimal commas, Latin-1, columns Codigo;Descripcion;Clasificador;
 * Periodo;Indice_IPC;...;Region. One row a month for the code and region asked; a second one fails.
 */
export function parseIndecCpi(csv: string, code: string, region: string, decimals: number): Map<string, number> {
  const lines = csv.split(/\r?\n/).filter((l) => l.length);
  const head = (lines[0] ?? "").split(";");
  const col = (n: string) => {
    const i = head.indexOf(n);
    return i < 0 ? fail(`indec_no_${n.toLowerCase()}`) : i;
  };
  const [C, P, V, R] = [col("Codigo"), col("Periodo"), col("Indice_IPC"), col("Region")];
  const out = new Map<string, number>();
  for (const line of lines.slice(1)) {
    const c = line.split(";");
    if (c[C] !== code || c[R] !== region) continue;
    const m = /^(\d{4})(0[1-9]|1[0-2])$/.exec(c[P] ?? "");
    if (!m) return fail("indec_bad_month");
    const key = `${m[1]}-${m[2]}-01`;
    if (out.has(key)) return fail("indec_two_rows_in_a_month");
    out.set(key, scaled((c[V] ?? "").replace(",", "."), 1, decimals, "indec"));
  }
  return out;
}

export async function readIndecCpi(f: { code: string; region: string; decimals: number; from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const since = windowMonth(ctx, f.from);
  const months = parseIndecCpi(await body(ctx.get, INDEC_CPI_URL, "indec"), f.code, f.region, f.decimals);
  const thisMonth = monthOf(dayOf(ctx.now));
  for (const m of months.keys()) if (m < since || m >= thisMonth) months.delete(m);
  if (!months.size) fail("indec_empty");
  return sortByPeriod(months);
}
