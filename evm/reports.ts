/** The signed reports of one period, asked of tickerz.com, the moment up to which they are known, and when the recount signed. */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { textOf, type Envelope } from "./carry";
import { PUBLISHER, RECOUNT } from "./keys";
import { dated, seenBy, type OnFile } from "./recounts";
import { seconds, type Seen } from "./settle";

/** `recounted_at`: when Tickerz's recount signed this final report, from its public file. */
export type Entry = { report: Envelope; read_at?: string; recounted_at?: string };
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

/** Read from the signed text, as settle reads it. An entry that is no report is not one: settle refuses it and says why. */
function isFinal({ report }: Pick<Entry, "report">): boolean {
  try {
    return /^[0-9a-f]{64}$/.test(report.hash) && (JSON.parse(textOf(report)) as { status?: unknown }).status === "final";
  } catch { return false; }
}
/** The recount's file on a final report in this copy of the repo (../finals), or null. */
function here(hash: string): OnFile | null {
  const file = fileURLToPath(new URL(`../finals/${hash}.json`, import.meta.url));
  return existsSync(file) ? dated(readFileSync(file, "utf8"), RECOUNT, hash, file) : null;
}

/**
 * Tickerz's recount on each final report, with the time it signed: from its public file here or, for an older copy of this
 * repo, on GitHub. tickerz.com can take a day to show a signature, so every final number's file is looked for. A signature
 * it does show with no file is an error: guessing its time could pay a question it came too late for.
 */
async function recounted(entries: readonly Pick<Entry, "report">[]): Promise<Map<string, OnFile>> {
  const files = new Map<string, OnFile>();
  for (const { report } of entries.filter(isFinal)) {
    const local = here(report.hash), there = `https://raw.githubusercontent.com/tickerzhq/tickerz-open/main/finals/${report.hash}.json`;
    if (local) { files.set(report.hash, local); continue; }
    const res = await fetch(there);
    if (res.status === 404 && !report.final_cosignature) continue; // The recount has not signed it.
    if (!res.ok) throw new Error(`when the recount signed is not known: ${there} answered ${res.status}`);
    files.set(report.hash, dated(await res.text(), RECOUNT, report.hash, there));
  }
  return files;
}

/** The reports as a chain could first have had them: each final number once without its recount, and again when it was signed. */
export async function seenOnChain(entries: readonly Pick<Entry, "report">[]): Promise<Seen[]> {
  const files = await recounted(entries);
  return seenBy(entries, PUBLISHER, RECOUNT, "", (hash) => files.get(hash) ?? null);
}

/** The reports with the recount's signature and the time of it, to keep in a file and answer from with no network. */
export async function withRecounts(entries: readonly Entry[]): Promise<Entry[]> {
  const files = await recounted(entries);
  return entries.map((e) => {
    const file = files.get(e.report.hash);
    return file ? { ...e, report: { ...e.report, final_cosignature: file.signature }, recounted_at: new Date(file.at * 1000).toISOString() } : e;
  });
}

/**
 * What a file of reports says of Tickerz's recount, for seenBy. No network: a signature with no time is an error, as above.
 * The same report can be there more than once, with the signature and without, so every copy is read. Two times are an error too,
 * and so is one that is not the time in ../finals: nobody signs `recounted_at`, so a changed one is seen only there.
 */
export function recountIn(entries: readonly Entry[]): (hash: string) => OnFile | null {
  const signed = entries.filter((e) => isFinal(e) && e.report.final_cosignature?.by === RECOUNT);
  return (hash) => {
    const copies = signed.filter((e) => e.report.hash === hash);
    if (!copies.length) return null;
    const files = copies.flatMap(({ report, recounted_at }) =>
      recounted_at === undefined ? [] : [dated(JSON.stringify({ signature: report.final_cosignature!.signature, at: recounted_at }), RECOUNT, hash, "recounted_at in the reports file")]);
    const local = here(hash), file = local ?? files[0];
    if (!file) throw new Error(`the reports file does not say when the recount signed ${hash}: ask for them again`);
    if (files.some((f) => f.at !== file.at)) throw new Error(`the reports file gives two times for the recount of ${hash}: ask for them again`);
    return file;
  };
}
