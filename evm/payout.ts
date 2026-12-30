/**
 * npm run payout -- question.json
 *
 * From a question to its payout in one command. It asks tickerz.com for the signed reports of the question's period, works
 * out the answer (settle.ts), then plays the whole market on a real chain in simulation: deploy, stake, carry the
 * reports, resolve, redeem. It throws if the contract pays anything else than that answer. Nothing is sent, and it needs
 * no key. While the number is not out it says so and stops.
 *
 * It answers as a chain would: a recount counts from the moment it was signed, and not from the date on the report, as
 * npm run settle counts it. It knows only the signed reports, not a hold on a number.
 *
 *   --on base | ethereum | polygon | polymarket   where to play it. Base if left out.
 *   --lines 3.8,3.9,4.0,4.1                       on Polymarket: ranges, in place of the question's own `above`
 *   --ladder                                      with --lines: a bet above and below each line too
 *   --rehearse=950                                a number of your own, signed with test keys, for a period not over yet
 *   --rpc URL                                     a node that has eth_simulateV1
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { PUBLISHER, RECOUNT } from "./deploy";
import { market } from "./market";
import { polymarket } from "./polymarket";
import { ran } from "./ran";
import { type Ask } from "./replay";
import { CACHED, FILED, knownUntil, reports, RUN, seenOnChain, utc } from "./reports";
import { onchain, questionId, scaled, seconds, seenWhenSigned, settle, type Question } from "./settle";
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

/** How long after a period ends a rehearsal has its number signed, and made final by the recount. */
const SIGNED = 2 * DAY, FINAL = 3 * DAY;
/** The question with a made-up number, signed by test keys anyone can read. No live contract takes them. */
export function rehearsal(question: Question, value: string): Ask {
  const { period, cadence } = periodName(question), end = seconds(question.period_end), stamp = (t: number) => new Date(t * 1000).toISOString();
  const first = seal(report({ ticker: question.ticker, rule: { hash: question.rule, version: 1 }, cadence, period, period_start: seconds(question.period_start), decimals: question.decimals, value: String(scaled(value, question.decimals)), published_at: stamp(end + SIGNED) }));
  const keys = { publisher: address(1), recount: address(2) };
  return { question, keys, seen: seenWhenSigned([{ report: first }, { report: finalOf(first, { published_at: stamp(end + FINAL) }) }], keys) };
}

type Said = { status: string; rule: { hash: string }; settleable: boolean };
/** What an open question waits for, when no recounted number is in. A correction is filed under the number it corrects. */
function waitsFor(entries: Ask["seen"], rule: string): string {
  const all = entries.map((e) => e.report.report as unknown as Said), under = all.filter((r) => r.status !== "corrected" && r.rule.hash === rule), final = under.find((r) => r.status === "final"), it = final ?? under[0];
  if (!all.length) return "Tickerz has signed no number for it yet";
  if (!it) return `its number is signed under another rule, ${all[0]!.rule.hash}, and this question will not take it`;
  const now = !final ? "its number is not final yet" : `Tickerz has signed the final number${all.some((r) => r.status === "corrected") ? " and a correction of it" : ""}, and its recount has not signed it yet`;
  if (it.settleable) return now;
  return `${now}. The report says ${final ? "the number cannot settle a market, so the question will be void" : "this reading cannot settle a market. A later one may"}`;
}

/** Where a question stands at `now`, and whether there is a market to play: a number that settles it, or nothing left but void. */
export function stands({ question, seen, keys }: Ask, now: number) {
  const settled = settle(question, seen, now, keys), newest = Math.max(...seen.map((s) => s.at)), about = `${question.ticker} ${periodName(question).period}`;
  const said = { question_id: questionId(question), at: utc(now), answer: settled.answer, why: settled.why, fixed_at: settled.fixed_at && utc(settled.fixed_at), ready: false };
  // Another report of the same run can still be on its way, so what was signed this minute decides nothing yet.
  if (newest > now) return { ...said, waiting: `${about}: something was signed at ${utc(newest)}. Ask again after ${utc(newest + RUN + CACHED)}` };
  // A final number nobody recounted in time is void only once a signature made just before the deadline would be public.
  const public_at = seconds(question.deadline) + FILED;
  if (settled.why === "no_recounted_number" && now < public_at && seen.some((s) => s.report.report.status === "final" && s.at < seconds(question.deadline))) {
    return { ...said, answer: "open", why: "waiting_for_the_number", fixed_at: null, waiting: `${about}: the deadline has passed, and a recount signed just before it may not be public yet. Ask again after ${utc(public_at + RUN + CACHED)}` };
  }
  if (settled.answer !== "open") return { ...said, ready: true };
  if (settled.report === null) return { ...said, waiting: `${about}: ${waitsFor(seen, question.rule)}`, try: "add --rehearse=NUMBER to play it now with a number of your own" };
  // The first recounted number is in. Either it stands once its day is over, or the question can only be void.
  return { ...said, ready: true, played_as: settled.why === "waiting_for_corrections" ? "if no correction comes" : `void at its deadline, ${question.deadline}` };
}

export type Options = { on?: string; lines?: string; ladder?: boolean; rehearse?: string; rpc?: string };
export async function payout(question: Question, { on = "base", lines, ladder = false, rehearse, rpc }: Options) {
  onchain(question); // Throws on a question no contract could be asked, before anything is fetched.
  const { period } = periodName(question), end = seconds(question.period_end);
  if (seconds(question.deadline) <= end) throw new Error("the deadline has to be after the period ends: a number is signed only then, so this question could only be void");
  if (!Object.hasOwn(NODES, on)) throw new Error(`--on takes ${Object.keys(NODES).join(", ")}`);
  if ((lines !== undefined || ladder) && on !== "polymarket") throw new Error("--lines and --ladder are for --on polymarket");
  if (ladder && lines === undefined) throw new Error("--ladder needs --lines");
  const play = (ask: Ask) => {
    const node = rpc ?? NODES[on as Place];
    if (on !== "polymarket") return market(node, ask, on);
    return polymarket(ask, lines === undefined ? [question.above] : lines.split(","), lines === undefined ? "yesno" : ladder ? "ladder" : "ranges", node);
  };
  if (rehearse !== undefined) return { rehearsal: `${rehearse} is made up and signed with test keys. It says nothing about ${question.ticker}.`, as_if: `the final number and its recount came on ${utc(end + FINAL)}`, played: await play(rehearsal(question, rehearse)) };

  const { entries, asked } = await reports(question.ticker, period), ask = { question, seen: await seenOnChain(entries), keys: { publisher: PUBLISHER, recount: RECOUNT } };
  const { ready, ...said } = stands(ask, Math.min(asked - RUN, knownUntil(entries, Math.floor(Date.now() / 1000))));
  return ready ? { ...said, played: await play(ask) } : said;
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { on: { type: "string" }, lines: { type: "string" }, ladder: { type: "boolean" }, rehearse: { type: "string" }, rpc: { type: "string" } } });
  if (positionals.length !== 1) throw new Error("npm run payout -- question.json [--on base|ethereum|polygon|polymarket] [--lines 3.8,3.9,4.0,4.1 [--ladder]] [--rehearse=NUMBER] [--rpc URL]");
  console.log(JSON.stringify(await payout(JSON.parse(readFileSync(positionals[0]!, "utf8")) as Question, values), null, 1));
}
if (ran(import.meta.url)) await main().catch((e: Error) => { console.error(e.message); process.exitCode = 1; });
