/**
 * The human indexes: readers for the numbers nobody files under finance. Porn in the web's top 1,000, chatbots that
 * will be your friend, what New York bet on its phone, debt collector complaints, gun background checks, the bar tab
 * in Texas, overdose deaths, loneliness, shelter beds, mental health visits to the emergency room.
 *
 * Same shape as fetchers.ts: pure parsers (exported for the tests), and readers that take injected getters and
 * return observations, one number per period. Nothing here writes. Every parser fails closed: a file that does not
 * look like the file the rule describes throws, and the period stays open.
 *
 * Period keys. A month is the first of that month. A week is the day the publisher says it ends on (New York: a
 * Sunday) or the Saturday that closes a Sunday to Saturday week counted by Tickerz (complaints).
 */
import { gunzipSync, constants as zlibConstants } from "node:zlib";
// Relative, not "@/": the public recount (tickerz-open) has no path alias and copies this file byte for byte.
import LISTS from "../../data/indices/crux-lists-v1.json";
import { pdfPieces, pdfRows } from "../pdfText";
import { excelSerialToDay, readXlsx } from "../xlsxLite";
import { USER_AGENT, addDays, askPatiently, dayOf, type Getter, type Observation } from "./fetchers";
import { asText } from "../asText";
import { must } from "../must";

/** A getter for files that are not text: a workbook, a PDF, a gzip. `range` asks for the first bytes only. */
export type BytesGetter = (url: string, opts?: { timeoutMs?: number; range?: [number, number] }) => Promise<{ status: number; bytes: Uint8Array; /** The file's own Last-Modified header. */ modified?: string | null }>;

export const fetchBytes: BytesGetter = async (url, opts = {}) => {
  const headers: Record<string, string> = { "user-agent": USER_AGENT };
  if (opts.range) headers.range = `bytes=${opts.range[0]}-${opts.range[1]}`;
  const res = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(opts.timeoutMs ?? 25_000) });
  return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()), modified: res.headers.get("last-modified") };
};

export type HumanCtx = {
  now: number;
  get: Getter;
  bytes: BytesGetter;
  /** Days of history wanted. */
  window: number;
  /** Periods already on file, so a reader that pays one request per period asks only for what is missing. */
  have: ReadonlySet<string>;
};

class HumanSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new HumanSourceError(code); };

const monthKey = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}-01`;
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Run `fn` over `items`, at most `n` at a time, in order. */
async function pooled<T, R>(items: readonly T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = Array.from<R>({ length: items.length });
  const queue = items.entries();
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    for (let r = queue.next(); !r.done; r = queue.next()) {
      const [i, item] = r.value;
      out[i] = await fn(item);
    }
  }));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Chrome's top sites (CrUX): $GOON and $AIGF
// ---------------------------------------------------------------------------------------------------------------

/** The first month the public copy of the list carries. */
export const CRUX_FIRST_MONTH = "2021-02-01";
/** The first bytes of a month's file hold the top 10,000 with room to spare (the file is sorted by rank bucket). */
export const CRUX_HEAD_BYTES = 420_000;
/** New months asked for in one run, newest first, so a first run never spends the cron's minute on history. */
export const CRUX_MONTHS_PER_RUN = 18;

const hostOf = (origin: string) => origin.replace(/^[a-z]+:\/\//i, "").replace(/[:/].*$/, "").toLowerCase();

/** Whether a host is an adult site under list version 1: a token in the name, or a label that starts with a prefix, and no exclude token. */
export function isAdultHost(host: string): boolean {
  const h = host.toLowerCase();
  const a = LISTS.adult;
  if (a.exclude.some((e) => h.includes(e))) return false;
  if (a.tokens.some((t) => h.includes(t))) return true;
  return h.split(".").some((label) => a.labelPrefixes.some((p) => label.length > p.length + 1 && label.startsWith(p)));
}

/** The companion site a host belongs to (the listed site itself or a subdomain of it), or null. */
export function companionSiteOf(host: string): string | null {
  const h = host.toLowerCase();
  return LISTS.companion.sites.find((s) => h === s || h.endsWith(`.${s}`)) ?? null;
}

/** Anguilla's second-level names: a site under one of them is named by its last three labels. */
const DOTAI_SECOND_LEVEL = ["com", "net", "org", "off"];

/**
 * The .ai name a host belongs to, or null when the host does not end in .ai ($DOTAI, Dec 7 2026). The name is the
 * last two labels (claude.ai for www.claude.ai), or the last three under com.ai, net.ai, org.ai and off.ai. A fixed
 * rule, no list of sites: it counts the address, not what the site does.
 */
export function dotAiNameOf(host: string): string | null {
  const labels = host.toLowerCase().replace(/\.$/, "").split(".");
  if (labels.length < 2 || labels[labels.length - 1] !== "ai" || !labels[labels.length - 2]) return null;
  const n = DOTAI_SECOND_LEVEL.includes(must(labels[labels.length - 2])) ? 3 : 2;
  if (labels.length < n) return null;
  return labels.slice(-n).join(".");
}

/**
 * The origins of a CrUX top list file ranked `top` or better. The file is "origin,rank" sorted by rank bucket
 * (1000, 5000, 10000, 50000 and so on), so the head of the file is enough. `complete` is true only when a row past
 * `top` was seen, which proves no row at `top` or better is missing from a partial read.
 */
export function parseCruxHead(text: string, top: number): { hosts: string[]; complete: boolean } {
  const lines = text.split("\n");
  if (!/^origin,rank\s*$/.test(lines[0] ?? "")) fail("crux_bad_header");
  const hosts: string[] = [];
  let complete = false;
  // The last line of a partial read may be cut: it is never read.
  for (const line of lines.slice(1, -1)) {
    const cut = line.lastIndexOf(",");
    if (cut < 0) continue;
    const rank = Number(line.slice(cut + 1));
    if (!Number.isFinite(rank)) continue;
    if (rank > top) { complete = true; break; }
    hosts.push(hostOf(line.slice(0, cut)));
  }
  return { hosts, complete };
}

/**
 * One month's level from the head of its file. adult: origins in the top `top`. companion: listed sites with an
 * origin there. Null when the bucket does not hold exactly `top` origins: Chrome publishes exactly that many, and
 * one month of the public copy (May 2022: 904 and 8,710) is short, so that month has no reading, never a low one.
 * A read that stops before the next bucket proves nothing and is an error.
 */
export function cruxLevel(text: string, list: "adult" | "companion" | "dotai", top: number): number | null {
  const { hosts, complete } = parseCruxHead(text, top);
  if (!complete) fail(`crux_rows_${hosts.length}`);
  if (hosts.length !== top) return null;
  if (list === "adult") return hosts.filter(isAdultHost).length;
  if (list === "dotai") return new Set(hosts.map(dotAiNameOf).filter((s): s is string => s != null)).size;
  return new Set(hosts.map(companionSiteOf).filter((s): s is string => s != null)).size;
}

export const cruxUrl = (scope: string, period: string) =>
  `https://raw.githubusercontent.com/zakird/crux-top-lists/main/data/${scope}/${period.slice(0, 4)}${period.slice(5, 7)}.csv.gz`;

function gunzipHead(bytes: Uint8Array): string {
  try {
    return gunzipSync(bytes, { finishFlush: zlibConstants.Z_SYNC_FLUSH }).toString("utf8");
  } catch {
    return fail("crux_bad_gzip");
  }
}

const cruxMemo = new Map<string, { at: number; text: Promise<string | null> }>();

/** The head of one month's file as text, or null when the month is not published yet (404). Shared for a minute: two indexes read the same file. */
function cruxHead(ctx: Pick<HumanCtx, "bytes" | "now">, scope: string, period: string): Promise<string | null> {
  const url = cruxUrl(scope, period);
  const hit = cruxMemo.get(url);
  if (hit && Math.abs(ctx.now - hit.at) < 60_000) return hit.text;
  const text = (async () => {
    const res = await ctx.bytes(url, { range: [0, CRUX_HEAD_BYTES - 1], timeoutMs: 12_000 });
    if (res.status === 404) return null;
    if (res.status !== 200 && res.status !== 206) return fail(`crux_http_${res.status}`);
    return gunzipHead(res.bytes);
  })();
  cruxMemo.set(url, { at: ctx.now, text });
  text.catch(() => cruxMemo.delete(url));
  return text;
}

function monthsBack(now: number, from: string): string[] {
  const out: string[] = [];
  const d = new Date(now);
  let y = d.getUTCFullYear();
  let m = d.getUTCMonth() + 1;
  for (;;) {
    const key = monthKey(y, m);
    if (key < from) break;
    out.push(key);
    m--;
    if (m === 0) { m = 12; y--; }
  }
  return out;
}

/**
 * Months of a CrUX count. Each run asks for the newest three months (Chrome publishes a month in the second week of
 * the next, and has corrected a month after the fact) and for months not yet on file, newest first, at most
 * CRUX_MONTHS_PER_RUN, so the history fills over a few runs.
 */
export async function readCrux(f: { list: "adult" | "companion" | "dotai"; scope: string; top: number }, ctx: HumanCtx): Promise<Observation[]> {
  const from = [CRUX_FIRST_MONTH, dayOf(ctx.now - ctx.window * 864e5).slice(0, 8) + "01"].sort().pop()!;
  const months = monthsBack(ctx.now, from);
  const want = [...months.slice(0, 3), ...months.slice(3).filter((p) => !ctx.have.has(p)).slice(0, CRUX_MONTHS_PER_RUN)];
  const read = await pooled(want, 6, async (period) => {
    const text = await cruxHead(ctx, f.scope, period);
    const value = text == null ? null : cruxLevel(text, f.list, f.top);
    return value == null ? null : { period, value };
  });
  const obs = read.filter((o): o is { period: string; value: number } => o != null);
  if (!obs.length) fail("crux_no_month");
  return obs.sort((a, b) => (a.period < b.period ? -1 : 1));
}

// ---------------------------------------------------------------------------------------------------------------
// New York mobile sports wagering, weekly: $TILT
// ---------------------------------------------------------------------------------------------------------------

export const NY_SPORTS_URL = "https://gaming.ny.gov/statewide-sports-wagering-weekly-report-excel";

/**
 * Handle by week from the Gaming Commission's statewide workbook: one sheet per fiscal year, a "Week-Ending" column
 * of dates, then "Handle" and "GGR" (what the books kept). Returns handle and hold keyed by the week-ending day.
 */
export function parseNySports(file: Uint8Array): { handle: Map<string, number>; hold: Map<string, number> } {
  const handle = new Map<string, number>();
  const hold = new Map<string, number>();
  for (const sheet of readXlsx(file)) {
    const head = sheet.rows.find((r) => String(r.cells.A ?? "").trim().toLowerCase() === "week-ending");
    if (!head) continue;
    const col = (name: string) => Object.entries(head.cells).find(([, v]) => String(v ?? "").trim().toLowerCase() === name)?.[0];
    const hCol = col("handle");
    const gCol = col("ggr");
    if (!hCol) fail("ny_no_handle_column");
    for (const row of sheet.rows) {
      if (row.r <= head.r) continue;
      const day = excelSerialToDay(row.cells.A);
      const h = row.cells[hCol!];
      if (!day || typeof h !== "number" || !(h > 0)) continue;
      handle.set(day, Math.round(h * 100) / 100);
      const g = gCol ? row.cells[gCol] : null;
      if (typeof g === "number") hold.set(day, Math.round(g * 100) / 100);
    }
  }
  if (handle.size < 20) fail(`ny_weeks_${handle.size}`);
  return { handle, hold };
}

export async function readNySports(ctx: HumanCtx): Promise<Observation[]> {
  const res = await ctx.bytes(NY_SPORTS_URL, { timeoutMs: 20_000 });
  if (res.status !== 200) fail(`ny_http_${res.status}`);
  const since = dayOf(ctx.now - ctx.window * 864e5);
  const today = dayOf(ctx.now);
  return [...parseNySports(res.bytes).handle]
    .filter(([p]) => p >= since && p < today)
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([period, value]) => ({ period, value }));
}

// ---------------------------------------------------------------------------------------------------------------
// CFPB complaints by week: $BROKE
// ---------------------------------------------------------------------------------------------------------------

export const CFPB_API = "https://www.consumerfinance.gov/data-research/consumer-complaints/search/api/v1/";
/** Weeks asked for again on every run: a complaint is published after the company answers, or after 15 days. */
export const CFPB_REREAD_WEEKS = 8;
export const CFPB_WEEKS_PER_RUN = 20;
/** No new week is asked for after this long (the run gives each source 28 s). Weeks not reached wait for the next run. */
export const CFPB_RUN_MS = 18_000;
/** A request that starts late gets only what is left of this, so a source never runs past the run's 28 s budget. */
export const CFPB_LAST_ANSWER_MS = 26_000;
/**
 * Requests in flight to the CFPB API at once, across every CFPB index in the process. The API answers one request
 * after another (Dec 16 2026: 15 at once took 7 to 20 s each; the 04:40 run that first read $LATER, $SCAMMED and $SHARK
 * together, 5 each, timed out on every one), so the readers share these slots instead of each sending its own five.
 * Each reader asks one period at a time, so three readers run side by side and none waits behind another's queue
 * (Codex on #1949: with three each, the first reader took every slot and the third's window ran out unasked).
 */
export const CFPB_SLOTS = 3;
let cfpbBusy = 0;
const cfpbWaiting: (() => void)[] = [];
async function cfpbSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (cfpbBusy >= CFPB_SLOTS) await new Promise<void>((go) => cfpbWaiting.push(go));
  else cfpbBusy++;
  try {
    return await fn();
  } finally {
    const next = cfpbWaiting.shift();
    if (next) next();
    else cfpbBusy--;
  }
}
/**
 * The order a CFPB reader asks in: the periods it reads again (newest first) and the missing older ones, taken in turn,
 * so a slow run that ends early still adds history. Asked one at a time, eight rereads first could fill the window on
 * every run and no older period would ever be asked (Codex on #1949, at 3 s a request).
 */
export function cfpbTurns<T>(reread: readonly T[], missing: readonly T[]): T[] {
  const out: T[] = [];
  const a = reread.values(), b = missing.values();
  for (let x = a.next(), y = b.next(); !x.done || !y.done; x = a.next(), y = b.next()) {
    if (!x.done) out.push(x.value);
    if (!y.done) out.push(y.value);
  }
  return out;
}

/** The most CFPB requests in flight at once since the process started, for the test. */
export let cfpbPeak = 0;

/** The Saturday on or after a day. */
export function saturdayOf(day: string): string {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, (6 - dow + 7) % 7);
}

/** The complaint count in a search answer, or a thrown error when the answer is not the API's shape or says its data is stale. */
export function parseCfpbTotal(body: unknown): number {
  const b = body as { hits?: { total?: { value?: unknown; relation?: unknown } }; _meta?: { is_data_stale?: unknown; has_data_issue?: unknown } };
  const v = b?.hits?.total?.value;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return fail("cfpb_bad_shape");
  if (b.hits?.total?.relation !== "eq") return fail("cfpb_inexact_total");
  if (b._meta?.is_data_stale === true || b._meta?.has_data_issue === true) return fail("cfpb_stale");
  return v;
}

/** What a CFPB count asks for: one product, several (each "Product" or "Product•Sub-product"), or a list of companies, and an issue with a product. */
export type CfpbFilter = { product?: string; products?: readonly string[]; companies?: readonly string[]; issue?: string };

/**
 * The search filter of a count: one product, several products ($SHARK: the API reads "Product•Sub-product" and any of
 * the products asked), or a list of companies ($LATER), which the API reads as any of them; and with a product, one
 * issue ($SCAMMED). Exactly one of product, products and companies: the registry never names two.
 */
export function cfpbFilter(f: CfpbFilter): [string, string][] {
  const named = [f.product, f.products?.length, f.companies?.length].filter(Boolean).length;
  if (named > 1) return fail("cfpb_product_and_companies");
  if (f.issue && f.companies?.length) return fail("cfpb_issue_without_product");
  const issue: [string, string][] = f.issue ? [["issue", f.issue]] : [];
  if (f.product) return [["product", f.product], ...issue];
  if (f.products?.length) return [...f.products.map((p): [string, string] => ["product", p]), ...issue];
  if (f.companies?.length) return f.companies.map((c): [string, string] => ["company", c]);
  return fail("cfpb_no_filter");
}

/** One count of complaints received from `min` to `max`, both inclusive. Null when the request fails (left for the next run). */
async function cfpbCount(filter: [string, string][], min: string, max: string, ctx: HumanCtx, errors: Error[], started: number): Promise<number | null> {
  // Both ends are inclusive at the API (checked Nov 12 2026: min and max on one day return that day alone).
  const params = new URLSearchParams([["size", "0"], ["no_aggs", "true"], ...filter, ["date_received_min", min], ["date_received_max", max]]);
  let res: { status: number; text: string } | null;
  try {
    res = await cfpbSlot(async () => {
      // A request whose turn comes after the reader's window is not sent: the period waits for the next run.
      const left = started + CFPB_LAST_ANSWER_MS - Date.now();
      if (Date.now() - started > CFPB_RUN_MS || left < 2_000) return null;
      cfpbPeak = Math.max(cfpbPeak, cfpbBusy);
      return ctx.get(`${CFPB_API}?${params.toString()}`, {}, { timeoutMs: Math.min(12_000, left) });
    });
    if (res === null) return null;
    if (res.status !== 200) fail(`cfpb_http_${res.status}`);
  } catch (e) {
    errors.push(e as Error);
    return null;
  }
  let body: unknown;
  try { body = JSON.parse(res.text); } catch { return fail("cfpb_bad_json"); }
  return parseCfpbTotal(body);
}

/**
 * Complaints on one product (or against a list of companies) received in each Sunday to Saturday week, keyed by the Saturday. One request per week:
 * the weeks still filling in on every run, and weeks not on file, newest first. `trailing` newest complete weeks
 * are left out by the caller's rule (the registry's trailingPartial), applied here because the weeks are ours.
 */
export async function readCfpbWeekly(f: CfpbFilter, ctx: HumanCtx, trailing: number): Promise<Observation[]> {
  const filter = cfpbFilter(f);
  const today = dayOf(ctx.now);
  // The newest week that has ended: its Saturday is before today.
  let sat = saturdayOf(today);
  while (sat >= today) sat = addDays(sat, -7);
  const since = dayOf(ctx.now - ctx.window * 864e5);
  const weeks: string[] = [];
  for (let w = addDays(sat, -7 * trailing); w >= since; w = addDays(w, -7)) weeks.push(w);
  const want = cfpbTurns(weeks.slice(0, CFPB_REREAD_WEEKS), weeks.slice(CFPB_REREAD_WEEKS).filter((w) => !ctx.have.has(w)).slice(0, CFPB_WEEKS_PER_RUN));
  // A week whose request fails or times out is left for the next run; the weeks that answered still print. Only when
  // no week answers does the read fail, with the first error. A count the API marks stale or inexact still fails the
  // whole read (parseCfpbTotal throws, outside the catch).
  const started = Date.now();
  const errors: Error[] = [];
  const read = await pooled(want, 1, async (week): Promise<Observation | null> => {
    if (Date.now() - started > CFPB_RUN_MS) return null;
    const value = await cfpbCount(filter, addDays(week, -6), week, ctx, errors, started);
    return value == null ? null : { period: week, value };
  });
  const obs = read.filter((o): o is Observation => o !== null);
  if (!obs.length && errors.length) throw errors[0];
  // No period answered and none failed: every turn came after the window. A failure the run reports and retries, never
  // a clean read of nothing.
  if (!obs.length && want.length) fail("cfpb_no_turn");
  return obs.sort((a, b) => (a.period < b.period ? -1 : 1));
}

/** Months asked for again on every run: a complaint is published after the company answers, or after 15 days. */
export const CFPB_REREAD_MONTHS = 3;
export const CFPB_MONTHS_PER_RUN = 24;

/** The first of the month `n` months from `month` (YYYY-MM-01). */
const monthPlus = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(must(y), must(m) - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
};

/**
 * Complaints received in each calendar month from `from`, keyed by the first of the month ($SCAMMED). A month prints
 * once `lagDays` have passed since it ended, as a week prints three weeks after it ends; it still rises a little as
 * late complaints are published, so the newest months are read again every run. One request per month.
 */
export async function readCfpbMonthly(f: CfpbFilter & { from: string; lagDays: number }, ctx: HumanCtx): Promise<Observation[]> {
  const filter = cfpbFilter(f);
  const today = dayOf(ctx.now);
  const since = dayOf(ctx.now - ctx.window * 864e5).slice(0, 8) + "01";
  const first = f.from > since ? f.from : since;
  const months: string[] = [];
  // Newest first: a month whose last day is lagDays or more before today.
  for (let m = monthPlus(today.slice(0, 8) + "01", -1); m >= first; m = monthPlus(m, -1)) {
    if (addDays(monthPlus(m, 1), f.lagDays - 1) <= today) months.push(m);
  }
  const want = cfpbTurns(months.slice(0, CFPB_REREAD_MONTHS), months.slice(CFPB_REREAD_MONTHS).filter((m) => !ctx.have.has(m)).slice(0, CFPB_MONTHS_PER_RUN));
  const started = Date.now();
  const errors: Error[] = [];
  const read = await pooled(want, 1, async (month): Promise<Observation | null> => {
    if (Date.now() - started > CFPB_RUN_MS) return null;
    const value = await cfpbCount(filter, month, addDays(monthPlus(month, 1), -1), ctx, errors, started);
    return value == null ? null : { period: month, value };
  });
  const obs = read.filter((o): o is Observation => o !== null);
  if (!obs.length && errors.length) throw errors[0];
  // No period answered and none failed: every turn came after the window. A failure the run reports and retries, never
  // a clean read of nothing.
  if (!obs.length && want.length) fail("cfpb_no_turn");
  return obs.sort((a, b) => (a.period < b.period ? -1 : 1));
}

// ---------------------------------------------------------------------------------------------------------------
// FBI NICS background checks, monthly, from the PDF: $STRAPPED
// ---------------------------------------------------------------------------------------------------------------

export const NICS_URL = "https://www.fbi.gov/file-repository/cjis/nics_firearm_checks_-_month_year.pdf";

const wholeNumber = (s: string): number | null => (/^\d{1,3}(,\d{3})*$|^\d+$/.test(s) ? Number(s.replace(/,/g, "")) : null);

/**
 * Checks by month from the FBI's "month/year" table. Each row is a year, twelve months and a grand total; the
 * current year has only the months so far. A row counts only when its months add up to its own grand total, so a
 * misread digit can never print. 1998 (the program's first two months, laid out apart) is not read.
 * nicsRow is the rule for one row: its year and months, or null when the row is not a year whose months add up.
 */
export function nicsRow(cells: readonly string[]): { year: number; months: number[] } | null {
  const yi = cells.findIndex((c) => /^(19|20)\d\d$/.test(c));
  if (yi < 0) return null;
  const nums = cells.filter((_, i) => i !== yi).map(wholeNumber);
  if (nums.some((n) => n == null) || nums.length < 2 || nums.length > 13) return null;
  const months = nums.slice(0, -1) as number[];
  const total = nums[nums.length - 1] as number;
  if (months.some((m) => m <= 0) || months.reduce((a, b) => a + b, 0) !== total) return null;
  return { year: Number(cells[yi]), months };
}

export function parseNics(file: Uint8Array): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of pdfRows(pdfPieces(file))) {
    const r = nicsRow(row.cells.map((c) => c.text));
    if (r) r.months.forEach((v, i) => out.set(monthKey(r.year, i + 1), v));
  }
  if (out.size < 24) fail(`nics_months_${out.size}`);
  return out;
}

export async function readNics(ctx: HumanCtx): Promise<Observation[]> {
  const res = await ctx.bytes(NICS_URL, { timeoutMs: 25_000 });
  if (res.status !== 200) fail(`nics_http_${res.status}`);
  const since = dayOf(ctx.now - ctx.window * 864e5);
  // A month is in the file only after it has ended, so the current month can never appear; one that does is dropped.
  const thisMonth = dayOf(ctx.now).slice(0, 8) + "01";
  return [...parseNics(res.bytes)]
    .filter(([p]) => p >= since && p < thisMonth)
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([period, value]) => ({ period, value }));
}

// ---------------------------------------------------------------------------------------------------------------
// Socrata series: Texas bar receipts ($LASTCALL), CDC overdose deaths ($OD), mental health ER visits ($SAD),
// New York City's shelter census ($SHELTER)
// ---------------------------------------------------------------------------------------------------------------

const rowsOf = (res: { status: number; text: string }, what: string): Record<string, unknown>[] => {
  if (res.status !== 200) fail(`${what}_http_${res.status}`);
  let body: unknown;
  try { body = JSON.parse(res.text); } catch { return fail(`${what}_bad_json`); }
  if (!Array.isArray(body)) return fail(`${what}_bad_shape`);
  return body as Record<string, unknown>[];
};
const soql = (domain: string, dataset: string, q: Record<string, string>) => `https://${domain}/resource/${dataset}.json?${new URLSearchParams(q).toString()}`;

/** A Texas month prints once its report count reaches this share of the median of the three months before it. */
export const TX_COMPLETE_SHARE = 0.95;
/** Only the newest months can still be filling in. Older months print whatever their count (bars closed in April 2020). */
export const TX_FILLING_MONTHS = 4;

/**
 * Texas mixed beverage gross receipts by month. Each bar and restaurant files one report a month; reports for a
 * month keep arriving for weeks after it ends. Among the newest TX_FILLING_MONTHS months, a month is complete when
 * its report count reaches TX_COMPLETE_SHARE of the median count of the three months before it, and no month prints
 * ahead of an incomplete one. Rows: d (YYYY-MM), v (dollars), n (reports).
 */
export function parseTexasReceipts(rows: Record<string, unknown>[]): Map<string, number> {
  const months = rows
    .map((r) => ({ period: `${asText(r.d).slice(0, 7)}-01`, value: Number(r.v), n: Number(r.n) }))
    .filter((m) => /^\d{4}-\d{2}-01$/.test(m.period) && Number.isFinite(m.value) && Number.isFinite(m.n))
    .sort((a, b) => (a.period < b.period ? -1 : 1));
  const out = new Map<string, number>();
  for (let i = 3; i < months.length; i++) {
    if (i >= months.length - TX_FILLING_MONTHS) {
      const prior = months.slice(i - 3, i).map((m) => m.n).sort((a, b) => a - b)[1];
      if (must(months[i]).n < TX_COMPLETE_SHARE * must(prior)) break;
    }
    out.set(must(months[i]).period, Math.round(must(months[i]).value));
  }
  return out;
}

export async function readTexasReceipts(ctx: HumanCtx): Promise<Observation[]> {
  const since = dayOf(ctx.now - (ctx.window + 130) * 864e5);
  const rows = rowsOf(await ctx.get(soql("data.texas.gov", "naix-2893", {
    $select: "obligation_end_date_yyyymmdd as d, sum(total_receipts) as v, count(*) as n",
    $where: `obligation_end_date_yyyymmdd >= '${since}T00:00:00'`,
    $group: "d",
    $order: "d DESC",
    $limit: "400",
  }), {}, { timeoutMs: 20_000 }), "texas");
  // Reports are dated the last day of their month; a stray date inside a month is added to that month.
  const byMonth = new Map<string, { v: number; n: number }>();
  for (const r of rows) {
    const key = asText(r.d).slice(0, 7);
    const cur = byMonth.get(key) ?? { v: 0, n: 0 };
    byMonth.set(key, { v: cur.v + Number(r.v), n: cur.n + Number(r.n) });
  }
  const months = parseTexasReceipts([...byMonth].map(([d, x]) => ({ d, v: x.v, n: x.n })));
  if (!months.size) fail("texas_no_complete_month");
  return [...months].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([period, value]) => ({ period, value }));
}

/** CDC provisional overdose deaths, the United States, 12 months ending each month, as reported (not the model's prediction). */
export function parseOverdose(rows: Record<string, unknown>[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    if (r.state !== "US" || r.indicator !== "Number of Drug Overdose Deaths" || !/12 month/i.test(asText(r.period))) continue;
    const m = MONTHS.indexOf(asText(r.month).toLowerCase());
    const y = Number(r.year);
    const v = Number(r.data_value);
    if (m < 0 || !Number.isInteger(y) || !Number.isFinite(v) || v <= 0) continue;
    out.set(monthKey(y, m + 1), v);
  }
  return out;
}

export async function readOverdose(ctx: HumanCtx): Promise<Observation[]> {
  const rows = rowsOf(await ctx.get(soql("data.cdc.gov", "xkb8-kh2a", {
    $where: "state='US' AND indicator='Number of Drug Overdose Deaths'",
    $order: "year DESC",
    $limit: "400",
  })), "cdc_od");
  const since = dayOf(ctx.now - ctx.window * 864e5);
  const months = [...parseOverdose(rows)].filter(([p]) => p >= since).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (!months.length) fail("cdc_od_empty");
  return months.map(([period, value]) => ({ period, value }));
}

/** CDC NSSP: emergency department visits for any mental health condition per 100,000 visits, all ages, by month. */
export function parseMentalHealthVisits(rows: Record<string, unknown>[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    if (r.condition !== "Any Mental Health" || r.demographics_type !== "Total") continue;
    const p = asText(r.month_end);
    const v = Number(r.rate_per_100000_visits);
    if (/^\d{4}-\d{2}$/.test(p) && Number.isFinite(v) && v > 0) out.set(`${p}-01`, v);
  }
  return out;
}

export async function readMentalHealthVisits(ctx: HumanCtx): Promise<Observation[]> {
  const rows = rowsOf(await ctx.get(soql("data.cdc.gov", "eze9-ahe5", {
    $where: "condition='Any Mental Health' AND demographics_type='Total'",
    $order: "month_end DESC",
    $limit: "400",
  })), "cdc_mh");
  const since = dayOf(ctx.now - ctx.window * 864e5);
  const months = [...parseMentalHealthVisits(rows)].filter(([p]) => p >= since).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (!months.length) fail("cdc_mh_empty");
  return months.map(([period, value]) => ({ period, value }));
}

/** New York City's daily shelter census: people in a Department of Homeless Services shelter on each night. */
export function parseShelter(rows: Record<string, unknown>[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    const d = asText(r.date_of_census).slice(0, 10);
    const v = Number(r.total_individuals_in_shelter);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(v) && v > 0) out.set(d, v);
  }
  return out;
}

/** A busy or slow answer from the city's portal is asked once more after this (askPatiently). */
export const SHELTER_RETRY_MS = 1_500;
/**
 * Each ask of the $SHELTER query, and both together. The answer is about 130 rows: when the portal is well it comes in
 * 1 to 7 s (Dec 7 2026), so an ask past 11 s is stuck, and a second ask fits inside the run's SOURCE_BUDGET_MS (28 s).
 */
export const SHELTER_TRY_MS = 11_000;
export const SHELTER_BUDGET_MS = 25_000;

export async function readShelter(ctx: HumanCtx): Promise<Observation[]> {
  const since = dayOf(ctx.now - ctx.window * 864e5);
  const url = soql("data.cityofnewyork.us", "k46n-sa2m", {
    $select: "date_of_census, total_individuals_in_shelter",
    $where: `date_of_census >= '${since}T00:00:00'`,
    $order: "date_of_census DESC",
    $limit: "1000",
  });
  // $SHELTER is read every hour and failed about one run a day from Nov 24 to Dec 5 2026, at any hour (18:40, 21:40,
  // 02:40, 03:40 UTC) in runs of 17 s, so not for time; the reason was not kept (store.ts now logs it as
  // index_source_failed). The next hour always read cleanly, so a busy answer from the city's portal is asked once more.
  // Dec 7 2026: the failures logged since were one ask running out its 20 s (12:40:53 UTC), so an ask is cut at
  // SHELTER_TRY_MS and a stuck one is asked once more too.
  const res = await askPatiently(ctx.get, url, { tryMs: SHELTER_TRY_MS, budgetMs: SHELTER_BUDGET_MS, waitMs: SHELTER_RETRY_MS });
  const rows = rowsOf(res, "nyc_shelter");
  const today = dayOf(ctx.now);
  const days = [...parseShelter(rows)].filter(([p]) => p < today).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (!days.length) fail("nyc_shelter_empty");
  return days.map(([period, value]) => ({ period, value }));
}

// ---------------------------------------------------------------------------------------------------------------
// Census Household Trends and Outlook Pulse Survey, Feelings of Loneliness: $LONELY
// ---------------------------------------------------------------------------------------------------------------

export const CENSUS_HHP = "https://www2.census.gov/programs-surveys/demo/tables/hhp";

/**
 * Adults who feel lonely always or usually, from Health Table 3a: the Total row. The July 2026 table has one
 * "Always or Usually" column. The March 2026 table has "Always" and "Usually" apart under "Feelings of loneliness";
 * the two are added. Only columns under the loneliness heading are read (the same table also reports support).
 */
export function parseLonely(file: Uint8Array): { lonely: number; adults: number } {
  const sheet = readXlsx(file)[0];
  if (!sheet) return fail("census_no_sheet");
  if (!/Feelings of Loneliness/i.test(String(sheet.rows[0]?.cells.A ?? ""))) return fail("census_not_loneliness");
  const is = (v: unknown, re: RegExp) => re.test(asText(v).trim());
  const sub = sheet.rows.find((r) => Object.values(r.cells).some((v) => is(v, /^always( or usually)?$/i)));
  const group = sub ? sheet.rows.find((r) => r.r === sub.r - 1) : null;
  const total = sheet.rows.find((r) => is(r.cells.A, /^total$/i));
  if (!sub || !group || !total) return fail("census_no_total");
  const cols = Object.keys(sub.cells).filter((c) => is(group.cells[c], /^feelings of loneliness$/i));
  const pick = (re: RegExp) => cols.filter((c) => is(sub.cells[c], re)).map((c) => total.cells[c]);
  const together = pick(/^always or usually$/i);
  const parts = together.length === 1 ? together : [...pick(/^always$/i), ...pick(/^usually$/i)];
  const adults = total.cells.B;
  if ((together.length !== 1 && parts.length !== 2) || parts.some((v) => typeof v !== "number") || typeof adults !== "number") return fail("census_no_total");
  const lonely = (parts as number[]).reduce((x, y) => x + y, 0);
  if (!(lonely > 0) || !(adults > lonely)) return fail("census_no_total");
  return { lonely, adults };
}

/** The survey cycles in a year's folder listing: "2607" is the cycle fielded in July 2026. */
export function parseCensusCycles(html: string): string[] {
  return [...new Set([...html.matchAll(/href="(\d{4})\/"/g)].map((m) => must(m[1])))].filter((c) => Number(c.slice(2)) >= 1 && Number(c.slice(2)) <= 12).sort();
}

export async function readLonely(ctx: HumanCtx): Promise<Observation[]> {
  const year = new Date(ctx.now).getUTCFullYear();
  const obs: Observation[] = [];
  let listed = 0;
  for (const y of [year - 1, year]) {
    const dir = await ctx.get(`${CENSUS_HHP}/${y}/`, {}, { timeoutMs: 10_000 });
    if (dir.status === 404) continue;
    if (dir.status !== 200) fail(`census_http_${dir.status}`);
    listed++;
    for (const cycle of parseCensusCycles(dir.text)) {
      const res = await ctx.bytes(`${CENSUS_HHP}/${y}/${cycle}/health3a.xlsx`, { timeoutMs: 10_000 });
      // A cycle without the loneliness table (the survey rotates topics) has no file: it is skipped, never a zero.
      if (res.status === 404) continue;
      if (res.status !== 200) fail(`census_http_${res.status}`);
      let lonely: number;
      try {
        lonely = parseLonely(res.bytes).lonely;
      } catch (e) {
        // A cycle whose table 3a is another topic has no loneliness number. Any other misread is an error.
        if (e instanceof Error && e.message === "census_not_loneliness") continue;
        throw e;
      }
      obs.push({ period: monthKey(2000 + Number(cycle.slice(0, 2)), Number(cycle.slice(2))), value: lonely });
    }
  }
  if (!listed) fail("census_no_listing");
  if (!obs.length) fail("census_no_cycle");
  return obs.sort((a, b) => (a.period < b.period ? -1 : 1));
}
