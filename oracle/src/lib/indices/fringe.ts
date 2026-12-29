/**
 * The second batch of fringe indexes (Nov 12 2026): the dark web shrinking, accounts in known breaches, software
 * holes the US government confirms are being used, New York's fireworks complaints, the price of the right to own a
 * car in Singapore, and pets given up at city shelters. Research and every source read live:
 * tickerz-kit Research/fringe-deep-2026-11-12 and folk-indicators-2026-11-12.
 *
 * Same shape as human.ts: pure parsers (exported for the tests) and readers that take injected getters and return
 * one number per period. Nothing here writes. Every parser fails closed: a file that does not look like the file the
 * rule describes throws, and the period stays open. A month is keyed by its first day, YYYY-MM-01.
 */
import { addDays, askPatiently, dayOf, type Getter, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";
import { addMonths } from "./bls";
import { daysOfMonth, nextMonth, recordKey, socrataCountUrl } from "./countIt";
import type { RowRecord } from "./registry";
import { asText } from "../asText";
import { must } from "../must";

class FringeSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new FringeSourceError(code); };

const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
const sortByPeriod = (m: Map<string, number>): Observation[] =>
  [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([period, value]) => ({ period, value }));

/**
 * The first month that lies wholly inside a window starting on `day`: that month when `day` is its first, else the
 * next. The cron loads the rows on file from `day` on (store.ts, readLevels), so a month that began before it would be
 * read as missing on every run. Nov 25 to Dec 5 2026: $BOOM's window (2,200 days) began inside November 2020, the
 * reader asked for Nov 2020 again each day as a gap, and the guard's profile for Nov 2020 and Nov 2026 together
 * spanned six years of New York's 311 and never answered, so both months were held "unchecked".
 */
export function firstWholeMonth(day: string): string {
  return day.endsWith("-01") ? day : monthOf(addDays(monthOf(day), 32));
}

/**
 * The newest month that has ended at least `lagDays` ago: its records are in. Walks back a month at a time until the
 * month's end plus the lag has passed, so a short February never lets an earlier month in early (Codex on #1526: on
 * Mar 1 2027 with a 30 day lag, January waits until Mar 3) and a lag longer than two months is honoured in full.
 */
export function newestClosedMonth(now: number, lagDays: number): string {
  const today = dayOf(now);
  let end = monthOf(today);
  let month = monthOf(addDays(end, -1));
  while (addDays(end, lagDays) > today) {
    end = month;
    month = monthOf(addDays(month, -1));
  }
  return month;
}

async function json(get: Getter, url: string, code: string, timeoutMs = 20_000): Promise<unknown> {
  const res = await get(url, {}, { timeoutMs });
  if (res.status !== 200) fail(`${code}_http_${res.status}`);
  try {
    return JSON.parse(res.text);
  } catch {
    return fail(`${code}_bad_json`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// $DARKWEB: live .onion services, from the Tor Project's metrics
// ---------------------------------------------------------------------------------------------------------------

export const TOR_ONIONS_URL = "https://metrics.torproject.org/hidserv-dir-v3-onions-seen.csv";

/**
 * Tor's daily estimate of v3 onion services: date,onions,frac after comment lines. `frac` is the share of the network
 * whose reports the estimate rests on. A day Tor leaves blank is not printed; Tickerz adds no threshold of its own.
 */
export function parseTorOnions(csv: string): Map<string, number> {
  const out = new Map<string, number>();
  let header = false;
  for (const line of csv.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const cells = line.split(",");
    if (!header) {
      if (cells[0] !== "date" || cells[1] !== "onions") fail("tor_bad_header");
      header = true;
      continue;
    }
    const v = Number(cells[1]);
    const day = must(cells[0]);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && cells[1] !== "" && Number.isFinite(v) && v > 0) out.set(day, Math.round(v));
  }
  if (!header) fail("tor_bad_header");
  return out;
}

export async function readTorOnions(ctx: HumanCtx): Promise<Observation[]> {
  const today = dayOf(ctx.now);
  const url = `${TOR_ONIONS_URL}?start=${dayOf(ctx.now - ctx.window * 864e5)}&end=${today}`;
  const res = await ctx.get(url, {}, { timeoutMs: 20_000 });
  if (res.status !== 200) fail(`tor_http_${res.status}`);
  const days = parseTorOnions(res.text);
  for (const d of days.keys()) if (d >= today) days.delete(d);
  if (!days.size) fail("tor_empty");
  return sortByPeriod(days);
}

// ---------------------------------------------------------------------------------------------------------------
// $PWNED: accounts added to Have I Been Pwned each month
// ---------------------------------------------------------------------------------------------------------------

export const HIBP_URL = "https://haveibeenpwned.com/api/v3/breaches";

/**
 * Accounts in the breaches Have I Been Pwned loaded each month, by the month it loaded them (AddedDate), summed
 * from PwnCount. A breach HIBP flags as fabricated (data that never came from the site it names) is left out.
 * Spam lists, stealer logs and retired breaches stay in: HIBP counts them in its own total.
 */
export function parseHibp(body: unknown): Map<string, number> {
  if (!Array.isArray(body) || !body.length) return fail("hibp_bad_shape");
  const out = new Map<string, number>();
  for (const b of body as Record<string, unknown>[]) {
    const added = asText(b.AddedDate);
    const n = b.PwnCount;
    if (!/^\d{4}-\d{2}-\d{2}T/.test(added) || typeof n !== "number" || !Number.isFinite(n) || n < 0) return fail("hibp_bad_row");
    if (b.IsFabricated === true) continue;
    const m = monthOf(added.slice(0, 10));
    out.set(m, (out.get(m) ?? 0) + n);
  }
  return out;
}

export async function readHibp(ctx: HumanCtx): Promise<Observation[]> {
  const months = parseHibp(await json(ctx.get, HIBP_URL, "hibp"));
  // Every month from the first breach on: a month HIBP loaded nothing in is 0, a true reading.
  const newest = newestClosedMonth(ctx.now, 0);
  const since = monthOf(dayOf(ctx.now - ctx.window * 864e5));
  const first = [...months.keys()].sort()[0];
  const out = new Map<string, number>();
  for (let m = first !== undefined && first > since ? first : since; m <= newest; m = monthOf(addDays(m, 32))) out.set(m, months.get(m) ?? 0);
  if (!out.size) fail("hibp_empty");
  return sortByPeriod(out);
}

// ---------------------------------------------------------------------------------------------------------------
// $ZERODAY: CISA Known Exploited Vulnerabilities added each month
// ---------------------------------------------------------------------------------------------------------------

export const CISA_KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";
/** The catalog began on Nov 3 2021 with a first load of about 290 old entries. Its first full month is counted from December. */
export const KEV_FIRST_MONTH = "2021-12-01";

/** Entries CISA added to the catalog in each month, by dateAdded. The file's own count must match its rows, and each CVE is on one. */
export function parseKev(body: unknown): Map<string, number> {
  const b = body as { count?: unknown; vulnerabilities?: unknown };
  if (!Array.isArray(b?.vulnerabilities)) return fail("kev_bad_shape");
  const rows = b.vulnerabilities as Record<string, unknown>[];
  if (typeof b.count === "number" && b.count !== rows.length) fail("kev_count_mismatch");
  if (new Set(rows.map((v) => asText(v.cveID))).size !== rows.length) fail("kev_repeats_records");
  const out = new Map<string, number>();
  for (const v of rows) {
    const d = asText(v.dateAdded);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return fail("kev_bad_row");
    const m = monthOf(d);
    out.set(m, (out.get(m) ?? 0) + 1);
  }
  return out;
}

export async function readKev(ctx: HumanCtx): Promise<Observation[]> {
  const months = parseKev(await json(ctx.get, CISA_KEV_URL, "kev"));
  const newest = newestClosedMonth(ctx.now, 0);
  const since = monthOf(dayOf(ctx.now - ctx.window * 864e5));
  const out = new Map<string, number>();
  for (let m = since > KEV_FIRST_MONTH ? since : KEV_FIRST_MONTH; m <= newest; m = monthOf(addDays(m, 32))) out.set(m, months.get(m) ?? 0);
  if (!out.size) fail("kev_empty");
  return sortByPeriod(out);
}

// ---------------------------------------------------------------------------------------------------------------
// $COE: the price of a Singapore Certificate of Entitlement, Category A
// ---------------------------------------------------------------------------------------------------------------

export const COE_API = "https://data.gov.sg/api/action/datastore_search";
export const COE_RESOURCE = "d_69b3380ad7e51aff3a7dcc84eba52b8a";

/**
 * The premium of each month's second bidding exercise for one category: the price the month closes on. A month
 * with only its first bidding so far has not closed and does not print. The LTA has run two biddings a month since
 * 2002; a row naming any other bidding fails the read.
 */
export function parseCoe(records: Record<string, unknown>[], category: string): Map<string, number> {
  const byMonth = new Map<string, Map<string, number>>();
  for (const r of records) {
    if (r.vehicle_class !== category) continue;
    const m = asText(r.month);
    const bid = asText(r.bidding_no);
    const v = Number(r.premium);
    if (!/^\d{4}-\d{2}$/.test(m) || !/^[12]$/.test(bid) || !Number.isFinite(v) || v <= 0) return fail("coe_bad_row");
    const month = byMonth.get(m) ?? new Map<string, number>();
    month.set(bid, v);
    byMonth.set(m, month);
  }
  const out = new Map<string, number>();
  for (const [m, bids] of byMonth) if (bids.has("2")) out.set(`${m}-01`, bids.get("2")!);
  return out;
}

export async function readCoe(f: { category: string }, ctx: HumanCtx): Promise<Observation[]> {
  const params = new URLSearchParams({ resource_id: COE_RESOURCE, limit: "5000", filters: JSON.stringify({ vehicle_class: f.category }) });
  const body = (await json(ctx.get, `${COE_API}?${params.toString()}`, "coe")) as { success?: unknown; result?: { records?: unknown } };
  if (body?.success !== true || !Array.isArray(body.result?.records)) fail("coe_bad_shape");
  const since = monthOf(dayOf(ctx.now - ctx.window * 864e5));
  const months = parseCoe(body.result!.records as Record<string, unknown>[], f.category);
  for (const m of months.keys()) if (m < since) months.delete(m);
  if (!months.size) fail("coe_empty");
  return sortByPeriod(months);
}

// ---------------------------------------------------------------------------------------------------------------
// Monthly counts of rows from one or more Socrata datasets: $BOOM (one), $SURRENDER (three shelters)
// ---------------------------------------------------------------------------------------------------------------

/**
 * A Socrata source counted per month: rows, or with `sum`, the sum of one numeric field (dollars wagered, say). With
 * `rows`, a month counts only once it has exactly that many rows (one per licensee, say), so a month half posted never
 * prints as a low sum. With `zeroMonths` (01 to 12), those months can truly have no rows ($JINGLE in winter): an empty
 * newest one is a zero once the same file holds a row dated after it. In any other month silence still fails, so a
 * renamed category never prints as zero, and an older month with no rows stays open: $DUMP's March 2023, when Oakland's
 * file has no request of any kind, was never posted. With `emptyIsZero` an older month with no rows is a zero instead:
 * $EVICTED, whose own words say so, had ten of them during the ban on evictions, April 2020 to March 2021.
 *
 * `monthly` marks a file whose rows carry one date a month ($SPIN, $PARLAY, $STUCK). A later row there is the next
 * month's, weeks away, so it cannot show that this month is whole. Every other file dates each row by its day, and its
 * newest month prints only once the file reaches past the month's end.
 *
 * `except` leaves out the rows its `where` keeps that are dated before a day. New York renamed HEAT/HOT WATER in the fall
 * of 2026, and its earlier rows under the new name, all from August to October 2023, copy rows under the old name.
 *
 * `everyDay` is a daily file summed by month whose missing days are filled in later ($DESAL): one row a day for each of
 * `values` in column `key`. A month counts only when every one of those days has exactly one row with a number. Until
 * then the month stays open and the others still read.
 *
 * `distinct` counts the different values of a column, not the rows, for a file that repeats a record: Dallas's holds a bite
 * on up to 48 rows ($BITE).
 *
 * `record` names the source's own record id. A count of rows is refused when a month holds fewer different ids than rows:
 * a record on two rows, or a row with no id.
 *
 * `updated` keeps the day the source last changed a month's rows (Socrata's :updated_at), for a licence that asks for it.
 */
export type SocrataCount = { domain: string; dataset: string; dateField: string; where: string; sum?: string; rows?: number; everyDay?: { key: string; values: string[] }; updated?: true; zeroMonths?: string[]; emptyIsZero?: true; monthly?: true; except?: { where: string; before: string }; distinct?: string; record?: RowRecord };
/** Months asked for again on every run, newest first: a city can post a late row into last month. */
export const SOCRATA_REREAD_MONTHS = 2;

/** Rows of date_trunc_ym(field) as m, count(*) as n, as a map of month to count. */
export function parseSocrataMonths(body: unknown, summed = false, rows?: number, aDay?: number): Map<string, number> {
  if (!Array.isArray(body)) return fail("socrata_bad_shape");
  const out = new Map<string, number>();
  for (const r of body as Record<string, unknown>[]) {
    const m = asText(r.m).slice(0, 10);
    // Every row, the rows with a number, and the distinct pairs of a day and a key must each be exact: a row twice beside a
    // missing day or an empty one passes none of them all.
    if (aDay !== undefined && /^\d{4}-\d{2}-01$/.test(m)) {
      const whole = aDay * daysOfMonth(m).length;
      if (Number(r.k) !== whole || Number(r.r) !== whole || Number(r.d) !== whole) continue;
    }
    // A sum over only empty cells comes back null: that fails, it is never read as 0.
    const n = r.n === null || r.n === undefined || r.n === "" ? NaN : Number(r.n);
    const ok = summed ? Number.isFinite(n) && n >= 0 : Number.isInteger(n) && n >= 0;
    if (!/^\d{4}-\d{2}-01$/.test(m) || !ok) return fail("socrata_bad_row");
    // A month with fewer rows than it should have is not posted in full yet: it is left out, never read low.
    if (rows !== undefined && Number(r.k) !== rows) continue;
    // A sum of money is kept to the cent; a count is whole already.
    out.set(m, summed ? Math.round(n * 100) / 100 : n);
  }
  return out;
}

/** The months whose rows (n) are not that many different records (i), each with the fault in words: a repeated row would
 * count one thing twice. */
export function repeatedMonths(body: unknown, dataset: string): Map<string, string> {
  if (!Array.isArray(body)) return fail("socrata_bad_shape");
  return new Map((body as Record<string, unknown>[])
    .filter((r) => r.i === undefined || Number(r.i) !== Number(r.n))
    .map((r) => [asText(r.m).slice(0, 10), `socrata_repeats_${dataset}_${asText(r.m).slice(0, 7)}: ${asText(r.n)} rows, ${asText(r.i)} records`]));
}

/** The day each month's rows last changed at the source, as yyyymmdd: max(:updated_at) as u. A month without one fails. */
export function parseSocrataUpdated(body: unknown): Map<string, number> {
  if (!Array.isArray(body)) return fail("socrata_bad_shape");
  return new Map((body as Record<string, unknown>[]).map((r) => {
    const day = /^(20\d{2})-(\d{2})-(\d{2})T/.exec(asText(r.u));
    return day ? [asText(r.m).slice(0, 10), Number(day.slice(1, 4).join(""))] as const : fail("socrata_no_update_date");
  }));
}

/** Most months one run asks for beyond the newest SOCRATA_REREAD_MONTHS. Chicago's 311 portal took 52 s on Nov 12 2026 for seven years of one service code; the index cron has 60 s in all. */
export const SOCRATA_BACKFILL_MONTHS = 24;

/**
 * Whether the whole file, not only the rows an index counts, holds a row dated from `day` to today: it is still being
 * posted, past the month that ended the day before. A row dated in the future is a typing error and shows nothing:
 * Dallas's shelter file held intakes dated 2027, 2029 and 2030 on Dec 24 2026. Today is the UTC day, which no US city
 * is ever ahead of.
 */
async function postedSince(s: SocrataCount, day: string, now: number, get: Getter): Promise<boolean> {
  const today = dayOf(now);
  const q = new URLSearchParams({ $select: s.dateField, $where: `${s.dateField} >= '${day}T00:00:00' AND ${s.dateField} < '${addDays(today, 1)}T00:00:00'`, $limit: "1" });
  const body = await json(get, `https://${s.domain}/resource/${s.dataset}.json?${q}`, "socrata", 25_000);
  const row = Array.isArray(body) ? asText((body[0] as Record<string, unknown> | undefined)?.[s.dateField]).slice(0, 10) : "";
  return row >= day && row <= today;
}

/** Every month from `a` to the one before `b`. */
function monthsFrom(a: string, b: string): string[] {
  const out: string[] = [];
  for (let m = a; m < b; m = nextMonth(m)) out.push(m);
  return out;
}

/** The total of each month asked for and the `lead` months before it. A total missing any of them is left out, never read low. */
export function yearTotals(months: ReadonlyMap<string, number>, ask: readonly string[], lead = 11): Observation[] {
  const out = new Map<string, number>();
  for (const m of ask) {
    let sum = 0;
    for (let k = 0; k <= lead; k++) sum += months.get(addMonths(m, -k)) ?? NaN;
    if (Number.isFinite(sum)) out.set(m, sum);
  }
  if (!out.size) fail("socrata_empty");
  return sortByPeriod(out);
}

/**
 * The sum of each source's rows per calendar month, for months that have ended at least `lagDays` ago and begin on
 * or after `from`. Every source must answer, or nothing prints. A source with no rows in the newest month has
 * stopped updating, and the read fails rather than print its silence as zero (`zeroMonths` names the exceptions). So
 * does a source whose file stops inside the newest month: some rows are not a whole month (Oakland's 311 file stopped
 * on Nov 29 2026 and still held 29 days of November on Dec 24). That is asked beside the month's own query, and only
 * until the month is on file, so a daily run costs the portal nothing more once a month has printed.
 *
 * A query over a big file (New York's 311 has tens of millions of rows) can take half a minute or more. So a run asks
 * for the newest SOCRATA_REREAD_MONTHS again (a city can post a late row into last month) and for at most
 * SOCRATA_BACKFILL_MONTHS (or the index's own backfillMonths) of history not yet on file, the newest first. A long history fills over a few daily runs.
 * `months: 12` prints for each month the total of the 12 months ending with it, and only when all 12 are in: the months
 * before the first one printed are read for its total and never printed. `from` is then the first month counted.
 * `recheck` is a range of old months asked for again on every run, once on file: a corrected rule reaches the record there.
 */
export async function readSocrataMonths(f: { sources: SocrataCount[]; from?: string; lagDays: number; backfillMonths?: number; recheck?: { from: string; before: string }; months?: 12 }, ctx: HumanCtx): Promise<Observation[]> {
  const next = nextMonth;
  const newest = newestClosedMonth(ctx.now, f.lagDays);
  const windowStart = firstWholeMonth(dayOf(ctx.now - ctx.window * 864e5));
  /** Months read before a month for its total: 11 for a year's, none for a month's own count. */
  const lead = (f.months ?? 1) - 1;
  const first = f.from ? addMonths(f.from, lead) : windowStart;
  const since = first > windowStart ? first : windowStart;
  let reread = newest;
  for (let i = 1; i < SOCRATA_REREAD_MONTHS; i++) reread = monthOf(addDays(reread, -1));
  const readFrom = since > reread ? since : reread;
  const missing: string[] = [];
  for (let m = since; m < readFrom; m = next(m)) if (!ctx.have.has(m)) missing.push(m);
  const chunk = missing.slice(-(f.backfillMonths ?? SOCRATA_BACKFILL_MONTHS));
  const end = next(newest);
  // Each range is [first month, the month after the last). The backfill is one range; each reread month is its own
  // query, asked at once. Dec 5 2026: Chicago's 311 portal took 24 s for two months of pothole codes in one query and
  // 10 s for the same two months as two queries side by side, and the single query ran past the 25 s limit at 06:40
  // UTC, when every daily file is read ($POTHOLE failed Dec 1 to 5, $ROADKILL and $STRAY on Dec 5).
  const ranges: [string, string][] = [];
  if (chunk.length) ranges.push([addMonths(must(chunk[0]), -lead), next(must(chunk[chunk.length - 1]))]);
  if (lead) ranges.push([addMonths(readFrom, -lead), end]);
  else for (let m = readFrom; m < end; m = next(m)) ranges.push([m, next(m)]);
  if (f.recheck && f.recheck.from >= since && ctx.have.has(f.recheck.from)) ranges.push([f.recheck.from, f.recheck.before]);
  if (f.sources.some((s) => s.sum !== undefined && !/^[a-z0-9_]+$/.test(s.sum))) fail("socrata_bad_sum_field");
  if (f.sources.some((s) => s.distinct !== undefined && (s.sum !== undefined || !/^[a-z0-9_]+$/.test(s.distinct)))) fail("socrata_bad_distinct");
  if (f.sources.some((s) => s.everyDay && (s.sum === undefined || !/^[a-z0-9_]+$/.test(s.everyDay.key)))) fail("socrata_bad_every_day");
  const updated = new Map<string, number>();
  const repeated = new Set<string>();
  const per = await Promise.all(f.sources.map(async (s) => {
    const months = new Map<string, number>();
    let waits = false;
    const patient: Getter = (url) => askPatiently(ctx.get, url, { tryMs: 25_000, budgetMs: 25_000 });
    const whole = s.monthly || ctx.have.has(newest) ? null : postedSince(s, end, ctx.now, patient);
    const [reaches, ...parts] = await Promise.all([whole, ...ranges.map(([a, b]) => {
      // A busy answer (Chicago's 503 for $POTHOLE at 17:40 UTC Dec 7 2026, under a second) is asked once more while the
      // 25 s still leaves room; a slow one keeps its whole 25 s, since a month of codes can take 10 s or more.
      return json(patient, socrataCountUrl(s, "month", a, b), "socrata", 25_000).then((b) => {
        if (s.updated) for (const [m, day] of parseSocrataUpdated(b)) updated.set(m, Math.max(day, updated.get(m) ?? 0));
        if (s.everyDay) waits ||= (b as Record<string, unknown>[]).some((r) => asText(r.m).slice(0, 10) === newest && Number(r.s) === s.everyDay!.values.length);
        const counted = parseSocrataMonths(b, !!s.sum, s.rows, s.everyDay?.values.length);
        if (s.sum === undefined && s.distinct === undefined && recordKey(s.record)) for (const [m, why] of repeatedMonths(b, s.dataset)) {
          // A repeat in the newest number (its month, or any of the 12 of a year's total) fails the read, so the reason is
          // in the run's record. An older one is only left out: a throw would stop every later month too, for as long as
          // the source keeps the copy.
          if (m >= addMonths(newest, -lead)) fail(why);
          console.error(why);
          counted.delete(m);
          repeated.add(m);
        }
        return counted;
      });
    })]);
    for (const part of parts) for (const [m, n] of part) months.set(m, n);
    if (reaches === false) fail(`socrata_behind_${s.dataset}`);
    // A newest month still missing a day waits, and the months before it are still read. A file that stopped failed above;
    // a month with none of one key's rows (a plant that stopped, or a renamed code) fails here.
    if (!months.has(newest) && !waits && !(s.zeroMonths?.includes(newest.slice(5, 7)) && (reaches ?? (await postedSince(s, end, ctx.now, patient))))) fail(`socrata_behind_${s.dataset}`);
    return months;
  }));
  const out = new Map<string, number>();
  for (const [a, b] of ranges) for (let m = a; m < b; m = next(m)) {
    // Never a zero, whatever the index says of a month with no rows.
    if (repeated.has(m)) continue;
    // A month with no rows was not posted, and it stays open, as each index's settlement text says. It is a true zero
    // only for a count whose entry says so (emptyIsZero, or one of its zeroMonths).
    if (f.sources.some((s, i) => !must(per[i]).has(m) && (s.sum !== undefined || s.rows !== undefined || !(s.emptyIsZero || s.zeroMonths?.includes(m.slice(5, 7)))))) continue;
    out.set(m, per.reduce((sum, months) => sum + (months.get(m) ?? 0), 0));
  }
  if (!out.size) fail("socrata_empty");
  if (lead) return yearTotals(out, [...chunk, ...monthsFrom(readFrom, end)], lead);
  return sortByPeriod(out).map((o) => (updated.has(o.period) ? { ...o, raw: updated.get(o.period) } : o));
}

// ---------------------------------------------------------------------------------------------------------------
// $LEAF: what Canada spends at legal cannabis stores, from a Statistics Canada vector
// ---------------------------------------------------------------------------------------------------------------

export const STATCAN_RANGE_URL = "https://www150.statcan.gc.ca/t1/wds/rest/getDataFromVectorByReferencePeriodRange";
/** Status codes Statistics Canada puts on a value it does not stand behind: ".." not available, "F" too unreliable, "..." not applicable. */
const STATCAN_SKIP = new Set([1, 8, 9]);

/**
 * One Statistics Canada vector as a map of month to value in whole units. The file must be the vector asked for and
 * in thousands (scalar factor 3), or the read fails. A month the agency marks unavailable or too unreliable is left out.
 */
export function parseStatcanVector(body: unknown, vector: number): Map<string, number> {
  const first = Array.isArray(body) ? (body[0] as Record<string, unknown> | undefined) : undefined;
  const obj = first?.object as Record<string, unknown> | undefined;
  if (!first || first.status !== "SUCCESS" || !obj || obj.vectorId !== vector || !Array.isArray(obj.vectorDataPoint)) return fail("statcan_bad_shape");
  const out = new Map<string, number>();
  for (const p of obj.vectorDataPoint as Record<string, unknown>[]) {
    const m = asText(p.refPer);
    if (!/^\d{4}-\d{2}-01$/.test(m)) return fail("statcan_bad_period");
    if (p.scalarFactorCode !== 3) return fail("statcan_bad_scale");
    if (STATCAN_SKIP.has(Number(p.statusCode)) || p.value === null) continue;
    const v = Number(p.value);
    if (!Number.isFinite(v) || v < 0) return fail("statcan_bad_value");
    out.set(m, Math.round(v * 1000));
  }
  return out;
}

export async function readStatcanVector(f: { vector: number; from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const windowStart = monthOf(dayOf(ctx.now - ctx.window * 864e5));
  const start = f.from > windowStart ? f.from : windowStart;
  const end = monthOf(dayOf(ctx.now));
  const url = `${STATCAN_RANGE_URL}?vectorIds=%22${f.vector}%22&startRefPeriod=${start}&endReferencePeriod=${end}`;
  const months = parseStatcanVector(await json(ctx.get, url, "statcan"), f.vector);
  for (const m of months.keys()) if (m < f.from || m >= end) months.delete(m);
  if (!months.size) fail("statcan_empty");
  return sortByPeriod(months);
}

// ---------------------------------------------------------------------------------------------------------------
// $ICE: Arctic sea ice extent, from the National Snow and Ice Data Center's Sea Ice Index
// ---------------------------------------------------------------------------------------------------------------

export const NSIDC_NORTH_DAILY = "https://noaadata.apps.nsidc.org/NOAA/G02135/north/daily/data/N_seaice_extent_daily_v4.0.csv";

/**
 * The Sea Ice Index daily file: two header lines, then Year, Month, Day, Extent (millions of square kilometres),
 * Missing, Source Data. The extent is printed in whole square kilometres. A day with any missing area is left out.
 */
export function parseSeaIce(csv: string): Map<string, number> {
  const lines = csv.split(/\r?\n/);
  const head = (lines[0] ?? "").split(",").map((c) => c.trim());
  const units = (lines[1] ?? "").split(",").map((c) => c.trim());
  if (head[0] !== "Year" || head[3] !== "Extent" || head[4] !== "Missing" || units[3] !== "10^6 sq km") fail("nsidc_bad_header");
  const out = new Map<string, number>();
  for (const line of lines.slice(2)) {
    if (!line.trim()) continue;
    const c = line.split(",").map((x) => x.trim());
    const [y, mo, d, extent, missing] = [c[0] ?? "", c[1] ?? "", c[2] ?? "", Number(c[3]), Number(c[4])];
    if (!/^\d{4}$/.test(y) || !/^\d{1,2}$/.test(mo) || !/^\d{1,2}$/.test(d) || !Number.isFinite(extent) || !Number.isFinite(missing)) return fail("nsidc_bad_row");
    if (missing > 0 || extent <= 0) continue;
    out.set(`${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`, Math.round(extent * 1e6));
  }
  return out;
}

export async function readSeaIce(ctx: HumanCtx): Promise<Observation[]> {
  const res = await ctx.get(NSIDC_NORTH_DAILY, {}, { timeoutMs: 25_000 });
  if (res.status !== 200) fail(`nsidc_http_${res.status}`);
  const days = parseSeaIce(res.text);
  const today = dayOf(ctx.now);
  const since = dayOf(ctx.now - ctx.window * 864e5);
  for (const d of days.keys()) if (d >= today || d < since) days.delete(d);
  if (!days.size) fail("nsidc_empty");
  return sortByPeriod(days);
}

// ---------------------------------------------------------------------------------------------------------------
// $EBT: people on food stamps in New York State, from the state's own monthly caseload file
// ---------------------------------------------------------------------------------------------------------------

export const NY_SNAP_API = "https://data.ny.gov/resource/dq6j-8u8z.json";

/**
 * Rows of year, month_code, sum(total_snap_persons) as p, count(*) as n: one row per month, summed over the state's
 * social services districts. A month is printed only when it carries as many districts as the most districts any
 * month in the answer carries, so a month the state is still filling in never prints short.
 */
export function parseNySnap(body: unknown): Map<string, number> {
  if (!Array.isArray(body)) return fail("snap_bad_shape");
  const rows: { m: string; p: number; n: number }[] = [];
  for (const r of body as Record<string, unknown>[]) {
    const y = asText(r.year);
    const mc = asText(r.month_code);
    const p = Number(r.p);
    const n = Number(r.n);
    if (!/^\d{4}$/.test(y) || !/^(?:[1-9]|1[0-2])$/.test(mc) || !Number.isInteger(p) || p <= 0 || !Number.isInteger(n) || n <= 0) return fail("snap_bad_row");
    rows.push({ m: `${y}-${mc.padStart(2, "0")}-01`, p, n });
  }
  const full = Math.max(0, ...rows.map((r) => r.n));
  const out = new Map<string, number>();
  for (const r of rows) if (r.n === full) out.set(r.m, r.p);
  return out;
}

export async function readNySnap(f: { from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const q = new URLSearchParams({
    $select: "year, month_code, sum(total_snap_persons) as p, count(*) as n",
    $where: `year >= ${f.from.slice(0, 4)}`,
    $group: "year, month_code",
    $limit: "1000",
  });
  const months = parseNySnap(await json(ctx.get, `${NY_SNAP_API}?${q.toString()}`, "snap", 25_000));
  const windowStart = monthOf(dayOf(ctx.now - ctx.window * 864e5));
  const end = monthOf(dayOf(ctx.now));
  for (const m of months.keys()) if (m < f.from || m < windowStart || m >= end) months.delete(m);
  if (!months.size) fail("snap_empty");
  return sortByPeriod(months);
}

// ---------------------------------------------------------------------------------------------------------------
// One row per month with a column per place, summed across the row: $UNDERWATER (Maryland, one column per county)
// ---------------------------------------------------------------------------------------------------------------

export type SocrataWide = { domain: string; dataset: string; dateField: string; where: string; columns: string[]; from: string };

/**
 * Rows of the date field and the sum of every place column (`t`), as a map of month to total. A row is keyed by the
 * month of its date: Maryland's file dates July 2023 the 23rd and every other month the 1st. A file with two rows for
 * one month, a date that is not a date, or a total that is not a whole number fails the read.
 */
export function parseSocrataWide(body: unknown, dateField: string): Map<string, number> {
  if (!Array.isArray(body)) return fail("wide_bad_shape");
  const out = new Map<string, number>();
  for (const r of body as Record<string, unknown>[]) {
    const d = asText(r[dateField]).slice(0, 10);
    // A county left blank makes Socrata's sum null, which Number() would read as 0: a missing total fails instead.
    const t = r.t === null || r.t === undefined || r.t === "" ? NaN : Number(r.t);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isInteger(t) || t < 0) return fail("wide_bad_row");
    const m = monthOf(d);
    if (out.has(m)) return fail("wide_duplicate_month");
    out.set(m, t);
  }
  return out;
}

export async function readSocrataWide(f: SocrataWide, ctx: HumanCtx): Promise<Observation[]> {
  if (!f.columns.length || f.columns.some((c) => !/^[a-z0-9_]+$/.test(c))) fail("wide_bad_columns");
  const windowStart = monthOf(dayOf(ctx.now - ctx.window * 864e5));
  const since = f.from > windowStart ? f.from : windowStart;
  const q = new URLSearchParams({
    $select: `${f.dateField}, ${f.columns.join(" + ")} as t`,
    $where: `${f.where} AND ${f.dateField} >= '${since}T00:00:00'`,
    $order: f.dateField,
    $limit: "1000",
  });
  const months = parseSocrataWide(await json(ctx.get, `https://${f.domain}/resource/${f.dataset}.json?${q.toString()}`, "wide", 25_000), f.dateField);
  const end = monthOf(dayOf(ctx.now));
  for (const m of months.keys()) if (m >= end) months.delete(m);
  if (!months.size) fail("wide_empty");
  return sortByPeriod(months);
}
