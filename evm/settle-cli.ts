/**
 * npm run settle -- question.json [reports.json]
 *
 * Says what a yes or no question on a Tickerz number pays, and why. The signatures are checked here against the two
 * published keys. With no second file it asks tickerz.com for the signed reports of that period; with one it uses the
 * network for nothing. `--save reports.json` keeps the reports it fetched, so the answer can be worked out again
 * without Tickerz. `--at 2026-12-06T15:10:12Z` answers as of another moment.
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { Envelope } from "./carry";
import { questionId, seenWhenSigned, settle, type Question, type Seen } from "./settle";

const LIVE = { publisher: "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE", recount: "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3" };
type Pair = { report: Envelope; provisional: Envelope | null };

/** Every signed report of a period: the newest, and each one it corrects or makes final. */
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
const option = (name: string) => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1] ?? null; };
const save = option("--save"), when = option("--at"), [question, reports] = args;
if (!question) {
  console.error("npm run settle -- question.json [reports.json] [--save reports.json] [--at 2026-12-06T15:10:12Z]");
  process.exit(2);
}
const q = JSON.parse(readFileSync(question, "utf8")) as Question, now = when ? Date.parse(when) / 1000 : Math.floor(Date.now() / 1000);
if (!Number.isInteger(now)) throw new Error(`write a time as 2026-12-06T15:10:12Z, not ${when}`);
const pairs = reports ? (JSON.parse(readFileSync(reports, "utf8")) as Pair[]) : await fetched(q);
if (save) writeFileSync(save, `${JSON.stringify(pairs, null, 1)}\n`);
const seen: Seen[] = pairs.map((p) => seenWhenSigned(p.report, p.provisional)), utc = (t: number | null) => t && new Date(t * 1000).toISOString().replace(".000Z", "Z");
const { answer, why, report, fixed_at, refused } = settle(q, seen, now, LIVE), number = pairs.find((p) => p.report.hash === report)?.report.report;
console.log(JSON.stringify({
  question_id: questionId(q), at: utc(now), answer, why,
  number: number ? { value: number.value, decimals: number.decimals, unit: number.unit, period: number.period, report } : null,
  fixed_at: utc(fixed_at), refused,
}, null, 2));
