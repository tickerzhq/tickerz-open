/**
 * Content moderation decisions platforms report to the EU ($MODBOT), from the European Commission's DSA Transparency
 * Database: the average platform's share of a day's decisions made fully by machines (Dec 29 2026).
 *
 * Two sources a month, both the Commission's own. The monthly aggregate (a zip of Parquet files, under 2 MB, renewed
 * every day) counts statements of reasons by day, platform and how the decision was made. The site's list of daily files
 * gives one total a day. The Commission calls the aggregates experimental, and some days in them are doubled or cut
 * short: Feb 9 to 12 2026 hold every statement twice, and Dec 5 to 16 2026 are each a million short. So a day prints
 * only when its two totals agree to 0.1% (agrees). The full daily files, up to 38 GB each, are never read.
 *
 * Counts only: a platform's name and two whole numbers a day. No category and no statement is read into the record.
 *
 * Pure parsers and arithmetic (exported for the tests), and a reader that takes injected getters. Nothing here writes.
 * Every parser fails closed. The arithmetic is stated in lean/Modbot.lean and tied to this file by leanModbot.test.ts.
 * docs/Source Contracts DSA 2026-12-29.md has the terms, the limits and the check of every day since September 2023.
 */
import { createHash } from "node:crypto";
import { parquetReadObjects } from "hyparquet";
// Relative, not "@/": the public recount (tickerz-open) has no path alias and copies this file byte for byte.
import { addDays, dayOf, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";
import { meanPartsOf } from "../oracle/parts";
import { must } from "../must";
import { unzip } from "../xlsxLite";

class DsaSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new DsaSourceError(code); };

/** The Commission's list of daily files, with how many statements of reasons each holds. */
export const DSA_DAYS = "https://transparency.dsa.ec.europa.eu/explore-data/download";
const DSA_FILES = "https://d3vax7phxnku8l.cloudfront.net/agg/pqt/data/tdb_data/global___full/aggregations";
/** The page that describes the aggregates and their limits. */
export const DSA_FILES_ABOUT = "https://dsa.pages.code.europa.eu/transparency-database/dsa-tdb/data_sources.html";

/** The first day of the database, and so the first month there is. */
export const DSA_FIRST_MONTH = "2023-09-01";
/**
 * The newest months read on every run: a day that was held back prints when the Commission repairs it. An older month
 * gets the same every DSA_TURN_DAYS days (dsaAsk).
 */
export const DSA_REREAD_MONTHS = 2;
/** Older months not kept yet that one run reads. The site answers 20 requests a minute; with the newest and those whose turn it is, a run asks ten at most. */
export const DSA_BACKFILL_MONTHS = 6;
/** An older month on file is read again once in this many days, each on its own day. The 46th and later share one. */
export const DSA_TURN_DAYS = 45;
/** Statements a platform files in a day to be in that day's average. */
export const PLATFORM_MIN = 1000;
/** Platforms a day's average needs. Every day since January 2025 has had 32 or more. */
export const PLATFORMS_NEEDED = 20;

const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
const nextMonth = (m: string) => monthOf(addDays(m, 32));
const monthBefore = (m: string) => monthOf(addDays(m, -1));

/** One platform's day: every statement it filed, and those whose decision it reports as fully automated. */
export type Filed = [all: number, machine: number];
/** A day by platform, under the names the Commission prints. */
export type PlatformDay = Record<string, Filed>;

// ---------------------------------------------------------------------------------------------------------------
// The arithmetic (lean/Modbot.lean)
// ---------------------------------------------------------------------------------------------------------------

/** a / b to the nearest whole number, a half up. Whole numbers in, b above zero. */
export function nearest(a: number, b: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b <= 0) throw new Error("nearest_bad_input");
  return Number((2n * BigInt(a) + BigInt(b)) / (2n * BigInt(b)));
}

/** A share in tenths of a percent: 491 is 49.1%. */
export const shareTenths = ([all, machine]: Filed): number => (machine > all ? fail("dsa_more_machine_than_all") : nearest(machine * 1000, all));

/** Whether two totals of one day agree to 0.1% of the site's. A day at zero never does. */
export const agrees = (file: number, site: number): boolean => site > 0 && file > 0 && Math.abs(file - site) * 1000 <= site;

/** The platforms in a day's average: those that filed PLATFORM_MIN or more, the most filings first. */
export const inAverage = (day: PlatformDay): [name: string, filed: Filed][] =>
  Object.entries(day).filter(([, [all]]) => all >= PLATFORM_MIN).sort((a, b) => b[1][0] - a[1][0] || (a[0] < b[0] ? -1 : 1));

/** The average platform's share in tenths of a percent (oracle/parts.ts partsMean gives the same): the platforms' own rounded shares, added up and divided. Null with too few platforms. */
export function averageTenths(day: PlatformDay): number | null {
  const shares = inAverage(day).map(([, f]) => shareTenths(f));
  return shares.length < PLATFORMS_NEEDED ? null : nearest(shares.reduce((a, b) => a + b, 0), shares.length);
}

/** Every platform's filings together. */
export const sumOf = (day: PlatformDay): Filed => Object.values(day).reduce<Filed>(([a, m], [x, y]) => [a + x, m + y], [0, 0]);

/**
 * A platform's key in a signed report (oracle/parts.ts allows 32 letters, digits, dots and hyphens): its name without
 * accents, in lower case. A name with no Latin letter gets eight characters of its hash.
 */
export function platformKey(name: string): string {
  const key = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 32).replace(/-+$/, "");
  return key || `p-${createHash("sha256").update(name, "utf8").digest("hex").slice(0, 8)}`;
}

/** The shares a day's average is made of, by signed key. Two names that share a key fail the read. */
export function shareRows(day: PlatformDay): Map<string, number> {
  const out = new Map<string, number>();
  for (const [name, filed] of inAverage(day)) {
    const key = platformKey(name);
    if (out.has(key)) return fail("dsa_key_twice");
    out.set(key, shareTenths(filed));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The site's list of days
// ---------------------------------------------------------------------------------------------------------------

/** One month's days on one page. The form writes its dates day first. */
export function dsaDaysUrl(month: string): string {
  const dayFirst = (d: string) => d.split("-").reverse().join("-");
  return `${DSA_DAYS}?${new URLSearchParams({ from_date: dayFirst(month), to_date: dayFirst(addDays(nextMonth(month), -1)) }).toString()}`;
}

const DATE_CELL = 'data-ecl-table-header="Date"';
const COUNT_CELL = 'data-ecl-table-header="Statements of reasons"';
const DAY_ROW = new RegExp(`<td[^>]*${DATE_CELL}[^>]*>\\s*(\\d{4}-\\d{2}-\\d{2})\\s*</td>\\s*<td[^>]*${COUNT_CELL}[^>]*>([^<]*)</td>`, "g");
const times = (text: string, part: string) => text.split(part).length - 1;

/**
 * Statements by day. A page cut short, one without the table, a row that does not read as a day and a whole count, a day
 * twice or a day of another month fails the read. A month with no days posted yet is an empty list.
 */
export function parseDsaDays(page: string, month: string): Map<string, number> {
  if (!page.trimEnd().endsWith("</html>") || !/<th[^>]*>\s*Statements of reasons\s*<\/th>/.test(page)) return fail("dsa_bad_page");
  const rows = [...page.matchAll(DAY_ROW)];
  if (rows.length !== times(page, DATE_CELL) || rows.length !== times(page, COUNT_CELL)) return fail("dsa_bad_row");
  const out = new Map<string, number>();
  for (const row of rows) {
    const day = must(row[1]);
    // Thousands are split by a hard space.
    const n = must(row[2]).trim().replace(/&nbsp;|\u00a0/g, " ");
    if (!/^\d{1,3}( \d{3})*$/.test(n)) return fail("dsa_bad_count");
    if (monthOf(day) !== month) return fail("dsa_other_month");
    if (out.has(day)) return fail("dsa_day_twice");
    out.set(day, Number(n.replaceAll(" ", "")));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The monthly aggregate
// ---------------------------------------------------------------------------------------------------------------

export const dsaFileUrl = (month: string) => `${DSA_FILES}/aggregated-simple-${month}-parquet.zip`;

const DECISIONS: ReadonlySet<unknown> = new Set(["AUTOMATED_DECISION_FULLY", "AUTOMATED_DECISION_PARTIALLY", "AUTOMATED_DECISION_NOT_AUTOMATED"]);
const COLUMNS = ["created_at", "platform_name", "automated_decision", "count"];

/**
 * Filings by day and platform from one month's zip. A file without the four columns, a decision type the rule does not
 * know, a count that is not a whole number above zero or a day of another month fails the read.
 */
export async function parseDsaFile(zip: Uint8Array, month: string): Promise<Map<string, PlatformDay>> {
  const parts = [...unzip(zip)].filter(([name]) => name.endsWith(".parquet"));
  if (!parts.length) return fail("dsa_no_parquet");
  const out = new Map<string, PlatformDay>();
  for (const [, open] of parts) {
    const b = open();
    const file = new Uint8Array(b).buffer;
    for (const r of await parquetReadObjects({ file, columns: COLUMNS })) {
      const { created_at: at, platform_name: name, automated_decision: how, count } = r as Record<string, unknown>;
      if (!(at instanceof Date) || Number.isNaN(at.getTime())) return fail("dsa_bad_day");
      if (typeof name !== "string" || !name.trim()) return fail("dsa_no_platform");
      if (!DECISIONS.has(how)) return fail("dsa_unknown_decision");
      const n = Number(count);
      if ((typeof count !== "bigint" && typeof count !== "number") || !Number.isSafeInteger(n) || n <= 0) return fail("dsa_bad_count");
      const day = dayOf(at.getTime());
      if (monthOf(day) !== month) return fail("dsa_other_month");
      let platforms = out.get(day);
      if (!platforms) out.set(day, (platforms = Object.create(null) as PlatformDay));
      const filed = (platforms[name] ??= [0, 0]);
      filed[0] += n;
      if (how === "AUTOMATED_DECISION_FULLY") filed[1] += n;
    }
  }
  return out;
}

/** One day as the rule reads it. total: its statements from every platform, by the file, so it is the platforms' sum. value: the average share in percent, null before the index starts or with too few platforms. */
export type DsaDay = { period: string; total: number; platforms: PlatformDay; value: number | null };

/** The days of a month whose two totals agree, oldest first. */
export function dsaPrints(file: ReadonlyMap<string, PlatformDay>, site: ReadonlyMap<string, number>, from: string, today: string): DsaDay[] {
  return [...file].filter(([day]) => day < today).sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([period, platforms]) => {
    const total = sumOf(platforms)[0];
    if (!agrees(total, site.get(period) ?? 0)) return [];
    const tenths = period < from ? null : averageTenths(platforms);
    return [{ period, total, platforms, value: tenths == null ? null : tenths / 10 }];
  });
}

/**
 * The months a run reads, newest first: the newest few every time, then the newest of the older ones with no day on file
 * (`have`), then the older ones on file whose turn it is, so a day that did not agree is asked for again. A month's turn
 * hangs on its own place since the first, so it stays the same as months are added, and a month that keeps failing takes
 * no other month's turn.
 */
export function dsaAsk(now: number, have: ReadonlySet<string>): string[] {
  const kept = new Set([...have].map(monthOf));
  const months: string[] = [];
  for (let m = monthOf(dayOf(now)); m >= DSA_FIRST_MONTH; m = monthBefore(m)) months.push(m);
  const older = months.slice(DSA_REREAD_MONTHS);
  const missing = older.filter((m) => !kept.has(m)).slice(0, DSA_BACKFILL_MONTHS);
  const today = Math.floor(now / 864e5) % DSA_TURN_DAYS;
  const turn = older.filter((m, i) => kept.has(m) && (older.length - 1 - i) % DSA_TURN_DAYS === today);
  return [...months.slice(0, DSA_REREAD_MONTHS), ...missing, ...turn];
}

/** An older month that cannot be read is left for a later run: it never keeps the newest day from printing. */
async function olderMonth(month: string, from: string, ctx: HumanCtx): Promise<DsaDay[]> {
  return readMonth(month, from, ctx).catch((e: unknown) => {
    console.warn(`dsa_month_failed ${month} ${e instanceof Error ? e.message : "failed"}`);
    return [];
  });
}

async function readMonth(month: string, from: string, ctx: HumanCtx): Promise<DsaDay[]> {
  const today = dayOf(ctx.now);
  // One after the other: a recount hashes the answers in the order they came, so the order has to be the same each time.
  const file = await ctx.bytes(dsaFileUrl(month), { timeoutMs: 20_000 });
  const site = await ctx.get(dsaDaysUrl(month), {}, { timeoutMs: 20_000 });
  // The file of a month is first written on its second day. Until then the store answers 403 for it.
  if ((file.status === 403 || file.status === 404) && month === monthOf(today) && Number(today.slice(8)) <= 3) return [];
  if (file.status !== 200) return fail(`dsa_file_http_${file.status}`);
  if (site.status !== 200) return fail(`dsa_http_${site.status}`);
  return dsaPrints(await parseDsaFile(file.bytes, month), parseDsaDays(site.text, month), from, today);
}

/**
 * $MODBOT. named: the one day a recount asks for, read from its month alone. ctx.have holds every day with a number on
 * file and, for a month before `from` or before the rows a run loads, its first day once its platforms are on file
 * (store.ts, platformMonthsOnFile).
 */
export async function readDsa(f: { from: string; historyBefore: string }, ctx: HumanCtx, o: { named?: string } = {}): Promise<Observation[]> {
  const months = o.named ? [monthOf(o.named)] : dsaAsk(ctx.now, ctx.have);
  const days: DsaDay[] = [];
  // Two months at a time: a month is a small file and one page, and the site is asked gently.
  for (let i = 0; i < months.length; i += 2) days.push(...(await Promise.all(months.slice(i, i + 2).map((m, j) => (i + j < DSA_REREAD_MONTHS ? readMonth : olderMonth)(m, f.from, ctx)))).flat());
  if (!days.length) return fail("dsa_empty");
  // A day that comes in after a later one is on file was held back until the Commission changed it, or missed in an
  // outage. What it says now may not be the number as first published, so it is marked as history is.
  const newest = [...ctx.have].reduce((a, b) => (a > b ? a : b), "");
  return days.sort((a, b) => (a.period < b.period ? -1 : 1)).map((d) => ({
    period: d.period, value: d.value, platforms: d.platforms,
    // The total is a series beside the number, so it starts where the number does. Before that it is each day's sum by platform.
    ...(d.period >= f.from ? { total: d.total } : {}),
    ...(d.value == null ? {} : { parts: meanPartsOf("platform", "machine-share-tenths", shareRows(d.platforms)) }),
    ...(d.period < f.historyBefore || (d.period < newest && !ctx.have.has(d.period)) ? { backfill: true } : {}),
  }));
}
