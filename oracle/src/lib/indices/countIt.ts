/**
 * Count it yourself (Dec 22 2026): what a reader's browser needs to ask a city's own server for the records behind a
 * published month, and how the answer is read. Pure and browser safe: types are the only imports, so the registry
 * never travels to the page. The query is built by the same function the daily reader uses (readSocrataMonths in
 * fringe.ts), so the page can only ask for the rule that made the number.
 *
 * The browser asks for one count per day, about 1 KB. It never asks for a row, an address or a name.
 */
import type { IndexDef, RowRecord } from "./registry";
import type { SocrataCount } from "./fringe";

const DAY_MS = 864e5;

/** The first day of the month after `month` (YYYY-MM-01). Plain calendar arithmetic, no time zone. */
export function nextMonth(month: string): string {
  const [y = NaN, m = NaN] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

/** Every day of a month, YYYY-MM-DD, in order. */
export function daysOfMonth(month: string): string[] {
  const n = Math.round((Date.parse(nextMonth(month)) - Date.parse(month)) / DAY_MS);
  return Array.from({ length: n }, (_, i) => `${month.slice(0, 8)}${String(i + 1).padStart(2, "0")}`);
}

/** What names each record once in a query, or null when no id is checked: a column, or several joined. An empty cell in any of them names nothing. */
export function recordKey(record: RowRecord | undefined): string | null {
  if (!record || !("id" in record) || record.repeats) return null;
  const columns = typeof record.id === "string" ? [record.id] : record.id;
  if (!columns.length || columns.some((c) => !/^[a-z0-9_]+$/.test(c))) throw new Error("socrata_bad_record_id");
  return columns.join(" || '/' || ");
}

/**
 * The one Socrata query behind a counted month: the index's rule, and the date field from the first day of `from` up
 * to, not including, `before`. The reader groups it by month ("m") and the page by day ("d"). The dates are the
 * city's own local dates, as its file writes them. A month's count of rows also asks how many different records they
 * are ("i"), so the reader can refuse a file that repeats one.
 */
export function socrataCountUrl(s: SocrataCount, by: "month" | "day", from: string, before: string): string {
  const [trunc, key] = by === "month" ? ["date_trunc_ym", "m"] : ["date_trunc_ymd", "d"];
  const id = by === "month" && !s.sum && !s.distinct ? recordKey(s.record) : null;
  const q = new URLSearchParams({
    $select: `${trunc}(${s.dateField}) as ${key}, ${s.sum ? `sum(${s.sum})` : s.distinct ? `count(distinct ${s.distinct})` : "count(*)"} as n${s.rows ? ", count(*) as k" : ""}${s.everyDay && s.sum ? `, count(${s.sum}) as k, count(*) as r, count(distinct ${s.dateField} || ${s.everyDay.key}) as d, count(distinct ${s.everyDay.key}) as s` : ""}${s.updated ? ", max(:updated_at) as u" : ""}${id ? `, count(distinct ${id}) as i` : ""}`,
    $where: `${s.where}${s.except ? ` AND NOT (${s.except.where} AND ${s.dateField} < '${s.except.before}T00:00:00')` : ""} AND ${s.dateField} >= '${from}T00:00:00' AND ${s.dateField} < '${before}T00:00:00'`,
    $group: key,
    $order: key,
    $limit: "1000",
  });
  return `https://${s.domain}/resource/${s.dataset}.json?${q.toString()}`;
}

/**
 * The indexes a reader can count, and whose server answers. One file, one rule, whole records, terms read. The hosts
 * are named one by one in connect-src (src/lib/csp.ts CITY_HOSTS); countIt.test.ts holds the two lists together.
 */
export const COUNT_IT: Readonly<Record<string, string>> = {
  BOOM: "New York City",
  TAG: "San Francisco",
  COYOTE: "Chicago",
  POTHOLE: "Chicago",
};

/** What the page hands the browser: the city's file, the rule and the month, and the number as we published it. */
export type CountSpec = {
  ticker: string;
  source: Pick<SocrataCount, "domain" | "dataset" | "dateField" | "where">;
  city: string;
  /** The month counted, by its first day. */
  period: string;
  unit: readonly [string, string];
  /** The number as first published, and the day it was recorded; the stored value and no day when no original is on file. */
  published: number;
  publishedOn: string | null;
  /** The proofs could not be read, so the stored value stands in for the original and the page says so. */
  originalUnread: boolean;
  /** The value stored now, and the day it was revised when it differs from the original. */
  stored: number;
  revisedOn: string | null;
  /** The notice the city's terms ask every use to carry. */
  notice: string | null;
};

type Original = { value: number; sealed_day: string; revised_on: string | null };

/** `original` is null when the month has no original on file, undefined when the proofs could not be read. */
export function countSpec(
  def: Pick<IndexDef, "ticker" | "fetch" | "unit" | "source">,
  complete: { period: string; value: number } | null | undefined,
  original: Original | null | undefined,
): CountSpec | null {
  const city = COUNT_IT[def.ticker];
  const only = def.fetch.kind === "socrata_months" && def.fetch.sources.length === 1 ? def.fetch.sources[0] : undefined;
  if (!city || !complete || !only || only.except || only.distinct) return null;
  const { domain, dataset, dateField, where, sum, rows, everyDay } = only;
  if (sum !== undefined || rows !== undefined || everyDay !== undefined) return null;
  return {
    ticker: def.ticker,
    source: { domain, dataset, dateField, where },
    city,
    period: complete.period,
    unit: def.unit,
    published: original?.value ?? complete.value,
    publishedOn: original?.sealed_day ?? null,
    originalUnread: original === undefined,
    stored: complete.value,
    revisedOn: original?.revised_on ?? null,
    notice: def.source.attribution ?? null,
  };
}

export const countUrl = (spec: Pick<CountSpec, "source" | "period">) => socrataCountUrl(spec.source, "day", spec.period, nextMonth(spec.period));

export type DayCount = { day: string; n: number };

/**
 * The city's answer as one count per day of the month. A day the city leaves out had no records and is 0. Anything
 * else that is not exactly the answer asked for (a day outside the month, a day twice, a count that is not a whole
 * number) is null, never a smaller count. So is an answer with no days at all: the daily reader does not take a file's
 * silence for zero either (readSocrataMonths, socrata_behind).
 */
export function parseCityDays(body: unknown, month: string): DayCount[] | null {
  if (!Array.isArray(body) || !body.length) return null;
  const days = new Map(daysOfMonth(month).map((d) => [d, 0]));
  const seen = new Set<string>();
  for (const r of body as Record<string, unknown>[]) {
    const day = /^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.0+)?$/.exec(typeof r?.d === "string" ? r.d : "")?.[1];
    const n = typeof r?.n === "string" && /^\d+$/.test(r.n) ? Number(r.n) : r?.n;
    if (!day || !days.has(day) || seen.has(day) || typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) return null;
    seen.add(day);
    days.set(day, n);
  }
  return [...days].map(([day, n]) => ({ day, n }));
}

export const sumDays = (days: readonly DayCount[]) => days.reduce((t, d) => t + d.n, 0);

export const CITY_TIMEOUT_MS = 8_000;
export type CityAnswer =
  | { ok: true; days: DayCount[]; ms: number }
  /** silent: no answer, an error or the time ran out. unreadable: an answer that is not a count per day. */
  | { ok: false; why: "silent" | "unreadable" };

/**
 * Ask the city once. No cookies and no referrer go with it. The clock covers the whole answer, body included, and the
 * wait ends at `timeoutMs` even when the request does not notice it was cancelled.
 */
export async function askCity(
  spec: Pick<CountSpec, "source" | "period">,
  o: { fetcher?: typeof fetch; timeoutMs?: number; clock?: () => number } = {},
): Promise<CityAnswer> {
  const { fetcher = fetch, timeoutMs = CITY_TIMEOUT_MS, clock = () => performance.now() } = o;
  const stop = new AbortController();
  const started = clock();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => {
    timer = setTimeout(() => { stop.abort(); done(null); }, timeoutMs);
  });
  const read = async () => {
    const res = await fetcher(countUrl(spec), { signal: stop.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
    return res.ok ? await res.text() : null;
  };
  try {
    const text = await Promise.race([read(), late]);
    if (text === null) return { ok: false, why: "silent" };
    const ms = clock() - started;
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return { ok: false, why: "unreadable" };
    }
    const days = parseCityDays(body, spec.period);
    return days ? { ok: true, days, ms } : { ok: false, why: "unreadable" };
  } catch {
    return { ok: false, why: "silent" };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const num = (n: number) => n.toLocaleString("en-US");
/** "Nov 8" from 2026-11-08, read from the text: no Date, so no time zone can move it. */
export const shortDay = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;
export const longDay = (day: string) => `${shortDay(day)}, ${day.slice(0, 4)}`;
/** "Nov 2026" from 2026-11-01. */
export const monthWord = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
export const countWord = (n: number, unit: readonly [string, string]) => `${num(n)} ${unit[n === 1 ? 0 : 1]}`;

export type Verdict = { kind: "same" | "more" | "fewer" | "silent" | "unreadable"; line: string; notes: string[] };

/** What the answer says beside the number as first published. No answer is never a mismatch. */
export function verdictOf(answer: CityAnswer, spec: Pick<CountSpec, "published" | "publishedOn" | "originalUnread" | "stored" | "revisedOn">): Verdict {
  if (!answer.ok) {
    return answer.why === "silent"
      ? { kind: "silent", line: "The city did not answer.", notes: [] }
      : { kind: "unreadable", line: "The city's answer could not be read.", notes: [] };
  }
  const total = sumDays(answer.days);
  const notes: string[] = [];
  const { published, publishedOn, stored, revisedOn } = spec;
  const revised = spec.originalUnread ? ["The number as first published could not be read."]
    : stored !== published ? [`Our record now reads ${num(stored)}${revisedOn ? `, revised ${longDay(revisedOn)}` : ""}.`] : [];
  if (total === published) return { kind: "same", line: `The same: ${num(total)}.`, notes: revised };
  const ours = publishedOn ? `We published ${num(published)} on ${longDay(publishedOn)}.` : `Our record reads ${num(published)}.`;
  const more = total > published;
  notes.push(more ? "Late reports can raise the count." : "A city can remove or recode reports later.", ...revised);
  return { kind: more ? "more" : "fewer", line: `The city now has ${num(total)}. ${ours}`, notes };
}

/** One day with more than a quarter of the month's records, said from the same counts. No cause is given. */
export function bigDayLine(days: readonly DayCount[]): string | null {
  const total = sumDays(days);
  const first = days[0];
  if (!first) return null;
  const top = days.reduce((a, b) => (b.n > a.n ? b : a), first);
  if (top.n * 4 <= total) return null;
  return `${shortDay(top.day)} alone is ${Math.round((top.n / total) * 100)}% of the month.`;
}

// ---------------------------------------------------------------------------------------------------------------
// The marks
// ---------------------------------------------------------------------------------------------------------------

export const MAX_MARKS = 1_000;

/** How many records one mark stands for: 1 up to 1,000 records, then the smallest of 2, 5, 10, 20, 50 ... that keeps to 1,000 marks. */
export function markUnit(total: number): number {
  for (let ten = 1; ; ten *= 10) for (const k of [1, 2, 5]) if (total <= MAX_MARKS * k * ten) return k * ten;
}

export function markNote(unit: number, words: readonly [string, string]): string {
  return unit === 1 ? `One mark is one ${words[0]}.` : `One mark is ${num(unit)} ${words[1]}. Smaller marks are fewer.`;
}

/** The marks of one day: full ones, and a last one whose area is the part of a unit left over. */
export function marksOf(n: number, unit: number): number[] {
  const full = Math.floor(n / unit);
  const rest = n - full * unit;
  return [...Array<number>(full).fill(1), ...(rest ? [rest / unit] : [])];
}

const MAX_CELL = 14;

/** The largest square cell, and how many sit side by side in a day, that fits the tallest day in the plot. */
export function cellFor(most: number, slot: number, height: number): { cell: number; across: number } {
  let best = { cell: 0, across: 1 };
  for (let across = 1; across <= Math.max(1, most); across++) {
    const cell = Math.min(MAX_CELL, slot / across, height / Math.max(1, Math.ceil(most / across)));
    if (cell > best.cell) best = { cell, across };
    if (slot / across < best.cell) break;
  }
  return best;
}

/** From the answer to the last mark at rest: 1.4 s, so a late frame still ends inside 1.5 s. */
export const FALL_MS = 1_400;
/** How long one mark falls. */
export const DROP_MS = 380;
/** A landed mark gives once and is still. */
export const SETTLE_MS = 100;

/**
 * When each day has landed. Days land in order. Half the time is shared evenly and half by size, so a quiet day is
 * still seen and a big one pours. A day with no records lands with the day before it.
 */
export function dayLandings(marks: readonly number[]): number[] {
  const busy = marks.filter((m) => m > 0).length;
  const all = marks.reduce((a, b) => a + b, 0);
  const span = FALL_MS - SETTLE_MS - DROP_MS;
  let at = DROP_MS;
  return marks.map((m) => (at += m > 0 ? span * (0.5 / busy + (0.5 * m) / all) : 0));
}

/** When mark `j` of `count` lands, between the day before's landing and its own day's. */
export const markLanding = (from: number, to: number, j: number, count: number) => from + ((to - from) * (j + 1)) / count;

/** How far above its place a mark is at `t`, as a share of its drop (1 is the top, 0 is at rest): it falls as things fall. */
export function heightAt(t: number, landing: number): number | null {
  const u = (t - (landing - DROP_MS)) / DROP_MS;
  if (u < 0) return null;
  if (u < 1) return 1 - u * u;
  const s = (t - landing) / SETTLE_MS;
  return s < 1 - 1e-9 ? 0.012 * Math.sin(Math.PI * s) : 0;
}

/** The sum of the days that have landed by `t`: the only figure shown while marks fall. */
export function countedBy(t: number, days: readonly DayCount[], landings: readonly number[]): number {
  return days.reduce((sum, d, i) => {
    const at = landings[i];
    return at !== undefined && at <= t + 1e-6 ? sum + d.n : sum;
  }, 0);
}
