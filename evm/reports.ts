/** The signed reports of one period, asked of tickerz.com, and the moment up to which they are known. */
import { type Envelope } from "./carry";
import { seconds } from "./settle";

export type Entry = { report: Envelope; read_at?: string };
/** The longest Tickerz's run takes, in seconds: a report is on tickerz.com at most this long after the time it carries. */
export const RUN = 300;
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
