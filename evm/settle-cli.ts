/**
 * npm run settle -- question.json reports.json
 *
 * Says what a yes or no question on a Tickerz number pays, and why. The signatures are checked here against the two
 * published keys. It uses no network, and it knows only the reports in that file. `--at 2026-12-06T15:10:12Z` answers
 * as of an earlier moment.
 *
 * npm run -s settle -- reports JOBS 2026-11-01 > reports.json
 *
 * Asks tickerz.com for the signed reports of one period, named by its first day, and prints them.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { canonical, type Envelope } from "./carry";
import { questionId, seconds, seenWhenSigned, settle, type Question } from "./settle";

const LIVE = { publisher: "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE", recount: "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3" };
type Pair = { report: Envelope; provisional: Envelope | null };

/** The signed reports that can decide a period: the newest, each one it corrects, and beside a final one the provisional report the recount signed. */
async function reports(ticker: string, day: string): Promise<Pair[]> {
  if (!/^[A-Z0-9.]{2,20}$/.test(ticker) || !/^\d{4}-\d\d-\d\d$/.test(day)) throw new Error("name a ticker and the first day of its period: reports JOBS 2026-11-01");
  const get = async (query: string): Promise<Pair | null> => {
    const url = `https://tickerz.com/api/indices/${ticker.toLowerCase()}/evm?${query}`;
    const res = await fetch(url, { headers: { "User-Agent": "tickerz-open-settle" } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`${url} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const { report, provisional } = (await res.json()) as Pair;
    return { report, provisional };
  };
  const out: Pair[] = [];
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

function answer(question: string, file: string, when: string | null) {
  const q = JSON.parse(readFileSync(question, "utf8")) as Question, pairs = JSON.parse(readFileSync(file, "utf8")) as Pair[];
  if (!Array.isArray(pairs)) throw new Error("the reports file is a list of { report, provisional }");
  const today = Math.floor(Date.now() / 1000), now = when ? seconds(when) : today;
  if (now > today) throw new Error(`${when} has not come: reports can still arrive before it`);
  const utc = (t: number | null) => t && new Date(t * 1000).toISOString().replace(".000Z", "Z");
  const { answer, why, report, fixed_at, refused } = settle(q, seenWhenSigned(pairs), now, LIVE);
  // The number from the report that was used. A copy that was changed carries the same hash and does not match it.
  const number = pairs.map((p) => p?.report?.report).find((r) => r && createHash("sha256").update(canonical(r)).digest("hex") === report);
  return {
    question_id: questionId(q), at: utc(now), answer, why,
    number: number ? { value: number.value, decimals: number.decimals, unit: number.unit, period: number.period, report } : null,
    fixed_at: utc(fixed_at), refused,
  };
}

const args = process.argv.slice(2), i = args.indexOf("--at"), when = i < 0 ? null : args.splice(i, 2)[1];
if (when === undefined) throw new Error("--at needs a time");
if (args.length === 3 && args[0] === "reports") console.log(JSON.stringify(await reports(args[1]!, args[2]!), null, 1));
else if (args.length === 2) console.log(JSON.stringify(answer(args[0]!, args[1]!, when), null, 2));
else {
  console.error("npm run settle -- question.json reports.json [--at 2026-12-06T15:10:12Z]\nnpm run -s settle -- reports JOBS 2026-11-01 > reports.json");
  process.exit(2);
}
