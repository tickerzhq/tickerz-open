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
  const s = String(raw ?? "").trim();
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
    const day = String(r.record_date ?? "");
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
  for (const m of [...months.keys()]) if (m < f.from || m < since || m >= thisMonth) months.delete(m);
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
  const head = csvCells(lines[0]);
  const col = (name: string) => {
    const i = head.indexOf(name);
    return i < 0 ? fail(`ecb_no_${name.toLowerCase()}`) : i;
  };
  const [K, T, V, S, U] = [col("KEY"), col("TIME_PERIOD"), col("OBS_VALUE"), col("OBS_STATUS"), col("UNIT_MULT")];
  const out = new Map<string, number>();
  for (const line of lines.slice(1)) {
    const c = csvCells(line);
    if (c[K] !== key) return fail("ecb_wrong_series");
    if (!/^\d{4}-\d{2}$/.test(c[T])) return fail("ecb_bad_period");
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
  for (const m of [...months.keys()]) if (m < since || m >= thisMonth) months.delete(m);
  if (!months.size) fail("ecb_empty");
  return sortByPeriod(months);
}

// ---------------------------------------------------------------------------------------------------------------
// $IRISHHOMES: Ireland's residential property price index, from the CSO's PxStat API
// ---------------------------------------------------------------------------------------------------------------

export const CSO_PXSTAT_API = "https://ws.cso.ie/public/api.restful/PxStat.Data.Cube_API.ReadDataset";
const CSO_MONTH_DIM = "TLIST(M1)";

type JsonStatDim = { category?: { index?: string[] | Record<string, number> } };

/**
 * One series from a CSO JSON-stat 2.0 cube: the statistic and every other dimension fixed by code, the month
 * dimension TLIST(M1) free, times `scale` when the table is in millions. A code the cube does not carry, or a dimension left unfixed, fails.
 */
export function parseCsoMonths(b: unknown, table: string, fixed: Record<string, string>, decimals: number, scale = 1): Map<string, number> {
  const d = b as { class?: string; id?: string[]; size?: number[]; dimension?: Record<string, JsonStatDim>; value?: (number | null)[]; extension?: { matrix?: string } };
  if (d?.class !== "dataset" || !Array.isArray(d.id) || !Array.isArray(d.size) || !d.dimension || !Array.isArray(d.value)) return fail("cso_bad_shape");
  if (d.extension?.matrix !== undefined && d.extension.matrix !== table) return fail("cso_wrong_table");
  const codes = (id: string): string[] => {
    const idx = d.dimension![id]?.category?.index;
    if (Array.isArray(idx)) return idx;
    if (idx && typeof idx === "object") return Object.keys(idx).sort((a, b2) => (idx as Record<string, number>)[a] - (idx as Record<string, number>)[b2]);
    return fail("cso_bad_dimension");
  };
  if (d.size.length !== d.id.length || d.value.length !== d.size.reduce((a, n) => a * n, 1)) return fail("cso_bad_shape");
  for (let i = 0; i < d.id.length; i++) if (codes(d.id[i]).length !== d.size[i]) return fail("cso_bad_shape");
  const strides = d.size.map((_, i) => d.size!.slice(i + 1).reduce((a, n) => a * n, 1));
  let base = 0;
  let monthAxis = -1;
  for (let i = 0; i < d.id.length; i++) {
    const id = d.id[i];
    if (id === CSO_MONTH_DIM) { monthAxis = i; continue; }
    const want = fixed[id];
    if (want === undefined) return fail(`cso_unfixed_${id}`);
    const at = codes(id).indexOf(want);
    if (at < 0) return fail(`cso_no_code_${id}`);
    base += at * strides[i];
  }
  if (monthAxis < 0) return fail("cso_no_months");
  for (const k of Object.keys(fixed)) if (!d.id.includes(k)) return fail(`cso_no_dimension_${k}`);
  const out = new Map<string, number>();
  codes(CSO_MONTH_DIM).forEach((code, j) => {
    if (!/^\d{6}$/.test(code)) fail("cso_bad_month");
    const v = d.value![base + j * strides[monthAxis]];
    if (v === null || v === undefined) return;
    out.set(`${code.slice(0, 4)}-${code.slice(4)}-01`, scaled(String(v), scale, decimals, "cso"));
  });
  return out;
}

export async function readCsoMonths(f: { table: string; fixed: Record<string, string>; scale?: number; decimals: number; from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const since = windowMonth(ctx, f.from);
  const url = `${CSO_PXSTAT_API}/${f.table}/JSON-stat/2.0/en`;
  const months = parseCsoMonths(parseJson(await body(ctx.get, url, "cso"), "cso"), f.table, f.fixed, f.decimals, f.scale ?? 1);
  const thisMonth = monthOf(dayOf(ctx.now));
  for (const m of [...months.keys()]) if (m < since || m >= thisMonth) months.delete(m);
  if (!months.size) fail("cso_empty");
  return sortByPeriod(months);
}
