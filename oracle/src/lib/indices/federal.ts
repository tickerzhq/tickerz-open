/**
 * The eighth batch (Nov 18 2026): two federal numbers Kalshi already lists weekly markets on, kept as they were first
 * published. People screened at TSA airport checkpoints ($TSA, Kalshi series KXTSAW) and executive orders the
 * President signs ($EO, KXEOWEEK). Each counts the number, the unit and the week Kalshi's own contract terms name;
 * the match and the differences are in docs/Source Contracts Fringe Indexes 2026-11-12.md, the eighth batch.
 *
 * Same shape as fringe.ts: pure parsers (exported for the tests) and readers that take injected getters and return
 * one number per week. Nothing here writes. Every parser fails closed: a page or an answer that does not look like
 * the one the rule describes throws, and the week stays open.
 */
import { addDays, dayOf, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";
import { asText } from "../asText";
import { must } from "../must";

class FederalSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new FederalSourceError(code); };

const DAY = 864e5;
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
/** The day itself when it falls on `dow` (0 Sunday to 6 Saturday), or the one before it that does. */
export const onOrBefore = (day: string, dow: number) => addDays(day, -((weekday(day) - dow + 7) % 7));
/** The day itself when it falls on `dow`, or the one after it that does. */
export const onOrAfter = (day: string, dow: number) => addDays(day, (dow - weekday(day) + 7) % 7);

/** Every week key from `first` through `last`, both included, seven days apart. */
function weekKeys(first: string, last: string): string[] {
  const out: string[] = [];
  for (let w = first; w <= last; w = addDays(w, 7)) out.push(w);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// $TSA: people screened at TSA checkpoints a day, the week's average, Monday to Sunday
// ---------------------------------------------------------------------------------------------------------------

/** This year's days, newest first. Past years have a page each, oldest first. */
export const TSA_PAGE = "https://www.tsa.gov/travel/passenger-volumes";
export const tsaYearPage = (year: number) => `${TSA_PAGE}/${year}`;
/**
 * TSA posts Monday to Friday by 9 a.m. ET (a holiday week can be a day late), so Saturday and Sunday land on Monday. A
 * page whose newest day is older than this has stopped, and the read fails instead of printing an old week as new.
 */
export const TSA_STALE_DAYS = 6;
/** Past-year pages read in one run, newest first. The backfill to 2019 takes three runs. */
export const TSA_YEARS_PER_RUN = 3;
/** The newest weeks read again on every run, so a day TSA corrects before the next week is kept as a revision. */
export const TSA_REREAD_WEEKS = 2;
/** No day on record passed 3.2 million; Kalshi's strikes stop at 10 million. A cell above this is a misread. */
export const TSA_MAX_DAY = 10_000_000;

const decode = (s: string) =>
  s.replace(/&nbsp;|&#160;|&#xa0;/gi, " ").replace(/&#0*44;|&#x2c;/gi, ",").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const cellText = (html: string) => decode(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

/**
 * The daily table of a TSA checkpoint page: a header row "Date | Numbers", then one row per day ("11/17/2026 |
 * 1,956,731"). Read from the text of each row's cells, so the classes and wrappers around them do not matter. Exactly
 * one table may carry that header. Fails closed on a row of another shape, a date that is not a day, a number that is
 * not a whole count inside (0, TSA_MAX_DAY), or one day given two numbers. Keyed by the ISO day.
 */
export function parseTsaPage(html: string): Map<string, number> {
  const tables = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)].map((m) => must(m[1]));
  const rowsOf = (table: string) =>
    [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((tr) => [...must(tr[1]).matchAll(/<t([dh])\b[^>]*>([\s\S]*?)<\/t\1>/gi)].map((c) => cellText(must(c[2]))));
  const isHeader = (cells: string[]) => cells.length === 2 && must(cells[0]).toLowerCase() === "date" && must(cells[1]).toLowerCase() === "numbers";
  const ours = tables.map(rowsOf).filter((rows) => rows.some(isHeader));
  if (ours.length !== 1) return fail(ours.length ? "tsa_two_tables" : "tsa_no_table");
  const out = new Map<string, number>();
  for (const cells of must(ours[0])) {
    if (!cells.length || isHeader(cells)) continue;
    if (cells.length !== 2) return fail("tsa_bad_row");
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(must(cells[0]));
    if (!m) return fail("tsa_bad_date");
    const day = `${m[3]}-${must(m[1]).padStart(2, "0")}-${must(m[2]).padStart(2, "0")}`;
    if (!isDay(day)) return fail("tsa_bad_date");
    if (!/^\d{1,3}(,\d{3})*$|^\d+$/.test(must(cells[1]))) return fail("tsa_bad_number");
    const n = Number(must(cells[1]).replace(/,/g, ""));
    if (!(n > 0 && n < TSA_MAX_DAY)) return fail("tsa_bad_number");
    const had = out.get(day);
    if (had !== undefined && had !== n) return fail("tsa_duplicate_day");
    out.set(day, n);
  }
  return out;
}

/**
 * Weekly averages, Monday to Sunday, keyed by the Sunday: the seven daily numbers summed, divided by seven and rounded
 * to the nearest integer (Kalshi's TSAW terms). Only a week with all seven days in prints; a sum of whole numbers over
 * seven never falls on a half, so the rounding has one answer.
 */
export function tsaWeeks(days: ReadonlyMap<string, number>, sundays: readonly string[]): Observation[] {
  const out: Observation[] = [];
  for (const sun of sundays) {
    let sum = 0;
    let whole = true;
    for (let i = 6; i >= 0; i--) {
      const v = days.get(addDays(sun, -i));
      if (v === undefined) { whole = false; break; }
      sum += v;
    }
    if (whole) out.push({ period: sun, value: Math.round(sum / 7) });
  }
  return out;
}

async function tsaPage(ctx: HumanCtx, url: string): Promise<{ status: number; html: string }> {
  const res = await ctx.get(url, { accept: "text/html" }, { timeoutMs: 20_000 });
  return { status: res.status, html: res.text };
}

/**
 * $TSA. The main page every run (this year's days); past years' pages only for days a wanted week still lacks: the
 * weeks not on file and the newest TSA_REREAD_WEEKS. A past-year page that answers 404 is skipped (TSA has not made it
 * yet, in early January), and its weeks wait. Weeks are keyed by the Sunday they end on, from `from`.
 */
export async function readTsaWeekly(f: { from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const today = dayOf(ctx.now);
  const windowStart = dayOf(ctx.now - ctx.window * DAY);
  const first = onOrAfter(f.from > windowStart ? f.from : windowStart, 0);
  // The newest Sunday before today: its week has ended. Whether its Sunday is posted yet, the table says.
  const last = onOrBefore(addDays(today, -1), 0);
  const sundays = weekKeys(first, last);

  const main = await tsaPage(ctx, TSA_PAGE);
  if (main.status !== 200) fail(`tsa_http_${main.status}`);
  const days = parseTsaPage(main.html);
  const newest = [...days.keys()].sort().pop();
  if (!newest || newest < addDays(today, -TSA_STALE_DAYS)) fail("tsa_behind");

  const wanted = sundays.filter((s, i) => !ctx.have.has(s) || i >= sundays.length - TSA_REREAD_WEEKS);
  const years = new Set<number>();
  for (const s of wanted) for (let i = 0; i < 7; i++) {
    const d = addDays(s, -i);
    if (!days.has(d)) years.add(Number(d.slice(0, 4)));
  }
  // This year's days are the main page's; a page for this year does not exist until it is over.
  years.delete(Number(today.slice(0, 4)));
  // The year pages are asked for together: the run gives a source 28 s.
  const picked = [...years].sort((a, b) => b - a).slice(0, TSA_YEARS_PER_RUN);
  const pages = await Promise.all(picked.map((year) => tsaPage(ctx, tsaYearPage(year))));
  for (const [i, year] of picked.entries()) {
    const res = pages[i];
    if (must(res).status === 404) continue;
    if (must(res).status !== 200) fail(`tsa_http_${must(res).status}`);
    for (const [d, n] of parseTsaPage(must(res).html)) {
      if (Number(d.slice(0, 4)) !== year) fail("tsa_year_mismatch");
      const had = days.get(d);
      if (had !== undefined && had !== n) fail("tsa_pages_disagree");
      days.set(d, n);
    }
  }
  const out = tsaWeeks(days, sundays);
  if (!out.length) fail("tsa_no_week");
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// $EO: executive orders signed per week, Sunday to Saturday, from the Federal Register's API
// ---------------------------------------------------------------------------------------------------------------

/**
 * FederalRegister.gov limits programmatic access to this API (its own words, Nov 18 2026: "programmatic access to
 * these sites is limited to access to our extensive developer APIs"). No key. A query with no condition at all was
 * refused on Nov 18 2026, so every query here carries one.
 */
export const FR_API = "https://www.federalregister.gov/api/v1/documents.json";
/** The API's largest page. 958 orders were signed from Jan 2009 to Nov 18 2026: one page now, two within a year. */
export const FR_PAGE_SIZE = 1000;
export const FR_MAX_PAGES = 5;
/**
 * The Federal Register publishes every federal business day. Nothing published in this many days (the longest
 * holiday gap is four) means the API has stopped, and a run of zero-order weeks would be a stopped source, not a
 * quiet President.
 */
export const FR_STALE_DAYS = 7;

/** Executive orders signed on or after `since`, the fields the count needs, oldest first. */
export function frOrdersUrl(since: string): string {
  const p = new URLSearchParams();
  p.append("conditions[presidential_document_type]", "executive_order");
  p.append("conditions[signing_date][gte]", since);
  for (const field of ["executive_order_number", "signing_date", "publication_date", "document_number"]) p.append("fields[]", field);
  p.append("per_page", String(FR_PAGE_SIZE));
  p.append("order", "oldest");
  return `${FR_API}?${p.toString()}`;
}

/** The newest document of any kind published on or after `since`: proof the API is current. */
export function frFreshUrl(since: string): string {
  const p = new URLSearchParams();
  p.append("conditions[publication_date][gte]", since);
  p.append("fields[]", "publication_date");
  p.append("per_page", "1");
  p.append("order", "newest");
  return `${FR_API}?${p.toString()}`;
}

export type FrOrder = { number: number; signed: string; document: string };

/**
 * One page of the API's answer: { count, next_page_url, results: [{ executive_order_number, signing_date, ... }] }.
 * A document without an order number is left out (Kalshi counts numbered orders only); a number that is not whole, or
 * a signing date that is not a day, fails.
 */
export function parseFrPage(body: unknown): { count: number; next: string | null; orders: FrOrder[]; seen: number } {
  const b = body as { count?: unknown; next_page_url?: unknown; results?: unknown };
  if (!b || typeof b.count !== "number" || !Number.isInteger(b.count) || b.count < 0) return fail("fr_bad_shape");
  // An empty answer has no results key at all.
  const results = b.results === undefined && b.count === 0 ? [] : b.results;
  if (!Array.isArray(results)) return fail("fr_bad_shape");
  const orders: FrOrder[] = [];
  for (const r of results as Record<string, unknown>[]) {
    const raw = r?.executive_order_number;
    if (raw === null || raw === undefined || raw === "") continue;
    const number = Number(raw);
    if (!Number.isInteger(number) || number <= 0) return fail("fr_bad_number");
    const signed = asText(r.signing_date);
    if (!isDay(signed)) return fail("fr_bad_signing_date");
    orders.push({ number, signed, document: asText(r.document_number) });
  }
  const next = typeof b.next_page_url === "string" && b.next_page_url ? b.next_page_url : null;
  return { count: b.count, next, orders, seen: results.length };
}

/**
 * Orders per Sunday to Saturday week of signing date, keyed by the Saturday, a week with none a true zero. An order
 * number published twice (a correction, a republication) counts once; the same number with two signing dates fails.
 */
export function frWeeks(orders: readonly FrOrder[], saturdays: readonly string[]): Observation[] {
  const signedBy = new Map<number, string>();
  for (const o of orders) {
    const had = signedBy.get(o.number);
    if (had !== undefined && had !== o.signed) return fail("fr_order_conflict");
    signedBy.set(o.number, o.signed);
  }
  const perWeek = new Map<string, number>();
  for (const signed of signedBy.values()) {
    const sat = onOrAfter(signed, 6);
    perWeek.set(sat, (perWeek.get(sat) ?? 0) + 1);
  }
  return saturdays.map((s) => ({ period: s, value: perWeek.get(s) ?? 0 }));
}

async function frJson(ctx: HumanCtx, url: string): Promise<unknown> {
  const res = await ctx.get(url, { accept: "application/json" }, { timeoutMs: 20_000 });
  if (res.status !== 200) fail(`fr_http_${res.status}`);
  try {
    return JSON.parse(res.text);
  } catch {
    return fail("fr_bad_json");
  }
}

/**
 * $EO. A week prints `settleDays` after its Saturday, when Kalshi's latest expiration for it has passed (its EOPERIOD
 * terms: two weeks after the period ends); by then 287 of the 289 weeks with an order since 2017 were complete. Every
 * week from `from` is read on every run: the whole list is one request.
 */
export async function readFrExecutiveOrders(f: { from: string; settleDays: number }, ctx: HumanCtx): Promise<Observation[]> {
  const today = dayOf(ctx.now);
  const fresh = parseFreshness(await frJson(ctx, frFreshUrl(addDays(today, -FR_STALE_DAYS))));
  if (!fresh || fresh < addDays(today, -FR_STALE_DAYS)) fail("fr_behind");

  const windowStart = dayOf(ctx.now - ctx.window * DAY);
  const since = onOrAfter(f.from > windowStart ? f.from : windowStart, 0);
  const orders: FrOrder[] = [];
  let url: string | null = frOrdersUrl(since);
  let count = -1;
  let seen = 0;
  for (let page = 0; url; page++) {
    if (page >= FR_MAX_PAGES) fail("fr_too_many_pages");
    if (!url.startsWith("https://www.federalregister.gov/api/v1/documents")) fail("fr_bad_next_page");
    const p = parseFrPage(await frJson(ctx, url));
    if (count < 0) count = p.count;
    else if (p.count !== count) fail("fr_count_moved");
    orders.push(...p.orders);
    seen += p.seen;
    url = p.next;
  }
  // The API's count is of documents, numbered or not: every one must have come back, or a page was cut short.
  if (seen !== count) fail("fr_count_mismatch");

  // The newest Saturday at least settleDays + 1 days back: its week has passed Kalshi's latest expiration.
  const last = onOrBefore(addDays(today, -(f.settleDays + 1)), 6);
  const first = addDays(since, 6);
  if (last < first) return [];
  return frWeeks(orders, weekKeys(first, last));
}

/** The publication date of the one document a freshness query returns, or null when it returned none. */
export function parseFreshness(body: unknown): string | null {
  const b = body as { count?: unknown; results?: unknown };
  if (!b || typeof b.count !== "number") return fail("fr_bad_shape");
  if (b.count === 0) return null;
  const r = Array.isArray(b.results) ? (b.results[0] as { publication_date?: unknown } | undefined) : undefined;
  const d = asText(r?.publication_date);
  return isDay(d) ? d : fail("fr_bad_shape");
}
