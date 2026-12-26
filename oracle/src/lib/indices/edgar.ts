/**
 * The ninth batch (Dec 7 2026): six weekly counts of what US public companies file with the SEC, read from one shared
 * EDGAR reader. Three count 8-Ks by the item the filer tags (Item 3.01 delisting notices for $DELIST, Item 1.03
 * bankruptcy for $CHAPTER11, Item 4.02 non-reliance on past statements for $RESTATED). Three count filings whose text
 * matches a fixed phrase rule ($QFEAR, $GOINGCONCERN, $AIFIRED). The rules, the hand checks and the SEC's terms are
 * in docs/Source Contracts Fringe Indexes 2026-11-12.md, the ninth batch.
 *
 * Everything goes through EDGAR full-text search (efts.sec.gov/LATEST/search-index), the index behind
 * sec.gov/edgar/search. Asked with no query it returns one hit per filing; asked with a query it returns one hit per
 * matching document, exhibits included. A page holds 100 hits.
 *
 * SEC fair access: every request names Tickerz and a contact in its User-Agent (EDGAR_UA), and requests leave at most
 * one every EDGAR_GAP_MS across every EDGAR index in the process, five a second where the SEC allows ten. Nothing
 * here writes. Every parser fails closed: a page that does not look like the one the rule describes throws, and the
 * week stays open.
 */
import { addDays, dayOf, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";
import type { EdgarTextRule } from "./registry";
import { asText } from "../asText";
import { must } from "../must";

class EdgarSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new EdgarSourceError(code); };

const DAY = 864e5;
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
/** The Saturday a day's Sunday to Saturday week ends on. */
export const saturdayOf = (day: string) => addDays(day, (6 - weekday(day) + 7) % 7);

/** The SEC asks automated readers to declare who they are and how to reach them. */
export const EDGAR_UA = "tickerz-agent/edgar desk@tickerz.com";
export const EFTS = "https://efts.sec.gov/LATEST/search-index";
/** EDGAR full-text search returns 100 hits a page whatever size is asked. */
export const EFTS_PAGE = 100;
/** No week of 8-Ks has passed 2,500 filings; a scan longer than this is a misread or a changed source. */
export const EDGAR_MAX_PAGES = 40;
/** The newest weeks read again on every run, so a filing the index adds late is kept as a revision. */
export const EDGAR_REREAD_WEEKS = 2;
/** A run starts no new week after this long, so all six indexes finish inside the cron's 28 second budget. */
export const EDGAR_RUN_MS = 16_000;
/** The gap between two requests to the SEC, across every EDGAR index in this process: five a second at most. And the wait
 * before a failed request is asked again. The tests set both to 0 so nothing waits. */
export const edgarPace = { gapMs: 200, retryMs: 1000 };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// One request at a time is admitted: each waits for the one before it to be sent, then for edgarPace.gapMs from the
// moment that send returned. Slots are not reserved ahead on a timer, so a getter that blocks the event loop (the
// backfill's curl) cannot make several expired slots fire at once.
let paceChain: Promise<void> = Promise.resolve();
let lastSent = Number.NEGATIVE_INFINITY;
/** Wait for this request's turn. Call the returned function once: with true right after sending, false if not sent. */
export async function pace(): Promise<(sent: boolean) => void> {
  let release!: () => void;
  const released = new Promise<void>((r) => { release = r; });
  const before = paceChain;
  paceChain = before.then(() => released);
  await before;
  // A timer can fire a millisecond early: wait again until the full gap has passed.
  for (let wait = lastSent + edgarPace.gapMs - Date.now(); wait > 0; wait = lastSent + edgarPace.gapMs - Date.now()) await sleep(wait);
  let done = false;
  return (sent: boolean) => {
    if (done) return;
    done = true;
    if (sent) lastSent = Date.now();
    release();
  };
}

// ---------------------------------------------------------------------------------------------------------------
// One page of EDGAR full-text search
// ---------------------------------------------------------------------------------------------------------------

export type EftsHit = {
  /** "accession:file name", one per document. */
  id: string;
  /** The filing's accession number, 0001234567-26-000123. */
  adsh: string;
  /** The form as filed: "8-K", "8-K/A", "10-Q". */
  form: string;
  fileDate: string;
  /** Filer CIKs, the primary filer first. */
  ciks: string[];
  /** 8-K items the filer tagged, "3.01". Empty for other forms. */
  items: string[];
  /** The filers' SIC codes, as EDGAR lists them. */
  sics: string[];
  /** The matching document's type: "8-K", "EX-99.1", "10-Q". */
  fileType: string;
};

const ADSH = /^\d{10}-\d{2}-\d{6}$/;
const strings = (v: unknown, code: string): string[] => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return fail(code);
  return v as string[];
};

/**
 * { hits: { total: { value, relation }, hits: [{ _id, _source: { adsh, form, file_date, ciks, items, sics, file_type } }] } }.
 * The total must be exact ("eq"); a hit with an accession number, a date or a form of another shape fails.
 */
export function parseEftsPage(body: unknown): { total: number; hits: EftsHit[] } {
  const h = (body as { hits?: { total?: { value?: unknown; relation?: unknown }; hits?: unknown } })?.hits;
  const total = h?.total?.value;
  if (typeof total !== "number" || !Number.isInteger(total) || total < 0) return fail("edgar_bad_shape");
  if (h?.total?.relation !== "eq") return fail("edgar_inexact_total");
  if (!Array.isArray(h.hits)) return fail("edgar_bad_shape");
  const hits = (h.hits as { _id?: unknown; _source?: Record<string, unknown> }[]).map((x): EftsHit => {
    const s = x?._source;
    if (!s || typeof x._id !== "string") return fail("edgar_bad_shape");
    const adsh = asText(s.adsh);
    if (!ADSH.test(adsh) || !x._id.startsWith(`${adsh}:`)) return fail("edgar_bad_accession");
    const fileDate = asText(s.file_date);
    if (!isDay(fileDate)) return fail("edgar_bad_date");
    const form = asText(s.form);
    if (!/^[0-9A-Z][0-9A-Z -]*(\/A)?$/.test(form)) return fail("edgar_bad_form");
    const ciks = strings(s.ciks, "edgar_bad_cik");
    if (!ciks.length || ciks.some((c) => !/^\d{10}$/.test(c))) return fail("edgar_bad_cik");
    const items = strings(s.items, "edgar_bad_items");
    if (items.some((i) => !/^\d{1,2}\.\d{2}$/.test(i))) return fail("edgar_bad_items");
    return { id: x._id, adsh, form, fileDate, ciks, items, sics: strings(s.sics, "edgar_bad_sic"), fileType: asText(s.file_type) };
  });
  return { total, hits };
}

/** The URL of one page: `forms` filed from `start` to `end`, both included, matching `q` when there is one. */
export function eftsUrl(p: { q?: string; forms: readonly string[]; start: string; end: string; from: number }): string {
  const params = new URLSearchParams();
  if (p.q) params.set("q", p.q);
  params.set("forms", p.forms.join(","));
  params.set("dateRange", "custom");
  params.set("startdt", p.start);
  params.set("enddt", p.end);
  if (p.from) params.set("from", String(p.from));
  return `${EFTS}?${params.toString()}`;
}

// A 403 or 429 is the SEC asking this reader to slow down. Once one comes back in a run, no request of that run is
// sent again, including pages already waiting for their turn in pace() and the other EDGAR indexes of the run.
const haltedRuns = new Map<number, string>();
function halt(ctx: HumanCtx, reason: string): never {
  haltedRuns.set(ctx.now, reason);
  // Keep the last few runs only: a long process sees one run a day.
  for (const k of haltedRuns.keys()) if (haltedRuns.size > 16) haltedRuns.delete(k);
  return fail(reason);
}
function checkHalt(ctx: HumanCtx): void {
  const reason = haltedRuns.get(ctx.now);
  if (reason) fail(reason);
}

async function eftsPage(ctx: HumanCtx, url: string): Promise<{ total: number; hits: EftsHit[] }> {
  // EDGAR full-text search answers a few requests in a thousand with a 500; two tries more, a second apart.
  for (let attempt = 0; ; attempt++) {
    checkHalt(ctx);
    const turn = await pace();
    let res: { status: number; text: string } | null = null;
    try {
      // Checked again after the wait: a page queued behind one that drew a 429 must not be sent.
      checkHalt(ctx);
      const answer = ctx.get(url, { "user-agent": EDGAR_UA, accept: "application/json" }, { timeoutMs: 12_000 });
      // The gap to the next request runs from here, once the send has returned.
      turn(true);
      res = await answer;
    } catch (e) {
      turn(false);
      if ((e as Error).message === "edgar_http_403" || (e as Error).message === "edgar_http_429") throw e;
      if (attempt >= 2) throw e;
    }
    if (res && res.status === 200) {
      let body: unknown;
      try { body = JSON.parse(res.text); } catch { return fail("edgar_bad_json"); }
      return parseEftsPage(body);
    }
    // 403 and 429 are the SEC asking a reader to slow down: stop for this run rather than ask again.
    if (res && (res.status === 403 || res.status === 429)) return halt(ctx, `edgar_http_${res.status}`);
    if (attempt >= 2) return fail(`edgar_http_${res?.status ?? "timeout"}`);
    await sleep(edgarPace.retryMs);
  }
}

/**
 * Every hit for one query and one week. The first page gives the total; the rest are asked together, paced. Every
 * hit must come back exactly once: the index has been seen to hand the same page twice under load, so a scan whose
 * distinct hits do not match the total is read again, then fails.
 */
export async function eftsScan(ctx: HumanCtx, p: { q?: string; forms: readonly string[]; start: string; end: string }): Promise<EftsHit[]> {
  for (let attempt = 0; ; attempt++) {
    const first = await eftsPage(ctx, eftsUrl({ ...p, from: 0 }));
    const pages = Math.ceil(first.total / EFTS_PAGE);
    if (pages > EDGAR_MAX_PAGES) return fail("edgar_too_many_pages");
    const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => eftsPage(ctx, eftsUrl({ ...p, from: (i + 1) * EFTS_PAGE }))));
    if (rest.some((r) => r.total !== first.total)) {
      if (attempt >= 1) return fail("edgar_total_moved");
      continue;
    }
    const byId = new Map<string, EftsHit>();
    for (const h of [first, ...rest].flatMap((r) => r.hits)) byId.set(h.id, h);
    if (byId.size !== first.total) {
      if (attempt >= 1) return fail("edgar_pages_repeated");
      continue;
    }
    for (const h of byId.values()) if (h.fileDate < p.start || h.fileDate > p.end) return fail("edgar_out_of_week");
    return [...byId.values()];
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------------------------------------------

/** 8-Ks filed in a week whose item list includes `item`. Amendments (8-K/A) are left out; each filing counts once. */
export function countItem(hits: readonly EftsHit[], item: string): number {
  const filings = new Set<string>();
  for (const h of hits) if (h.form === "8-K" && h.items.includes(item)) filings.add(h.adsh);
  return filings.size;
}

export type TextRule = EdgarTextRule;

const quote = (p: string) => {
  if (!p || /["()]/.test(p)) return fail("edgar_bad_phrase");
  return `"${p}"`;
};

/**
 * The queries a text rule sends, in EDGAR full-text search's syntax: a quoted phrase is matched as a phrase, phrases
 * side by side must all match, "a" OR "b" needs one of them, -"c" leaves out documents containing it. Matching ignores
 * case and does not stem ("raise" does not match "raised"). Parentheses are not used: the index answers none.
 */
export function textQueries(r: TextRule): string[] {
  if (!r.anchors.length && !r.any.length) return fail("edgar_empty_rule");
  const tail = [r.any.map(quote).join(" OR "), ...r.none.map((p) => `-${quote(p)}`)].filter(Boolean).join(" ");
  return r.anchors.length ? r.anchors.map((a) => [quote(a), tail].filter(Boolean).join(" ")) : [tail];
}

const docTypeOk = (t: string, types: readonly string[]) => !types.length || types.some((p) => t === p || t.startsWith(`${p}.`));

/** Distinct companies or filings among the hits that pass the rule's form, document type and SIC filters. */
export function countText(hits: readonly EftsHit[], r: TextRule): number {
  const keys = new Set<string>();
  for (const h of hits) {
    if (!r.forms.includes(h.form)) continue;
    if (!docTypeOk(h.fileType, r.docTypes)) continue;
    if (h.sics.some((s) => r.excludeSic.includes(s))) continue;
    keys.add(r.per === "company" ? must(h.ciks[0]) : h.adsh);
  }
  return keys.size;
}

// ---------------------------------------------------------------------------------------------------------------
// The readers
// ---------------------------------------------------------------------------------------------------------------

/** Every Saturday a run may print: from the first full week after `from` to the newest one `settleDays` have passed. */
export function edgarWeeks(from: string, settleDays: number, ctx: Pick<HumanCtx, "now" | "window">): string[] {
  const today = dayOf(ctx.now);
  const windowStart = dayOf(ctx.now - ctx.window * DAY);
  const start = from > windowStart ? from : windowStart;
  // The first Saturday whose Sunday is on or after `start`.
  const first = addDays(start, (7 - weekday(start)) % 7 + 6);
  let last = saturdayOf(addDays(today, -(settleDays + 1)));
  if (last > addDays(today, -(settleDays + 1))) last = addDays(last, -7);
  const out: string[] = [];
  for (let w = first; w <= last; w = addDays(w, 7)) out.push(w);
  return out;
}

/**
 * Read `want` weeks newest first, at most EDGAR_RUN_MS. A week whose scan fails is left for the next run; the weeks
 * that answered still print. Only when no week answers does the read fail, with the first error.
 */
async function readWeeks(want: readonly string[], one: (sat: string) => Promise<number>, done: Set<string>): Promise<Observation[]> {
  const started = Date.now();
  const out: Observation[] = [];
  const errors: Error[] = [];
  for (const sat of want) {
    if (Date.now() - started > EDGAR_RUN_MS) break;
    try {
      out.push({ period: sat, value: await one(sat) });
      done.add(sat);
    } catch (e) {
      if ((e as Error).message === "edgar_http_403" || (e as Error).message === "edgar_http_429") { errors.push(e as Error); break; }
      errors.push(e as Error);
    }
  }
  if (!out.length && errors.length) throw errors[0];
  return out.sort((a, b) => (a.period < b.period ? -1 : 1));
}

// Weeks read again in this run, per reader. A caller that reads the same run more than once (the backfill script, in
// passes with what is on file) gets the newest weeks once, so their reread cannot use up every pass's time.
const refreshed = new Map<string, Set<string>>();
function refreshedIn(ctx: HumanCtx, reader: string): Set<string> {
  const key = `${ctx.now}|${reader}`;
  let set = refreshed.get(key);
  if (!set) {
    set = new Set();
    refreshed.set(key, set);
    for (const k of refreshed.keys()) if (refreshed.size > 64) refreshed.delete(k);
  }
  return set;
}

/** The weeks still filling in, once a run, then weeks not on file, newest first. */
function wanted(weeks: readonly string[], ctx: HumanCtx, done: ReadonlySet<string>): string[] {
  const newest = [...weeks].reverse();
  const reread = newest.slice(0, EDGAR_REREAD_WEEKS).filter((w) => !(done.has(w) && ctx.have.has(w)));
  return [...reread, ...newest.slice(EDGAR_REREAD_WEEKS).filter((w) => !ctx.have.has(w))];
}

/** Weeks the rule covers that are not on file: what a backfill still lacks once its passes end. */
export function edgarMissing(f: { from: string; settleDays: number }, ctx: Pick<HumanCtx, "now" | "window" | "have">): string[] {
  return edgarWeeks(f.from, f.settleDays, ctx).filter((w) => !ctx.have.has(w));
}

// The three item indexes run side by side on the same 8-Ks: one scan a week serves all three in a run.
const itemScans = new Map<string, Promise<EftsHit[]>>();
let itemScansRun = -1;
function scan8k(ctx: HumanCtx, sat: string): Promise<EftsHit[]> {
  if (itemScansRun !== ctx.now) {
    itemScans.clear();
    itemScansRun = ctx.now;
  }
  let p = itemScans.get(sat);
  if (!p) {
    p = eftsScan(ctx, { forms: ["8-K"], start: addDays(sat, -6), end: sat });
    // A failed scan is not kept: the next index in the run asks again.
    p.catch(() => itemScans.delete(sat));
    itemScans.set(sat, p);
  }
  return p;
}

/** $DELIST, $CHAPTER11, $RESTATED: 8-Ks filed Sunday to Saturday that tag `item`, keyed by the Saturday. */
export async function readEdgarItem(f: { item: string; from: string; settleDays: number }, ctx: HumanCtx, period?: string): Promise<Observation[]> {
  if (!/^\d\.\d{2}$/.test(f.item)) fail("edgar_bad_item");
  const weeks = edgarWeeks(f.from, f.settleDays, ctx);
  // The Oracle must receive its own full snapshot. A shared item scan
  // records bytes only for the first caller and includes no later corrections.
  if (period !== undefined) {
    if (!weeks.includes(period)) return [];
    const hits = await eftsScan(ctx, { forms: ["8-K"], start: addDays(period, -6), end: period });
    return [{ period, value: countItem(hits, f.item) }];
  }
  const done = refreshedIn(ctx, `item:${f.item}`);
  return readWeeks(wanted(weeks, ctx, done), async (sat) => countItem(await scan8k(ctx, sat), f.item), done);
}

/** $QFEAR, $GOINGCONCERN, $AIFIRED: filings Sunday to Saturday whose text matches the rule, keyed by the Saturday. */
export async function readEdgarText(f: TextRule & { from: string; settleDays: number }, ctx: HumanCtx, period?: string): Promise<Observation[]> {
  const weeks = edgarWeeks(f.from, f.settleDays, ctx);
  const queries = textQueries(f);
  const done = period === undefined ? refreshedIn(ctx, `text:${JSON.stringify([queries, f.forms, f.docTypes ?? null, f.excludeSic ?? null, f.per])}`) : new Set<string>();
  const want = period === undefined ? wanted(weeks, ctx, done) : weeks.filter(w => w === period);
  return readWeeks(want, async (sat) => {
    const hits = (await Promise.all(queries.map((q) => eftsScan(ctx, { q, forms: f.forms, start: addDays(sat, -6), end: sat })))).flat();
    return countText(hits, f);
  }, done);
}
