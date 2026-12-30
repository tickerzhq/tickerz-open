/** The signed reports of one period, asked of tickerz.com, the moment up to which they are known, and when the recount signed. */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Envelope } from "./carry";
import { PUBLISHER, RECOUNT } from "./deploy";
import { dated, seenBy, type OnFile } from "./recounts";
import { seconds, type Seen } from "./settle";

export type Entry = { report: Envelope; read_at?: string };
/** The longest Tickerz's run takes, in seconds: a report is on tickerz.com at most this long after the time it carries. */
export const RUN = 300;
/** How long an answer can stand in a cache of tickerz.com or GitHub, in seconds, and still be given. */
export const CACHED = 360;
/** How long after it signs the recount's signature is surely public, in seconds: its job may take 25 minutes. */
export const FILED = 3_600;
export const utc = (t: number): string => new Date(t * 1000).toISOString().replace(".000Z", "Z");

/** The signed reports that can decide a period, the newest and each one it corrects, and when they were asked for. None yet is an empty list. */
export async function reports(ticker: string, day: string): Promise<{ entries: Entry[]; asked: number }> {
  if (!/^[A-Z0-9.]{2,20}$/.test(ticker) || !/^\d{4}-\d\d-\d\d$/.test(day)) throw new Error("name a ticker and its period, a month by its first day and a week by its last: reports JOBS 2026-11-01");
  const started = Math.floor(Date.now() / 1000);
  let oldest = started;
  const get = async (query: string): Promise<Entry | null> => {
    const asked = Math.floor(Date.now() / 1000), url = `https://tickerz.com/api/indices/${ticker.toLowerCase()}/evm?${query}`;
    const res = await fetch(url, { headers: { "User-Agent": "tickerz-open-settle" } });
    // An answer from a cache was read before it was asked for: Age says by how long.
    const read = asked - Math.max(0, Math.ceil(Number(res.headers.get("age")) || 0));
    oldest = Math.min(oldest, read);
    if (!res.ok) {
      const said = await res.text();
      // Only this answer means no report is out. Any other 404 is an index Tickerz does not have.
      if (res.status === 404 && /"error":\s*"no_report"/.test(said)) return null;
      throw new Error(`${url} answered ${res.status}: ${said.slice(0, 300)}`);
    }
    return { report: ((await res.json()) as Entry).report, read_at: utc(read) };
  };
  const entries: Entry[] = [];
  for (let at = await get(`period=${day}`); at; ) {
    entries.unshift(at);
    const before = at.report.report.corrects;
    if (before === null) break;
    if (typeof before !== "string" || !/^[0-9a-f]{64}$/.test(before) || entries.length > 50) throw new Error("tickerz.com sent a correction that names no report");
    at = await get(`hash=${before}`);
    if (!at) throw new Error(`the report this corrects is not on tickerz.com: ${before}`);
  }
  return { entries, asked: oldest };
}

/** The last moment these reports can speak for. One signed after it may be missing from them. */
export const knownUntil = (entries: readonly Entry[], today: number): number =>
  Math.min(today, ...entries.flatMap((e) => (e.read_at === undefined ? [] : [seconds(e.read_at) - RUN])));

/**
 * The reports as a chain could first have had them: each final number once without its recount, and again when Tickerz's
 * recount signed it. The signature and its time come from the recount's public file (../finals), here or, for an older
 * copy of this repo, on GitHub. tickerz.com can take a day to show a signature, so every final number's file is looked for.
 * A signature it does show with no file is an error: guessing its time could pay a question it came too late for.
 */
export async function seenOnChain(entries: readonly Pick<Entry, "report">[]): Promise<Seen[]> {
  const files = new Map<string, OnFile>();
  for (const { report } of entries) {
    if (report.report.status !== "final" || !/^[0-9a-f]{64}$/.test(report.hash)) continue;
    const here = fileURLToPath(new URL(`../finals/${report.hash}.json`, import.meta.url)), there = `https://raw.githubusercontent.com/tickerzhq/tickerz-open/main/finals/${report.hash}.json`;
    if (existsSync(here)) files.set(report.hash, dated(readFileSync(here, "utf8"), RECOUNT, report.hash, here));
    else {
      const res = await fetch(there);
      if (res.status === 404 && !report.final_cosignature) continue; // The recount has not signed it.
      if (!res.ok) throw new Error(`when the recount signed is not known: ${there} answered ${res.status}`);
      files.set(report.hash, dated(await res.text(), RECOUNT, report.hash, there));
    }
  }
  return seenBy(entries, PUBLISHER, RECOUNT, "", (hash) => files.get(hash) ?? null);
}
