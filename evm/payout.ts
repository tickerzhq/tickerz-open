/**
 * npm run payout -- question.json
 *
 * From a question to its payout in one command. It asks tickerz.com for the signed reports of the question's period, works
 * out the answer (settle.ts), then plays the whole market on a real chain in simulation: deploy, stake, carry the
 * reports, resolve, redeem. It throws if the contract pays anything else than that answer. Nothing is sent, and it needs
 * no key. While the number is not out it says so and stops. It knows only the signed reports, not a hold on a number.
 *
 *   --on base | ethereum | polygon | polymarket   where to play it. Base if left out.
 *   --lines 3.8,3.9,4.0,4.1                       on Polymarket: ranges, in place of the question's own `above`
 *   --ladder                                      with --lines: a bet above and below each line too
 *   --rehearse=950                                a number of your own, signed with test keys, for a period not over yet
 *   --rpc URL                                     a node that has eth_simulateV1
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { PUBLISHER, RECOUNT } from "./deploy";
import { market } from "./market";
import { polymarket } from "./polymarket";
import { type Ask } from "./replay";
import { knownUntil, reports, RUN, utc } from "./reports";
import { onchain, questionId, scaled, seconds, seenWhenSigned, settle, WAIT, type Question } from "./settle";
import { address, finalOf, report, seal } from "./test/signing";

const DAY = 86_400;
const NODES = { base: "https://mainnet.base.org", ethereum: "https://ethereum-rpc.publicnode.com", polygon: "https://polygon-bor-rpc.publicnode.com", polymarket: "https://polygon-bor-rpc.publicnode.com" };
type Place = keyof typeof NODES;

/** How tickerz.com names a period: a week by its last day, a month or a day by its first. */
export function periodName(q: Pick<Question, "period_start" | "period_end">): { period: string; cadence: "day" | "week" | "month" } {
  const start = seconds(q.period_start), end = seconds(q.period_end), day = (t: number) => utc(t).slice(0, 10), first = new Date(start * 1000), next = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1) / 1000;
  if (start % DAY === 0) {
    if (end - start === 7 * DAY) return { period: day(end - DAY), cadence: "week" };
    if (end - start === DAY) return { period: day(start), cadence: "day" };
    if (first.getUTCDate() === 1 && end === next) return { period: day(start), cadence: "month" };
  }
  throw new Error("the period is a day, a week or a month, from 00:00 UTC on its first day to 00:00 UTC on the day after its last");
}

/** The question with a made-up number, signed two days after its period ended by test keys anyone can read. No live contract takes them. */
export function rehearsal(question: Question, value: string): Ask {
  const { period, cadence } = periodName(question), end = seconds(question.period_end), stamp = (t: number) => new Date(t * 1000).toISOString();
  const first = seal(report({ ticker: question.ticker, rule: { hash: question.rule, version: 1 }, cadence, period, period_start: seconds(question.period_start), decimals: question.decimals, value: String(scaled(value, question.decimals)), published_at: stamp(end + 2 * DAY) }));
  const keys = { publisher: address(1), recount: address(2) };
  return { question, keys, seen: seenWhenSigned([{ report: first }, { report: finalOf(first, { published_at: stamp(end + 3 * DAY) }) }], keys) };
}

export type Options = { on?: string; lines?: string; ladder?: boolean; rehearse?: string; rpc?: string };
export async function payout(question: Question, { on = "base", lines, ladder = false, rehearse, rpc }: Options) {
  onchain(question); // Throws on a question no contract could be asked, before anything is fetched.
  const { period } = periodName(question);
  if (!Object.hasOwn(NODES, on)) throw new Error(`--on takes ${Object.keys(NODES).join(", ")}`);
  if ((lines !== undefined || ladder) && on !== "polymarket") throw new Error("--lines and --ladder are for --on polymarket");
  if (ladder && lines === undefined) throw new Error("--ladder needs --lines");
  const play = (ask: Ask) => {
    const node = rpc ?? NODES[on as Place];
    if (on !== "polymarket") return market(node, ask);
    return polymarket(ask, lines === undefined ? [question.above] : lines.split(","), lines === undefined ? "yesno" : ladder ? "ladder" : "ranges", node);
  };
  if (rehearse !== undefined) return { rehearsal: `${rehearse} is made up and signed with test keys. It says nothing about ${question.ticker}.`, played: await play(rehearsal(question, rehearse)) };

  const keys = { publisher: PUBLISHER, recount: RECOUNT }, { entries, asked } = await reports(question.ticker, period), today = Math.floor(Date.now() / 1000);
  const seen = seenWhenSigned(entries, keys), now = Math.min(asked - RUN, knownUntil(entries, today)), settled = settle(question, seen, now, keys);
  const said = { question_id: questionId(question), at: utc(now), answer: settled.answer, why: settled.why, fixed_at: settled.fixed_at && utc(settled.fixed_at) };
  // A number still in its day is played as if no correction comes. Without a number there is nothing to play until the deadline.
  if (settled.answer === "open" && settled.report === null) {
    const newest = entries.at(-1)?.report.report as { status: string; value: string; rule: { hash: string } } | undefined;
    const waiting = !newest ? "Tickerz has signed no number for it yet"
      : newest.rule.hash !== question.rule ? `its number is signed under another rule, ${newest.rule.hash}, so this question will not take it`
      : newest.status === "final" ? "Tickerz has signed the final number, and its recount has not yet" : "its number is not final yet";
    return { ...said, waiting: `${question.ticker} ${period}: ${waiting}`, try: "add --rehearse=NUMBER to play it now with a number of your own" };
  }
  return { ...said, ...(settled.answer === "open" ? { played_as: "if no correction comes" } : {}), played: await play({ question, seen, keys }) };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { on: { type: "string" }, lines: { type: "string" }, ladder: { type: "boolean" }, rehearse: { type: "string" }, rpc: { type: "string" } } });
  if (positionals.length !== 1) throw new Error("npm run payout -- question.json [--on base|ethereum|polygon|polymarket] [--lines 3.8,3.9,4.0,4.1 [--ladder]] [--rehearse=NUMBER] [--rpc URL]");
  console.log(JSON.stringify(await payout(JSON.parse(readFileSync(positionals[0]!, "utf8")) as Question, values), null, 1));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main().catch((e: Error) => { console.error(e.message); process.exitCode = 1; });
