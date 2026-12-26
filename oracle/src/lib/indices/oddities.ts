/**
 * The third strange numbers batch (Dec 24 2026): gifts to pay down the US public debt ($GIFT), animal call-outs of the
 * London Fire Brigade ($RESCUE) and the seconds Britain's grid frequency was out of range ($WOBBLE).
 *
 * Same shape as traces.ts: pure parsers (exported for the tests) and readers that take an injected getter and return one
 * number per month, keyed YYYY-MM-01. Every parser fails closed: a file that does not look like the file the rule
 * describes throws, and the month stays open. When a month may print is stated in lean/Oddities.lean and tied to this
 * file by leanOddities.test.ts. docs/Source Contracts Strange Numbers 3 2026-12-24.md has each source's terms and
 * limits, and the candidates that were turned down.
 */
import { readXlsx, type XlsxCell } from "../xlsxLite";
import { addDays, dayOf, type Observation } from "./fetchers";
import { newestClosedMonth } from "./fringe";
import type { HumanCtx } from "./human";
import { asText } from "../asText";
import { must } from "../must";

class OdditySourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
export const fail = (code: string): never => { throw new OdditySourceError(code); };

const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
const nextMonth = (m: string) => monthOf(addDays(m, 32));
const daysIn = (m: string) => Math.round((Date.parse(`${nextMonth(m)}T00:00:00Z`) - Date.parse(`${m}T00:00:00Z`)) / 864e5);

/** The first month a read covers: the index's own start or its window's, whichever is later. */
function firstMonth(from: string, ctx: HumanCtx): string {
  const start = monthOf(dayOf(ctx.now - ctx.window * 864e5));
  return from > start ? from : start;
}

/** The months of `all` from the first one wanted to the newest over for at least `lagDays`, oldest first. */
export function finished(all: Map<string, number>, from: string, ctx: HumanCtx, code: string, lagDays = 0): Observation[] {
  const since = firstMonth(from, ctx);
  const newest = newestClosedMonth(ctx.now, lagDays);
  const out = [...all].filter(([m]) => m >= since && m <= newest).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (!out.length) fail(`${code}_empty`);
  return out.map(([period, value]) => ({ period, value }));
}

export async function text(ctx: HumanCtx, url: string, code: string): Promise<string> {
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

// ---------------------------------------------------------------------------------------------------------------
// $GIFT: gifts to pay down the US public debt, from the Treasury's Fiscal Data
// ---------------------------------------------------------------------------------------------------------------

export const GIFT_API = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/gift_contributions";

export const giftUrl = (from: string) => `${GIFT_API}?${new URLSearchParams({
  fields: "record_date,contribution_amt", filter: `record_date:gte:${from}`, sort: "record_date", "page[size]": "10000",
}).toString()}`;

/**
 * Cents by month. One row a month, dated its last day; a second row, another date or an answer cut short fails the read.
 */
export function parseGifts(body: unknown): Map<string, number> {
  const b = body as { data?: unknown; meta?: { "total-count"?: unknown } };
  if (!Array.isArray(b?.data) || b.meta?.["total-count"] !== b.data.length) return fail("gift_bad_shape");
  const out = new Map<string, number>();
  const seen = new Set<string>();
  for (const r of b.data as Record<string, unknown>[]) {
    const [day, amount] = [asText(r?.record_date), asText(r?.contribution_amt)];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || addDays(day, 1) !== nextMonth(monthOf(day))) return fail("gift_not_a_month_end");
    const p = /^(-?)(\d+)\.(\d{2})$/.exec(amount);
    if (!p) return fail("gift_bad_amount");
    if (seen.has(day)) return fail("gift_two_rows_in_a_month");
    seen.add(day);
    const cents = Number(p[2]) * 100 + Number(p[3]);
    out.set(monthOf(day), p[1] ? 0 - cents : cents);
  }
  return out;
}

/**
 * The cents a month reads as, or null. The Treasury has posted a total below zero twice (April 2014 and September 2016)
 * and does not say why. That is no sum of gifts, so a month at zero or below does not print. One that has printed is
 * read at whatever the Treasury now posts, so the fall is a revision (integrity.ts holds it for a check) and is never
 * lost by leaving the month out.
 */
export const giftMonth = (cents: number, printed: boolean): number | null => (cents > 0 || printed ? cents : null);

/** named: the month a recount asks for. It has printed, whatever is on file here, so a fall to zero reads as a changed number. */
export async function readGifts(f: { from: string }, ctx: HumanCtx, named?: string): Promise<Observation[]> {
  const cents = parseGifts(parseJson(await text(ctx, giftUrl(firstMonth(f.from, ctx)), "gift"), "gift"));
  const read = [...cents].map(([m, c]) => [m, giftMonth(c, ctx.have.has(m) || m === named)] as const);
  return finished(new Map(read.flatMap(([m, c]) => (c === null ? [] : [[m, c / 100] as const]))), f.from, ctx, "gift");
}

// ---------------------------------------------------------------------------------------------------------------
// $RESCUE: animal call-outs of the London Fire Brigade, from the London Datastore
// ---------------------------------------------------------------------------------------------------------------

export const LFB_DATASET = "https://data.london.gov.uk/api/v2/dataset/animal-rescue-incidents-attended-by-lfb";
const LFB_DOWNLOADS = "https://data.london.gov.uk/download/";
/** The file whose months run from January 2009. Its address is read from the dataset's record, never typed. */
const LFB_TITLE = /^Animal Rescue incidents attended by LFB from Jan 2009\b/i;
/**
 * A month prints only when the file's newest call in it is from its last days: the longest wait from a month's last call
 * to its end since 2009 is 3 days 7 hours (March 2010), so a longer one is a file that stops early.
 */
export const LFB_TAIL_DAYS = 4;

/** The workbook's address and the last month the brigade says it covers. */
export function parseLfbDataset(body: unknown): { url: string; through: string } {
  const rs = Object.values((body as { resources?: Record<string, Record<string, unknown>> })?.resources ?? {});
  const hit = rs.filter((r) => LFB_TITLE.test(asText(r?.title)));
  if (hit.length !== 1) return fail("lfb_file_not_once");
  const [url, from, to] = [asText(must(hit[0]).url), asText(must(hit[0]).temporal_coverage_from), asText(must(hit[0]).temporal_coverage_to)];
  if (!url.startsWith(LFB_DOWNLOADS)) return fail("lfb_bad_address");
  if (from !== "2009-01" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(to)) return fail("lfb_bad_coverage");
  return { url, through: `${to}-01` };
}

/** One row is one incident. The columns read, by the names in the first row. */
const LFB_COLUMNS = ["IncidentNumber", "DateTimeOfCall", "CalYear", "TypeOfIncident", "AnimalGroupParent"] as const;

/**
 * The time of each call, in days since 1899-12-30 as the workbook stores it (London clock time). A number twice, a year
 * that is not the date's, or an incident of another type fails the read. Nothing but the time leaves this function.
 */
export function parseLfbCalls(rows: readonly { cells: Record<string, XlsxCell> }[]): number[] {
  const head = rows[0]?.cells ?? {};
  const col = Object.fromEntries(LFB_COLUMNS.map((name) => {
    const at = Object.keys(head).filter((c) => head[c] === name);
    return [name, at.length === 1 ? must(at[0]) : fail("lfb_bad_header")];
  }));
  const seen = new Set<string>();
  const out: number[] = [];
  for (const { cells } of rows.slice(1)) {
    if (!Object.keys(cells).length) continue;
    const [id, t] = [String(cells[must(col.IncidentNumber)] ?? "").trim(), cells[must(col.DateTimeOfCall)]];
    if (!id || typeof t !== "number" || !(t > 0) || !String(cells[must(col.AnimalGroupParent)] ?? "").trim()) return fail("lfb_bad_row");
    if (cells[must(col.TypeOfIncident)] !== "Special Service") return fail("lfb_other_incident");
    if (new Date(serialMs(t)).getUTCFullYear() !== Number(cells[must(col.CalYear)])) return fail("lfb_year_mismatch");
    if (seen.has(id)) return fail("lfb_two_rows_for_an_incident");
    seen.add(id);
    out.push(t);
  }
  return out;
}

const DAY_ZERO = Date.UTC(1899, 11, 30);
/** A stored time as the same clock time in UTC, to the nearest second: the workbook keeps some a hair short. */
const serialMs = (t: number) => DAY_ZERO + Math.round(t * 86_400) * 1000;

/** Calls by month, up to the month the brigade says the file covers, for months whose last call is near their end. */
export function lfbMonths(calls: readonly number[], through: string): Map<string, number> {
  const [n, last] = [new Map<string, number>(), new Map<string, number>()];
  for (const t of calls) {
    const ms = serialMs(t);
    const m = monthOf(dayOf(ms));
    n.set(m, (n.get(m) ?? 0) + 1);
    last.set(m, Math.max(last.get(m) ?? 0, ms));
  }
  return new Map([...n].filter(([m]) => m <= through && Date.parse(`${nextMonth(m)}T00:00:00Z`) - last.get(m)! <= LFB_TAIL_DAYS * 864e5));
}

export async function readLfbAnimals(f: { from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const { url, through } = parseLfbDataset(parseJson(await text(ctx, LFB_DATASET, "lfb"), "lfb"));
  const res = await ctx.bytes(url, { timeoutMs: 25_000 });
  if (res.status !== 200) fail(`lfb_http_${res.status}`);
  const sheets = readXlsx(res.bytes);
  if (sheets.length !== 1) fail("lfb_sheets");
  return finished(lfbMonths(parseLfbCalls(must(sheets[0]).rows), through), f.from, ctx, "lfb");
}

// ---------------------------------------------------------------------------------------------------------------
// $WOBBLE: seconds Britain's grid frequency was out of range, from NESO
// ---------------------------------------------------------------------------------------------------------------

export const NESO_PACKAGE = "https://api.neso.energy/api/3/action/package_show?id=system-frequency-data";
export const NESO_SQL_API = "https://api.neso.energy/api/3/action/datastore_search_sql";
/** NESO's normal operating range, in hertz as its file writes them. A second at either end is inside. */
export const NESO_LOW = "49.8";
export const NESO_HIGH = "50.2";

/** The queryable table of each month, by the month in its file's name (fnew-2026-11.csv, times in GMT since 2020). */
export function parseNesoFiles(body: unknown): Map<string, string> {
  const b = body as { success?: unknown; result?: { resources?: unknown } };
  if (b?.success !== true || !Array.isArray(b.result?.resources)) return fail("neso_bad_shape");
  const out = new Map<string, string>();
  const seen = new Set<string>();
  for (const r of b.result.resources as Record<string, unknown>[]) {
    const p = /\/fnew-(\d{4})-(\d{1,2})\.(?:csv|zip)$/.exec(asText(r?.url));
    if (!p) continue;
    const m = `${p[1]}-${must(p[2]).padStart(2, "0")}-01`;
    if (seen.has(m)) return fail("neso_two_files_for_a_month");
    seen.add(m);
    const id = asText(r.id);
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return fail("neso_bad_id");
    // A file that is not loaded into the query service yet leaves its month open.
    if (r.datastore_active === true) out.set(m, id);
  }
  return out;
}

/**
 * One line of counts about one month's table. `readings` counts only a reading between 0 and 100 hertz: an empty one or a
 * NaN is neither. The table is joined to itself, each row to the one after it, and `ordered` counts the rows earlier than
 * the next: one fewer than the rows when none is skipped, repeated, out of order or without a time. It counts what is
 * right, never what is wrong, because a comparison with an empty time is neither. It took up to 21 seconds on Dec 24
 * 2026, so a run asks for one month.
 */
export const nesoUrl = (id: string) => `${NESO_SQL_API}?${new URLSearchParams({
  sql: `SELECT count(*) AS n, sum(CASE WHEN a.f > 0 AND a.f < 100 THEN 1 ELSE 0 END) AS readings, min(a.dtm) AS first, max(a.dtm) AS last, sum(CASE WHEN a.f < ${NESO_LOW} OR a.f > ${NESO_HIGH} THEN 1 ELSE 0 END) AS outside, sum(CASE WHEN a.dtm < b.dtm THEN 1 ELSE 0 END) AS ordered FROM "${id}" a LEFT JOIN "${id}" b ON b._id = a._id + 1`,
}).toString()}`;

/**
 * Seconds out of range in one month's table, or null when the table is not the whole month: as many rows as the month
 * has seconds, a reading in each, the first at the month's first second, the last at its last, and every row later than
 * the one before. Times are whole seconds, so that leaves no second out and none twice.
 */
export function parseNesoMonth(body: unknown, month: string): number | null {
  const b = body as { success?: unknown; result?: { records?: unknown } };
  const rows = b?.result?.records;
  if (b?.success !== true || !Array.isArray(rows) || rows.length !== 1) return fail("neso_bad_answer");
  const r = rows[0] as Record<string, unknown>;
  const whole = (v: unknown) => (/^\d+$/.test(asText(v)) ? Number(v) : fail("neso_bad_count"));
  const [n, readings] = [whole(r.n), whole(r.readings)];
  const seconds = daysIn(month) * 86_400;
  if (n !== seconds || readings !== seconds || whole(r.ordered) !== seconds - 1) return null;
  // Midnight is written with or without its time, and the day and time are joined by a space or a T.
  const at = (v: unknown) => { const s = asText(v).replace("T", " "); return s.length === 10 ? `${s} 00:00:00` : s; };
  if (at(r.first) !== `${month} 00:00:00` || at(r.last) !== `${addDays(nextMonth(month), -1)} 23:59:59`) return null;
  const outside = whole(r.outside);
  return outside <= seconds ? outside : fail("neso_bad_count");
}

/** Places in the turn: ten years of months, each read again within 240 daily runs. */
export const NESO_TURN = 120;

/**
 * The one month a run asks for. Even slots: a month not on file, the next in turn each time, so one that never fills
 * cannot stop the others; with none missing, the newest again. Odd slots: every month in turn, on file or not, since
 * NESO has replaced a file more than two years later (December 2023, in April 2026). The turn has a fixed length and
 * counts from the oldest month, so a new month moves no other month's place in it; a place with no month yet reads the
 * newest. A daily run moves one slot on, and so does a run an hour after one that failed, so it never asks
 * the same month again.
 */
export function nesoAsk(posted: readonly string[], have: ReadonlySet<string>, slot: number): string | null {
  const months = [...posted].sort().reverse();
  if (!months.length) return null;
  const missing = months.filter((m) => !have.has(m));
  const turn = Math.floor(slot / 2);
  if (slot % 2 === 0) return missing.length ? must(missing[turn % missing.length]) : must(months[0]);
  return months[months.length - 1 - (turn % Math.max(NESO_TURN, months.length))] ?? must(months[0]);
}

/** The day and the hour, so that both the next day and the next hour are the next slot. */
export const nesoSlot = (now: number): number => Math.floor(now / 864e5) + new Date(now).getUTCHours();

/** One month a run (nesoAsk), or the month named: the Oracle's recount and the backfill name theirs. A month that is not whole is an error with its name, never a silent gap. */
export async function readNesoFrequency(f: { from: string }, ctx: HumanCtx, named?: string): Promise<Observation[]> {
  const files = parseNesoFiles(parseJson(await text(ctx, NESO_PACKAGE, "neso"), "neso"));
  const [since, newest] = [firstMonth(f.from, ctx), newestClosedMonth(ctx.now, 0)];
  const posted = [...files.keys()].filter((k) => k >= since && k <= newest);
  const month = named ?? nesoAsk(posted, ctx.have, nesoSlot(ctx.now));
  if (month === null || !posted.includes(month)) return fail(month === null ? "neso_empty" : `neso_not_posted_${month.slice(0, 7)}`);
  const value = parseNesoMonth(parseJson(await text(ctx, nesoUrl(files.get(month)!), "neso"), "neso"), month);
  return value === null ? fail(`neso_not_whole_${month.slice(0, 7)}`) : [{ period: month, value }];
}
