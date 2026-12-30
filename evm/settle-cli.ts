/**
 * npm run settle -- question.json reports.json
 *
 * Says what a yes or no question on a Tickerz number pays, and why. The signatures are checked here against the two
 * published keys. It uses no network, and it knows only the reports in that file. `--at 2026-12-06T15:10:12Z` answers
 * as of an earlier moment. `--recount KEY` asks for that recount's signature in place of Tickerz's own, from the files npm
 * run own-recount wrote (`--recounts DIR`, recounts if left out). Name two, and both have to give the same answer.
 *
 * npm run -s settle -- reports JOBS 2026-11-01 > reports.json
 *
 * Asks tickerz.com for the signed reports of one period and prints them, each with the time it was asked for (`read_at`). A
 * month is named by its first day, a week by its last. The answer is as of five minutes before that time, not today: the
 * file cannot hold a correction signed after it was made, and a report carries the time its run began.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { type Envelope } from "./carry";
import { recountKey, settleAll, TICKERZ } from "./recounts";
import { questionId, reportWith, seconds, seenWhenSigned, settle, type Question } from "./settle";

const LIVE = { publisher: "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE", recount: TICKERZ };
type Entry = { report: Envelope; read_at?: string };
/** The longest Tickerz's run takes, in seconds: a report is on tickerz.com at most this long after the time it carries. */
const RUN = 300;
const utc = (t: number): string => new Date(t * 1000).toISOString().replace(".000Z", "Z");
const utcOr = (t: number | null) => t && utc(t);

/** The signed reports that can decide a period: the newest, and each one it corrects. */
async function reports(ticker: string, day: string): Promise<Entry[]> {
  if (!/^[A-Z0-9.]{2,20}$/.test(ticker) || !/^\d{4}-\d\d-\d\d$/.test(day)) throw new Error("name a ticker and its period, a month by its first day and a week by its last: reports JOBS 2026-11-01");
  const get = async (query: string): Promise<Entry | null> => {
    const asked = Math.floor(Date.now() / 1000), url = `https://tickerz.com/api/indices/${ticker.toLowerCase()}/evm?${query}`;
    const res = await fetch(url, { headers: { "User-Agent": "tickerz-open-settle" } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`${url} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const { report } = (await res.json()) as Entry;
    // An answer from a cache was read before it was asked for: Age says by how long.
    return { report, read_at: utc(asked - Math.max(0, Math.ceil(Number(res.headers.get("age")) || 0))) };
  };
  const out: Entry[] = [];
  for (let at = await get(`period=${day}`); at; ) {
    out.unshift(at);
    const before = at.report.report.corrects;
    if (before === null) return out;
    if (typeof before !== "string" || !/^[0-9a-f]{64}$/.test(before) || out.length > 50) throw new Error("tickerz.com sent a correction that names no report");
    at = await get(`hash=${before}`);
    if (!at) throw new Error(`the report this corrects is not on tickerz.com: ${before}`);
  }
  throw new Error(`no signed report yet for ${ticker} ${day}`);
}

function answer(question: string, file: string, when: string | undefined, keys: readonly string[], dir: string) {
  const q = JSON.parse(readFileSync(question, "utf8")) as Question, entries = JSON.parse(readFileSync(file, "utf8")) as Entry[];
  if (!Array.isArray(entries)) throw new Error("the reports file is a list of { report }");
  const today = Math.floor(Date.now() / 1000), known = Math.min(today, ...entries.flatMap((e) => (e.read_at === undefined ? [] : [seconds(e.read_at) - RUN])));
  const now = when === undefined ? known : seconds(when);
  if (now > today) throw new Error(`${when} has not come: reports can still arrive before it`);
  if (now > known) throw new Error(`these reports are known only up to ${utc(known)}: ask for them again`);
  // A wrong folder would read as a key that never signed, and that voids a question.
  for (const key of keys) if (key !== TICKERZ && !existsSync(path.join(dir, key))) throw new Error(`${dir} has no folder for ${key}. Name the folder npm run own-recount wrote with --recounts`);
  const all = keys.length ? settleAll(q, entries, now, LIVE.publisher, keys, dir) : null;
  const { answer, why, report, fixed_at, ...rest } = all ?? settle(q, seenWhenSigned(entries, LIVE), now, LIVE);
  const number = report && reportWith(entries, report);
  return {
    question_id: questionId(q), at: utc(now), answer, why,
    number: number ? { value: number.value, decimals: number.decimals, unit: number.unit, period: number.period, report } : null,
    fixed_at: utcOr(fixed_at),
    ...(all ? { recounts: all.each.map(({ recount, answer, why, report, fixed_at, refused }) => ({ recount, answer, why, report, fixed_at: utcOr(fixed_at), refused })) } : rest),
  };
}

const USAGE = "npm run settle -- question.json reports.json [--at 2026-12-06T15:10:12Z] [--recount KEY] [--recounts DIR]\nnpm run -s settle -- reports JOBS 2026-11-01 > reports.json";
function usage(): never {
  console.error(USAGE);
  process.exit(2);
}
function readArgs() {
  try {
    return parseArgs({ allowPositionals: true, options: { at: { type: "string" }, recount: { type: "string", multiple: true, default: [] }, recounts: { type: "string", default: "recounts" } } });
  } catch { return usage(); } // Never the error: it repeats what was typed, and that can be a secret.
}
const { values, positionals: args } = readArgs(), keys = values.recount.map(recountKey);
if (args.length === 3 && args[0] === "reports" && !keys.length) console.log(JSON.stringify(await reports(args[1]!, args[2]!), null, 1));
else if (args.length === 2) console.log(JSON.stringify(answer(args[0]!, args[1]!, values.at, keys, values.recounts), null, 2));
else usage();
