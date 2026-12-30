/**
 * A question and its reports, moved in time so that a chain's next blocks can live through them: the number arrives, is
 * refused a second too soon, and settles the question. Nothing about the question or the reports changes but when they
 * come, and every gap between them and the deadline stays the same.
 */
import { type Envelope } from "./carry";
import { onchain, seconds, settle, type Keys, type Question, type Seen, type Settled } from "./settle";
import { utc } from "./reports";

/** What to settle: the question as it was pinned, the reports with the time each came, and the two keys they are signed with. */
export type Ask = { question: Question; seen: readonly Seen[]; keys: Keys };
/** One thing that happens at one second. `refusable`: settle.ts does not take every copy of this report, so the contract may turn it away. */
export type Event = { at: number } & ({ do: "carry"; report: Envelope; refusable: boolean } | { do: "too early" | "resolve" });
/** `too early` is left out when a report comes on that very second: a chain gives a second one block here. */
export type Replay = { question: Question; settled: Settled; events: Event[]; /** Seconds everything was moved by. */ moved: number };

/** How long a chain has, in seconds, for everything that comes before the first report: deploying, opening the market, staking. */
export const SETUP = 3_600;

/** The question lived through from a block at `now`, up to the moment its answer can no longer change. */
export function replay({ question, seen, keys }: Ask, now: number): Replay {
  const deadline = seconds(question.deadline), first = Math.min(deadline, ...seen.map((s) => s.at));
  // Only ever forward: a chain has no earlier block to give, and a report may not come before the time it carries.
  const moved = Math.max(0, now + SETUP - first), later = apart(seen.map((s) => ({ ...s, at: s.at + moved })).sort((a, b) => a.at - b.at));
  const q = { ...question, deadline: utc(deadline + moved) };
  // Long after everything came, nothing is open.
  const end = (question: Question, seen: readonly Seen[]) => settle(question, seen, Math.max(seconds(question.deadline), ...seen.map((s) => s.at)) + 10 * 86_400, keys);
  const settled = end(q, later), stood = end(question, seen);
  // Moving can make a report right that was wrong where it stood, one dated after it came. That would play another question.
  if (settled.answer !== stood.answer || settled.why !== stood.why || settled.report !== stood.report) throw new Error(`moved in time, the question would pay ${settled.answer} (${settled.why}), and where it stands it pays ${stood.answer} (${stood.why})`);
  if (settled.answer === "open" || settled.fixed_at === null) throw new Error(`still open long after its deadline: ${settled.why}`);
  const refused = new Set(settled.refused.map((r) => r.report)), fixed = settled.fixed_at;
  const carries = later.map((s): Event => ({ at: s.at, do: "carry", report: s.report, refusable: refused.has(s.report.hash) }));
  const free = !carries.some((c) => c.at === fixed - 1);
  const events = apart<Event>([...carries.filter((c) => c.at < fixed), ...(free ? [{ at: fixed - 1, do: "too early" } as const] : []), ...carries.filter((c) => c.at === fixed), { at: fixed, do: "resolve" }, ...carries.filter((c) => c.at > fixed)]);
  return { question: q, settled, events, moved };
}

/** The same order with no two in one second: a chain gives every block a later time than the one before it. */
function apart<T extends { at: number }>(all: T[]): T[] {
  let last = 0;
  return all.map((e) => ({ ...e, at: (last = Math.max(last + 1, e.at)) }));
}

/** The contract's own form of the question, for a call. */
export const terms = (r: Replay) => onchain(r.question);
