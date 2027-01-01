/**
 * Recounts from the public source, one period at a time, the same way the live readers count. Used three ways:
 *   - the print path reads each configured provider with these, so two providers can agree (agree.ts);
 *   - the public recount job (scripts/oracle/cosign.ts, run in the public tickerz-open repo) counts again and
 *     co-signs only when it gets the signed value;
 *   - anyone can run them to check a print.
 * BLS, the claims file and the Solana count have their own reads below; every other signed index is read again by
 * readPeriod, through the registry's reader for its kind (coverage.ts says which indexes).
 * Every read keeps the raw response bytes, so the snapshot hash in a report can be rebuilt.
 */
import { createHash } from "node:crypto";
import { pctChange1dp } from "../indices/bls";
import { claimsSaturday, fullClaimsWeek } from "../indices/claims";
import { SIGS_PAGE, csvFields, emptyTally, readSource, tallySigs, type Getter, type Poster, type SigInfo } from "../indices/fetchers";
import type { BytesGetter } from "../indices/human";
import type { RpcPost } from "../indices/fx";
import { SOURCE_KEY_NOT_SET, type IndexDef } from "../indices/registry";
import { providerTurn } from "../chainRpc";
import { partsOf, type Parts } from "./parts";
import { must } from "../must";

/** parts: the rows the value was made from, when its reader gives them (parts.ts). */
export type RawRead = { value: number | null; bytes: Buffer; rows: number; error?: string; parts?: Parts };
export type Fetcher = typeof fetch;

export const snapshotHash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Tries per page before a read gives up: a refusal for speed or a dropped page waits 2, 4, 6, 8 s and asks again. */
export const READ_ATTEMPTS = 5;

/**
 * Successful transactions signed by a Solana account in one UTC day (the $MINTS rule: err null, finalized, counted on
 * the UTC day of block time). Pages newest first from `before` (or the chain's newest) until it passes the day's
 * start. The snapshot is every page's raw JSON, joined by newlines, in the order read.
 *
 * whole (the public recount): the rows themselves must show the entire day was read. The first page has to open at or
 * after the day's end, with `before` or without, and the read has to pass the day's start; a node that is behind,
 * starts inside the day or runs out of history gives an error, never a smaller count. The signing run does not ask for
 * it and reads as before. stopAt (Unix ms): no request starts after it; an unfinished read is an error too.
 */
export async function countSolanaDay(
  rpcUrl: string, account: string, day: string,
  opts: { before?: string; fetchImpl?: Fetcher; delayMs?: number; retryMs?: number; maxPages?: number; userAgent?: string; headers?: Record<string, string>; whole?: boolean; stopAt?: number } = {},
): Promise<RawRead> {
  const f = opts.fetchImpl ?? fetch;
  const dayStart = Date.parse(`${day}T00:00:00Z`) / 1000;
  const dayEnd = dayStart + 86_400;
  const tally = emptyTally();
  const raw: Buffer[] = [];
  let before = opts.before ?? null;
  let rows = 0;
  for (let page = 0; page < (opts.maxPages ?? 400); page++) {
    if (page > 0) await sleep(opts.delayMs ?? 250);
    const cfg: Record<string, unknown> = { limit: SIGS_PAGE, commitment: "finalized" };
    if (before) cfg.before = before;
    const payload = { jsonrpc: "2.0", id: 1, method: "getSignaturesForAddress", params: [account, cfg] };
    let text = "";
    let failure: string | null = null;
    for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
      if (attempt > 0) await sleep((opts.retryMs ?? 2_000) * attempt);
      if (opts.stopAt != null && Date.now() >= opts.stopAt) return { value: null, bytes: Buffer.concat(raw), rows, error: `out_of_time, page ${page + 1}` };
      // Alchemy's compute units and Helius's calls a second (chainRpc.ts): unpaced, a page every 120 ms is 320 CU a
      // second on Alchemy, over its free plan's 300, and the Oct 7 15:10 read of $MINTS failed there.
      await providerTurn(rpcUrl, payload);
      try {
        const r = await f(rpcUrl, {
          method: "POST", headers: { "content-type": "application/json", "user-agent": opts.userAgent ?? "tickerz-agent/oracle", ...opts.headers },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(30_000),
        });
        text = await r.text();
        if (r.status === 429 || r.status >= 500) { failure = `http_${r.status}`; continue; }
        if (r.status !== 200) return { value: null, bytes: Buffer.concat(raw), rows, error: `http_${r.status}:${text.slice(0, 60)}` };
        failure = null;
        break;
      } catch (e) {
        // A timeout or a dropped connection on one page: that page again, never the whole day.
        failure = `fetch:${(e instanceof Error ? e.name : "failed").slice(0, 30)}`;
      }
    }
    if (failure) return { value: null, bytes: Buffer.concat(raw), rows, error: `${failure} after ${READ_ATTEMPTS} tries, page ${page + 1}` };
    raw.push(Buffer.from(text + "\n", "utf8"));
    let j: { result?: SigInfo[]; error?: { message?: string } };
    try { j = JSON.parse(text); } catch { return { value: null, bytes: Buffer.concat(raw), rows, error: `not_json, page ${page + 1}` }; }
    if (!Array.isArray(j.result)) return { value: null, bytes: Buffer.concat(raw), rows, error: `rpc:${String(j.error?.message ?? "no_result").slice(0, 80)}` };
    const pg = j.result;
    rows += pg.length;
    if (opts.whole && page === 0 && !((pg.find((s) => s.blockTime != null)?.blockTime ?? 0) >= dayEnd)) {
      return { value: null, bytes: Buffer.concat(raw), rows, error: "start_not_after_day_end" };
    }
    // Signatures newer than the day are passed over; tallySigs stops at the first one older than its start.
    const inOrBefore = pg.filter((s) => s.blockTime == null || s.blockTime < dayEnd);
    const { reachedFrom } = tallySigs(inOrBefore, dayStart, tally);
    if (pg.length) before = must(pg[pg.length - 1]).signature;
    if (opts.whole && !reachedFrom && pg.length < SIGS_PAGE) {
      return { value: null, bytes: Buffer.concat(raw), rows, error: "history_ends_inside_day" };
    }
    if (reachedFrom || pg.length < SIGS_PAGE) {
      return { value: tally.days.get(day) ?? 0, bytes: Buffer.concat(raw), rows };
    }
  }
  return { value: null, bytes: Buffer.concat(raw), rows, error: "page_cap" };
}

/** A start point is a block this long after the day's end, in seconds: near enough to skip the later days. */
const START_AIM = 600;
const START_MIN = 60;
const START_MAX = 3_600;
/** Small calls one search for a start point may make. It takes about 6 to 13 (measured on mainnet, Dec 24 2026). */
export const START_CALLS = 40;
/** A day that ended longer ago than this is read from a start point; a newer one from the chain's newest signature. */
const START_AFTER_MS = 86_400_000;
/**
 * A day that ended longer ago than this is not paged from the chain's newest signature: $MINTS runs to about 57 pages a
 * day (Dec 24 2026), so the 400 page cap ends about 7 days back, and the pages would be spent for no count.
 */
const PAGED_REACH_MS = 6 * 86_400_000;

type SolanaReadOpts = Pick<NonNullable<Parameters<typeof countSolanaDay>[3]>, "fetchImpl" | "delayMs" | "retryMs" | "headers" | "stopAt">;

/**
 * A signature from a block START_MIN to START_MAX seconds after a moment (Unix seconds), to page an account back from.
 * getSignaturesForAddress takes any transaction's signature as `before`, not only one of the account's. The slot is
 * found from block times, each guess corrected by the pace between the last two. Null when none was found.
 */
export async function solanaSignatureAfter(rpcUrl: string, sec: number, opts: SolanaReadOpts = {}): Promise<string | null> {
  const f = opts.fetchImpl ?? fetch;
  let calls = 0;
  const ask = async <T>(method: string, params: unknown[]): Promise<T | null> => {
    for (let attempt = 0; attempt < READ_ATTEMPTS && calls < START_CALLS; attempt++) {
      if (attempt > 0) await sleep((opts.retryMs ?? 2_000) * attempt);
      if (opts.stopAt != null && Date.now() >= opts.stopAt) return null;
      const payload = { jsonrpc: "2.0", id: 1, method, params };
      calls++;
      await providerTurn(rpcUrl, payload);
      const r = await f(rpcUrl, {
        method: "POST", headers: { "content-type": "application/json", "user-agent": "tickerz-agent/oracle", ...opts.headers },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(30_000),
      }).catch(() => null);
      if (!r || r.status === 429 || r.status >= 500) continue;
      const j = (await r.json().catch(() => null)) as { result?: T } | null;
      return j?.result ?? null;
    }
    return null;
  };
  const head = await ask<number>("getSlot", [{ commitment: "finalized" }]);
  const headTime = typeof head === "number" ? await ask<number>("getBlockTime", [head]) : null;
  if (typeof head !== "number" || typeof headTime !== "number") return null;
  const aim = sec + START_AIM;
  let at = { slot: head, time: headTime };
  let pace = 0.4; // seconds a slot, corrected by the first two block times
  while (calls < START_CALLS) {
    if (at.time >= sec + START_MIN && at.time <= sec + START_MAX) {
      const block = await ask<{ blockTime?: number | null; signatures?: string[] }>("getBlock", [at.slot, { transactionDetails: "signatures", rewards: false, commitment: "finalized", maxSupportedTransactionVersion: 0 }]);
      return (block?.blockTime ?? 0) >= sec + START_MIN ? block?.signatures?.[0] ?? null : null;
    }
    let slot = at.slot + (Math.round((aim - at.time) / pace) || 1);
    let time: number | null = null;
    // A slot with no block has no time: the next one is asked.
    for (; slot > 0 && slot <= head && time == null && calls < START_CALLS; slot++) time = await ask<number>("getBlockTime", [slot]);
    if (typeof time !== "number") return null;
    const next = { slot: slot - 1, time };
    const seen = (next.time - at.time) / (next.slot - at.slot);
    if (Number.isFinite(seen) && seen > 0.05 && seen < 5) pace = seen;
    at = next;
  }
  return null;
}

/**
 * One Solana day counted again for the public recount. An older day is read from a start point just after its end, so
 * it costs that day's pages and about 10 small calls whatever its age. With no start point, or when the node does not
 * honour it, a day still within PAGED_REACH_MS is paged from the chain's newest signature; an older one is no count.
 */
export async function recountSolanaDay(rpcUrl: string, account: string, day: string, opts: SolanaReadOpts & { now?: number } = {}): Promise<RawRead> {
  const { now = Date.now(), ...read } = opts;
  const end = Date.parse(`${day}T00:00:00Z`) + 86_400_000;
  if (now - end > START_AFTER_MS) {
    const before = await solanaSignatureAfter(rpcUrl, end / 1000, read);
    const r: RawRead = before
      ? await countSolanaDay(rpcUrl, account, day, { ...read, before, whole: true })
      : { value: null, bytes: Buffer.alloc(0), rows: 0, error: "no_start_point" };
    if (r.value != null || now - end > PAGED_REACH_MS) return r;
  }
  return countSolanaDay(rpcUrl, account, day, { ...read, whole: true });
}

/** One BLS series, level by month, from the public API v1 (no key): { "2026-09": 159540, ... }. */
export async function readBlsSeries(series: string, opts: { fetchImpl?: Fetcher; startyear?: number; endyear?: number } = {}): Promise<{ levels: Record<string, number>; bytes: Buffer; error?: string }> {
  const f = opts.fetchImpl ?? fetch;
  const end = opts.endyear ?? new Date().getUTCFullYear();
  const r = await f("https://api.bls.gov/publicAPI/v1/timeseries/data/", {
    method: "POST", headers: { "content-type": "application/json", "user-agent": "tickerz-agent/oracle" },
    body: JSON.stringify({ seriesid: [series], startyear: String(opts.startyear ?? end - 1), endyear: String(end) }),
    signal: AbortSignal.timeout(30_000),
  });
  const bytes = Buffer.from(await r.text(), "utf8");
  if (r.status !== 200) return { levels: {}, bytes, error: `http_${r.status}` };
  const j = JSON.parse(bytes.toString("utf8")) as { status?: string; Results?: { series?: { data?: { year: string; period: string; value: string }[] }[] } };
  const levels: Record<string, number> = {};
  for (const d of j.Results?.series?.[0]?.data ?? []) {
    if (!/^M(0[1-9]|1[0-2])$/.test(d.period)) continue;
    const v = Number(d.value);
    if (Number.isFinite(v)) levels[`${d.year}-${d.period.slice(1)}`] = v;
  }
  return { levels, bytes, error: j.status === "REQUEST_SUCCEEDED" ? undefined : `bls_${j.status}` };
}

/** Several BLS series in one POST (one query of the daily 25), level by month for each. */
export async function readBlsMany(series: string[], opts: { fetchImpl?: Fetcher; startyear: number; endyear: number }): Promise<{ bySeries: Record<string, Record<string, number>>; bytes: Buffer; error?: string }> {
  const f = opts.fetchImpl ?? fetch;
  const r = await f("https://api.bls.gov/publicAPI/v1/timeseries/data/", {
    method: "POST", headers: { "content-type": "application/json", "user-agent": "tickerz-agent/oracle" },
    body: JSON.stringify({ seriesid: series, startyear: String(opts.startyear), endyear: String(opts.endyear) }),
    signal: AbortSignal.timeout(30_000),
  });
  const bytes = Buffer.from(await r.text(), "utf8");
  if (r.status !== 200) return { bySeries: {}, bytes, error: `http_${r.status}` };
  const j = JSON.parse(bytes.toString("utf8")) as { status?: string; Results?: { series?: { seriesID: string; data?: { year: string; period: string; value: string }[] }[] } };
  const bySeries: Record<string, Record<string, number>> = {};
  for (const s of j.Results?.series ?? []) {
    const levels: Record<string, number> = {};
    for (const d of s.data ?? []) {
      const v = Number(d.value);
      if (/^M(0[1-9]|1[0-2])$/.test(d.period) && Number.isFinite(v)) levels[`${d.year}-${d.period.slice(1)}`] = v;
    }
    bySeries[s.seriesID] = levels;
  }
  return { bySeries, bytes, error: j.status === "REQUEST_SUCCEEDED" ? undefined : `bls_${j.status}` };
}

/**
 * The Bureau's own flat files (the LABSTAT database at download.bls.gov), a second path to the same official figures
 * with no daily query cap. Not every series has a small file: the household survey's ($UNEMP) is one file of several
 * hundred megabytes, so it is read through the API only.
 */
export const BLS_FLAT_FILE: Record<string, string> = {
  CES0000000001: "https://download.bls.gov/pub/time.series/ce/ce.data.00a.TotalNonfarm.Employment",
  CUSR0000SA0: "https://download.bls.gov/pub/time.series/cu/cu.data.1.AllItems",
  // Core CPI is not in cu.data.2.Summaries (checked Oct 7 2026: every month read null there); it is in the special
  // aggregates file, 3.6 MB.
  CUSR0000SA0L1E: "https://download.bls.gov/pub/time.series/cu/cu.data.20.USCommoditiesServicesSpecial",
};

/** One series from its flat file: tab separated, padded; "series_id year period value footnotes". */
export async function readBlsFlatFile(series: string, opts: { fetchImpl?: Fetcher; fromYear?: number } = {}): Promise<{ levels: Record<string, number>; bytes: Buffer; error?: string }> {
  const url = BLS_FLAT_FILE[series];
  if (!url) return { levels: {}, bytes: Buffer.alloc(0), error: "no_flat_file" };
  const f = opts.fetchImpl ?? fetch;
  // The Bureau asks automated readers to name themselves with a contact.
  const r = await f(url, { headers: { "user-agent": "tickerz-agent/oracle (desk@tickerz.com)" }, signal: AbortSignal.timeout(60_000) });
  const bytes = Buffer.from(await r.arrayBuffer());
  if (r.status !== 200) return { levels: {}, bytes, error: `http_${r.status}` };
  return { levels: parseBlsFlat(bytes.toString("utf8"), series, opts.fromYear ?? 0), bytes };
}

export function parseBlsFlat(text: string, series: string, fromYear = 0): Record<string, number> {
  const levels: Record<string, number> = {};
  for (const line of text.split(/\r?\n/)) {
    const [id, year, period, value] = line.split("\t").map((x) => x?.trim());
    if (id !== series || !/^M(0[1-9]|1[0-2])$/.test(period ?? "") || Number(year) < fromYear) continue;
    const v = Number(value);
    if (value && Number.isFinite(v)) levels[`${year}-${must(period).slice(1)}`] = v;
  }
  return levels;
}

/**
 * A BLS index's value for a month from a level series, by the registry's transform. Null when a month it needs is
 * missing. change_x1000: (level(m) - level(m-1)) * 1000, whole jobs. level: the figure. pct_mom_1dp: the percent change
 * at one decimal, half away from zero, from the index (pctChange1dp in bls.ts, the live reader's own rounding).
 */
export function blsValue(levels: Record<string, number>, month: string, transform: "change_x1000" | "level" | "pct_mom_1dp"): number | null {
  const [y, m] = month.split("-").map(Number);
  const prev = `${m === 1 ? must(y) - 1 : y}-${String(m === 1 ? 12 : must(m) - 1).padStart(2, "0")}`;
  const a = levels[month];
  if (a == null) return null;
  if (transform === "level") return a;
  const b = levels[prev];
  if (b == null) return null;
  if (transform === "change_x1000") return Math.round((a - b) * 1000);
  return pctChange1dp(a, b);
}

/** The Labor Department's weekly claims file, every state row since 2015 (about 13 MB). */
export const DOL_CLAIMS_FILE = "https://oui.doleta.gov/unemploy/csv/ar539.csv";

/** Count raw c3 values independently of the compiled reader. Reject incomplete or conflicting
 * weeks in isolation. An identical repeated row is one claim count for that jurisdiction. Each week's
 * rows (jurisdiction code to c3) are returned beside its sum, so a report can sign them (parts.ts). */
function recountClaims(text: string, since: string, today: string): { weeks: Map<string, number>; rows: Map<string, Map<string, number>> } {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const header = csvFields(must(lines[0])).map(s => s.trim().toLowerCase());
  const [state, date, claims] = ["st", "rptdate", "c3"].map(name => {
    const i = header.indexOf(name);
    if (i < 0 || header.lastIndexOf(name) !== i) throw new Error("dol_columns_invalid");
    return i;
  });
  const weeks = new Map<string, Map<string, number>>();
  const invalid = new Set<string>();
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const fields = csvFields(must(lines[i]));
    const day = fields[must(date)]?.trim().slice(0, 10);
    if (!day || day < since || day >= today || invalid.has(day) || !claimsSaturday(day)) continue;
    const code = fields[must(state)]?.trim().toUpperCase();
    const value = fields[must(claims)]?.trim();
    const totals = weeks.get(day) ?? new Map<string, number>();
    if (!code || !value || !/^\d+$/.test(value) || (totals.has(code) && totals.get(code) !== Number(value))) {
      invalid.add(day);
      continue;
    }
    totals.set(code, Number(value));
    weeks.set(day, totals);
  }
  const out = new Map<string, number>();
  const rows = new Map<string, Map<string, number>>();
  for (const day of [...weeks.keys()].sort()) {
    const counts = weeks.get(day)!;
    if (invalid.has(day) || !fullClaimsWeek(counts)) continue;
    const sum = [...counts.values()].reduce((a, b) => a + b, 0);
    if (!Number.isSafeInteger(sum)) continue;
    out.set(day, sum);
    rows.set(day, counts);
  }
  return { weeks: out, rows };
}

/** The source columns a $LAYOFFS report's rows are keyed and valued by: the jurisdiction code and its initial claims. */
export const DOL_PARTS = { by: "st", of: "c3" } as const;

export type DolClaims = {
  weeks: Map<string, number>; bytes: Buffer; error?: string;
  /** One complete week's 53 rows as a report signs them (parts.ts), or null when the file does not give the week. */
  parts(week: string): Parts | null;
};

/** $LAYOFFS from the Labor Department's own file, retaining the original bytes for verification. */
export async function readDolClaims(opts: { fetchImpl?: Fetcher; since?: string } = {}): Promise<DolClaims> {
  const none = () => null;
  try {
    const r = await (opts.fetchImpl ?? fetch)(DOL_CLAIMS_FILE, { headers: { "user-agent": "tickerz-agent/oracle (desk@tickerz.com)" }, signal: AbortSignal.timeout(60_000) });
    if (r.status !== 200) return { weeks: new Map(), bytes: Buffer.alloc(0), error: `http_${r.status}`, parts: none };
    const bytes = Buffer.from(await r.arrayBuffer());
    const { weeks, rows } = recountClaims(bytes.toString("utf8"), opts.since ?? "2000-01-01", new Date().toISOString().slice(0, 10));
    // $LAYOFFS has no decimals, so a row's claims are already scaled like the report's value.
    return { weeks, bytes, parts: (week) => (rows.has(week) ? partsOf(DOL_PARTS.by, DOL_PARTS.of, rows.get(week)!) : null) };
  } catch (e) {
    return { weeks: new Map(), bytes: Buffer.alloc(0), error: String(e).slice(0, 80), parts: none };
  }
}

/**
 * The generic recount (coverage.ts, RECOUNT): one period of an index read again from its public source through the
 * registry's own reader for its kind (readSource), the same parse the live reader uses, with every response recorded so
 * the snapshot hash can be rebuilt. Readers that pay one request per period are told every other period is on file, so
 * they ask for this one only. The answer is the reader's number for `period`, or null with an error when the source
 * does not carry it (yet), which is no read, never a different number.
 */
export async function readPeriod(def: IndexDef, period: string, opts: { now: number; fetchImpl?: Fetcher; timeoutMs?: number }): Promise<RawRead> {
  // A source that wants a key ($MODELS) is not asked without one, and the answer names the key as what is missing.
  if (def.sourceKey && !process.env[def.sourceKey.env]?.trim()) return { value: null, bytes: Buffer.alloc(0), rows: 0, error: SOURCE_KEY_NOT_SET };
  const f = opts.fetchImpl ?? fetch;
  const raw: Buffer[] = [];
  const ua = "tickerz-agent/oracle (desk@tickerz.com)";
  const get: Getter = async (url, headers = {}, o = {}) => {
    const r = await f(url, { headers: { "user-agent": ua, ...headers }, signal: AbortSignal.timeout(o.timeoutMs ?? opts.timeoutMs ?? 30_000) });
    const text = await r.text();
    raw.push(Buffer.from(text + "\n", "utf8"));
    return { status: r.status, text };
  };
  const bytes: BytesGetter = async (url, o = {}) => {
    const headers: Record<string, string> = { "user-agent": ua };
    if (o.range) headers.range = `bytes=${o.range[0]}-${o.range[1]}`;
    const r = await f(url, { headers, signal: AbortSignal.timeout(o.timeoutMs ?? opts.timeoutMs ?? 60_000) });
    const b = new Uint8Array(await r.arrayBuffer());
    raw.push(Buffer.from(b));
    return { status: r.status, bytes: b };
  };
  // A source that answers only a POST ($DEFENSE, USAspending): read through the same fetch, its answer kept for the hash.
  const post: Poster = async (url, body, o = {}) => {
    const r = await f(url, { method: "POST", headers: { "content-type": "application/json", "user-agent": ua, ...o.headers }, body, signal: AbortSignal.timeout(o.timeoutMs ?? opts.timeoutMs ?? 30_000) });
    const text = await r.text();
    raw.push(Buffer.from(text + "\n", "utf8"));
    return { status: r.status, text };
  };
  // A chain reader's JSON RPC ($NAIRA, $REAIS): through the same fetch, every answer kept for the hash (Codex on
  // tickerz-open #83: without it the FX recount read the network directly and its snapshot was empty).
  const rpc: RpcPost = async (url, body, o = {}) => {
    const r = await f(url, { method: "POST", headers: { "content-type": "application/json", "user-agent": ua }, body: JSON.stringify(body), signal: AbortSignal.timeout(o.timeoutMs ?? opts.timeoutMs ?? 10_000) });
    const text = await r.text();
    raw.push(Buffer.from(text + "\n", "utf8"));
    let json: unknown = null;
    try { json = JSON.parse(text); } catch { /* a non-JSON answer stays null; the reader fails closed on it */ }
    return { status: r.status, json };
  };
  // Every period but this one reads as on file: a per-period reader asks for this one only.
  class AllBut extends Set<string> {
    override has(p: string) { return p !== period; }
  }
  try {
    // day: a reader that can read one named day (the FX fixes) reads this one, however old; the rest ignore it.
    const obs = await readSource(def, { now: opts.now, get, bytes, post, rpc, have: new AllBut(), day: period });
    const hit = obs.find((o) => o.period === period);
    const value = hit?.value ?? null;
    return { value, bytes: Buffer.concat(raw), rows: obs.length, error: value == null ? "period_not_in_source" : undefined, ...(value != null && hit?.parts ? { parts: hit.parts } : {}) };
  } catch (e) {
    return { value: null, bytes: Buffer.concat(raw), rows: 0, error: String(e instanceof Error ? e.message : e).slice(0, 80) };
  }
}
