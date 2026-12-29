/**
 * npm run settle -- question.json [reports.json]
 *
 * Says what a yes or no question on a Tickerz number pays, and why. The signatures are checked here against the two
 * published keys. With no second file it asks tickerz.com for the signed reports of that period. With one it does not use
 * the network, and it knows only the reports in that file. `--save reports.json` keeps the reports it fetched, so the answer can be worked out again
 * without Tickerz. `--at 2026-12-06T15:10:12Z` answers as of an earlier moment.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { canonical, type Envelope } from "./carry";
import { questionId, seconds, seenWhenSigned, settle, type Question } from "./settle";

const LIVE = { publisher: "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE", recount: "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3" };
type Pair = { report: Envelope; provisional: Envelope | null };

/** The signed reports that can decide a period: the newest, each one it corrects, and beside a final one the provisional report the recount signed. */
async function fetched(q: Question): Promise<Pair[]> {
  const get = async (query: string): Promise<Pair | null> => {
    const url = `https://tickerz.com/api/indices/${encodeURIComponent(q.ticker.toLowerCase())}/evm${query}`;
    const res = await fetch(url, { headers: { "User-Agent": "tickerz-open-settle" } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`${url} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return (await res.json()) as Pair;
  };
  if (!q.period_start.endsWith("T00:00:00Z")) throw new Error("tickerz.com gives reports by day: send the reports in a second file");
  const out: Pair[] = [];
  for (let at = await get(`?period=${q.period_start.slice(0, 10)}`); at; ) {
    out.unshift(at);
    const before = at.report.report.corrects as string | null;
    if (!before) break;
    if (out.length > 50) throw new Error("too many corrections");
    at = await get(`?hash=${before}`);
    if (!at) throw new Error(`the report this corrects is not on tickerz.com: ${before}`);
  }
  return out;
}

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return null;
  const [, value] = args.splice(i, 2);
  if (!value || value.startsWith("--")) throw new Error(`${name} needs a value`);
  return value;
};
const save = option("--save"), when = option("--at"), [question, reports] = args;
if (!question) {
  console.error("npm run settle -- question.json [reports.json] [--save reports.json] [--at 2026-12-06T15:10:12Z]");
  process.exit(2);
}
const q = JSON.parse(readFileSync(question, "utf8")) as Question, today = Math.floor(Date.now() / 1000), now = when ? seconds(when) : today;
if (now > today) throw new Error(`${when} has not come: reports can still arrive before it`);
const pairs = reports ? (JSON.parse(readFileSync(reports, "utf8")) as Pair[]) : await fetched(q);
if (save) writeFileSync(save, `${JSON.stringify(pairs, null, 1)}\n`);
if (!Array.isArray(pairs)) throw new Error("the reports file is a list of { report, provisional }");
const utc = (t: number | null) => t && new Date(t * 1000).toISOString().replace(".000Z", "Z");
const { answer, why, report, fixed_at, refused } = settle(q, seenWhenSigned(pairs), now, LIVE);
// The number from the report that was used. A copy that was changed carries the same hash and does not match it.
const number = pairs.map((p) => p?.report?.report).find((r) => r && createHash("sha256").update(canonical(r)).digest("hex") === report);
console.log(JSON.stringify({
  question_id: questionId(q), at: utc(now), answer, why,
  number: number ? { value: number.value, decimals: number.decimals, unit: number.unit, period: number.period, report } : null,
  fixed_at: utc(fixed_at), refused,
}, null, 2));
