/**
 * What a yes or no question on a Tickerz number pays, worked out from the signed reports alone: no server, no key and
 * no chain. The same question, the same reports in the same order and the same moment always give the same answer.
 *
 * It follows TickerzNumbers and TickerzResolver. test/settle.test.ts puts every case in settle-cases.json, and questions
 * made at random, through this file and through the contracts, and fails on the first difference. ../lean/Settle.lean
 * proves that a paid answer never changes. To write it in another language, run your own against settle-cases.json.
 */
import { createHash } from "node:crypto";
import { encodeAbiParameters, keccak256, type Hex } from "viem";
import { canonical, signs, textOf, tickerBytes, type Envelope } from "./carry";

/** The keys that sign: Tickerz's own, and the public recount's (../SECURITY.md). */
export type Keys = { publisher: string; recount: string };
/** One pair of keys for every report, or the pair for each one. A function that throws refuses that report, and says why. */
export type KeysFor = Keys | ((s: Seen) => Keys);

export type Question = {
  /** The number, and the hash of the rule it is counted under. */
  ticker: string;
  rule: string;
  /** The period it is about, from its start to the moment it ends. A number signed before that end is not used. */
  period_start: string;
  period_end: string;
  /** Yes when the number is above this, no when it is equal or below. Written with at most `decimals` places. */
  above: string;
  decimals: number;
  /** The final number and its recount must be out before this moment. A number that came in time still waits out its day, even past this moment, and then decides. Without one, the question is void from here on. */
  deadline: string;
};

/** A signed report as it came. A final one counts as recounted when it carries the recount's signature on itself, `final_cosignature`. */
export type Seen = { report: Envelope; /** UTC seconds. */ at: number };

export type Why =
  | "above" | "not_above"
  | "waiting_for_the_number" | "waiting_for_corrections"
  | "no_recounted_number" | "came_late" | "corrected_in_time" | "not_settleable" | "other_decimals" | "signed_before_the_period_ended";
export type Settled = {
  answer: "yes" | "no" | "void" | "open";
  why: Why;
  /** The first final report with a recount: the one that decided a yes or a no, or the one the reason is about. */
  report: string | null;
  /** From when the answer can no longer change, in UTC seconds. While a number waits out its day, the moment it decides if no correction comes. Null while no number waits. */
  fixed_at: number | null;
  /** Reports that were not used, and why. */
  refused: { report: string | null; why: string }[];
};

/** How long a recounted number stands before it decides anything, so that anyone can bring a correction. */
export const WAIT = 86_400;
const INT64 = 2n ** 63n;

type Fields = {
  ticker: string; rule: string; value: bigint; decimals: number; periodStart: number; publishedAt: number;
  status: "provisional" | "final" | "corrected"; settleable: boolean; publisher: string; replaces: string | null;
};
type Kept = { hash: string; f: Fields; at: number; recountedAt: number | null };

const refuse = (why: string): never => { throw new Error(why); };
const whole = (v: unknown, max: number): number => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max ? v + 0 : refuse("not_a_report"));
const matches = (v: unknown, shape: RegExp): string => (typeof v === "string" && shape.test(v) ? v : refuse("not_a_report"));
const hash64 = (v: unknown): string => matches(v, /^(?!0+$)[0-9a-f]{64}$/);
/** Text that stands in JSON as it is: no quote, backslash or control character. */
const plain = (v: unknown): boolean => typeof v === "string" && JSON.stringify(v) === `"${v}"`;
/** A report's time in UTC seconds. It is written one way, and names a day that exists. */
function time(v: unknown): number {
  const ms = typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) ? Date.parse(v) : NaN;
  return ms >= 0 && new Date(ms).toISOString() === v ? Math.floor(ms / 1000) : refuse("not_a_report");
}
const NAMES = "agreement cadence corrects decimals finalizes kind period period_start published_at publisher rule schema settleable sources status ticker unit value";

/** The longest report, in bytes. Real ones are under 1,500. */
const MAX = 3072;
const FROM = ',"sources":[', TO = '],"status":"';
/** Every part of the report but what is inside `sources`, which no program reads. */
function outside(text: string): Record<string, any> {
  const from = text.indexOf(FROM) + FROM.length, to = text.lastIndexOf(TO);
  if (!/^[\x20-\x7f]*$/.test(text) || text.length > MAX || to < from) refuse("not_a_report");
  const rest = text.slice(0, from) + text.slice(to);
  let r: unknown;
  try { r = JSON.parse(rest); } catch { refuse("not_a_report"); }
  return canonical(r) === rest ? (r as Record<string, any>) : refuse("not_a_report");
}

/** The fields of a signed report, or a refusal: a text that is not one report in its one form is never read. */
export function fields(e: Envelope): Fields {
  const text = textOf(e);
  if (createHash("sha256").update(text).digest("hex") !== e.hash) refuse("hash_mismatch");
  const r = outside(text);
  if (Object.keys(r).sort().join(" ") !== NAMES || r.kind !== "index" || r.schema !== "tickerz-report/1" || !Array.isArray(r.sources)) refuse("not_a_report");
  if (!r.rule || Object.keys(r.rule).sort().join(" ") !== "hash version") refuse("not_a_report");
  if (![r.agreement, r.period, r.unit, r.publisher].every(plain) || typeof r.settleable !== "boolean") refuse("not_a_report");
  if (!["hour", "day", "week", "month"].includes(r.cadence) || !["provisional", "final", "corrected"].includes(r.status)) refuse("not_a_report");
  const value = BigInt(matches(r.value, /^(0|-?[1-9]\d{0,18})$/));
  if (value >= INT64 || value < -INT64) refuse("not_a_report");
  const corrects = r.corrects === null ? null : hash64(r.corrects), finalizes = r.finalizes === null ? null : hash64(r.finalizes);
  if ((r.status === "corrected") !== (corrects !== null) || (r.status === "final") !== (finalizes !== null)) refuse("not_a_report");
  whole(r.rule.version, 2 ** 32 - 1);
  return {
    ticker: matches(r.ticker, /^[A-Z0-9.]{2,20}$/), rule: hash64(r.rule.hash), value, decimals: whole(r.decimals, 12), periodStart: whole(r.period_start, 2 ** 40 - 1),
    publishedAt: time(r.published_at), status: r.status, settleable: r.settleable, publisher: r.publisher, replaces: corrects ?? finalizes,
  };
}

/** The report with this hash, from its signed text. A changed copy, or an entry that is no report, is passed over. */
export function reportWith(seen: readonly Pick<Seen, "report">[], hash: string): Record<string, any> | null {
  for (const s of seen) {
    try {
      const text = textOf(s.report);
      if (createHash("sha256").update(text).digest("hex") === hash) return JSON.parse(text);
    } catch {
      continue; // settle refuses it and says why
    }
  }
  return null;
}

/** What a report says, and whether the recount signed it too, once the signatures on it are good. */
export function read({ report: e }: Seen, keys: Keys): { f: Fields; recounted: boolean } {
  const f = fields(e), s = e.final_cosignature;
  if (f.publisher !== keys.publisher || !signs(keys.publisher, "tickerz-report-v1:", e.hash, e.signature)) refuse("not_signed_by_tickerz");
  if (s && !signs(keys.recount, "tickerz-cosign-v1:", e.hash, s)) refuse("not_signed_by_the_recount");
  return { f, recounted: !!s };
}

/** Checks a report and its recount, as TickerzNumbers.check does. */
function check(s: Seen, keys: Keys): { f: Fields; recounted: boolean } {
  const { f, recounted } = read(s, keys);
  // It says it was signed later than it came, or before its own period began.
  if (f.publishedAt > s.at || f.periodStart > f.publishedAt) refuse("wrong_time");
  // The recount signs provisional reports with the same words, so its signature on one is no final number.
  if (recounted && f.status !== "final") refuse("only_a_final_report_is_recounted");
  return { f, recounted };
}

/** Every number kept, in the order it came out, by the number and period it is filed under (TickerzNumbers.carry). */
function file(seen: readonly Seen[], keys: KeysFor, now: number): { kept: Map<string, Kept[]>; refused: Settled["refused"] } {
  const kept = new Map<string, Kept[]>(), ruleOf = new Map<string, string>(), refused: Settled["refused"] = [];
  // An entry that is no report, or has no time, is refused on its own and never decides the order of the others.
  const timed = seen.filter((s) => (Number.isFinite(s?.at) && (s.report?.report || typeof s.report?.text === "string") ? true : (refused.push({ report: hashOf(s), why: "not_a_report" }), false)));
  for (const s of timed.sort((a, b) => a.at - b.at)) {
    if (s.at > now) continue;
    try {
      const { f, recounted } = check(s, typeof keys === "function" ? keys(s) : keys), hash = s.report.hash;
      // A correction is filed with the number it corrects, which can be under an earlier rule.
      const under = f.status === "corrected" ? ruleOf.get(f.replaces!) : undefined, rule = under ?? f.rule;
      const at = place(f.ticker, rule, f.periodStart), held = kept.get(at) ?? [], old = held.find((k) => k.hash === hash), last = held.at(-1);
      // A period takes one recounted final number, and takes it whatever came before it.
      const taken = held.some((k) => k.recountedAt !== null);
      if (old) {
        // Already here. A final report can still gain its recount.
        if (!recounted || old.recountedAt !== null) refuse("already_here");
        if (taken) refuse("not_newer");
        old.recountedAt = s.at;
        continue;
      }
      if (f.status === "corrected") {
        if (last?.hash !== f.replaces) refuse("not_the_one_it_corrects");
      } else if (last && !(recounted && !taken) && (last.f.status !== "provisional" || f.publishedAt <= last.f.publishedAt)) refuse("not_newer");
      ruleOf.set(hash, rule);
      kept.set(at, [...held, { hash, f, at: s.at, recountedAt: recounted ? s.at : null }]);
    } catch (e) {
      refused.push({ report: hashOf(s), why: (e as Error).message });
    }
  }
  return { kept, refused };
}
const hashOf = (s: Seen | null | undefined): string | null => (typeof s?.report?.hash === "string" ? s.report.hash : null);
const place = (ticker: string, rule: string, periodStart: number) => `${ticker} ${rule} ${periodStart}`;

/** A time written as 2026-12-05T00:00:00Z, in UTC seconds. No other way of writing it is taken, nor a day that does not exist. */
export const seconds = (t: string): number => {
  const ms = Date.parse(t);
  if (Number.isNaN(ms) || ms < 0 || new Date(ms).toISOString() !== t.replace(/Z$/, ".000Z")) throw new Error(`write a time as 2026-12-05T00:00:00Z, not ${t}`);
  return ms / 1000;
};
/** "4.1" with 1 decimal is 41. */
export function scaled(text: string, decimals: number): bigint {
  const m = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?$/.exec(text), places = m?.[3] ?? "";
  if (!m || !Number.isInteger(decimals) || decimals < 0 || decimals > 12 || places.length > decimals) throw new Error(`above is a plain number with at most ${decimals} decimal places, not ${text}`);
  const n = BigInt(m[2]! + places.padEnd(decimals, "0")) * (m[1] ? -1n : 1n);
  if (n >= INT64 || n < -INT64) throw new Error("above is too large");
  return n;
}

/** The question as TickerzResolver takes it. */
export function onchain(q: Question) {
  if (!/^[A-Z0-9.]{2,20}$/.test(q.ticker) || !/^[0-9a-f]{64}$/.test(q.rule)) throw new Error("a question names a ticker and the 64 hex characters of its rule's hash");
  const id = keccak256(encodeAbiParameters([{ type: "string" }, { type: "bytes20" }, { type: "bytes32" }], ["tickerz", tickerBytes(q.ticker), `0x${q.rule}`]));
  return { id, periodStart: seconds(q.period_start), periodEnd: seconds(q.period_end), above: scaled(q.above, q.decimals), decimals: q.decimals, deadline: seconds(q.deadline) };
}

/** The question's id: the one TickerzResolver gives it, so a market can name its question before anything is deployed. */
export function questionId(q: Question): Hex {
  const o = onchain(q);
  return keccak256(encodeAbiParameters(["bytes32", "uint40", "uint40", "int64", "uint8", "uint40"].map((type) => ({ type })), [o.id, o.periodStart, o.periodEnd, o.above, o.decimals, o.deadline]));
}

/** What the question pays at `now` (UTC seconds), from the reports seen by then (TickerzResolver.answer, where a number always waits a day from its recount). */
export function settle(question: Question, seen: readonly Seen[], now: number, keys: KeysFor, waits = (recountedAt: number): number => recountedAt + WAIT): Settled {
  const q = onchain(question), { kept, refused } = file(seen, keys, now);
  const all = kept.get(place(question.ticker, question.rule, q.periodStart)) ?? [], i = all.findIndex((k) => k.recountedAt !== null), n = all[i], next = all[i + 1];
  let bad: Why = "no_recounted_number";
  if (n) {
    const fixed = waits(n.recountedAt!);
    if (n.recountedAt! >= q.deadline) bad = "came_late";
    else if (!n.f.settleable) bad = "not_settleable";
    else if (n.f.decimals !== q.decimals) bad = "other_decimals";
    else if (n.f.publishedAt < q.periodEnd) bad = "signed_before_the_period_ended";
    // Only corrections come after a recounted number. One that came once the day was over changes nothing.
    else if (next && next.at < fixed) bad = "corrected_in_time";
    else {
      // A number that came in time is waited for, even past the deadline.
      if (now < fixed) return { answer: "open", why: "waiting_for_corrections", report: n.hash, fixed_at: fixed, refused };
      const yes = n.f.value > q.above;
      return { answer: yes ? "yes" : "no", why: yes ? "above" : "not_above", report: n.hash, fixed_at: fixed, refused };
    }
  }
  if (now < q.deadline) return { answer: "open", why: n ? bad : "waiting_for_the_number", report: n?.hash ?? null, fixed_at: null, refused };
  // A number corrected after the deadline, but within its day, could still have paid until the correction came.
  return { answer: "void", why: bad, report: n?.hash ?? null, fixed_at: bad === "corrected_in_time" ? Math.max(q.deadline, next!.at) : q.deadline, refused };
}

/**
 * Reports with no time of their own, each at the second it says it was signed. That time is Tickerz's own word, and nothing
 * here checks it. A correction cannot come before the report it corrects, so one dated earlier is placed right after it.
 * Only a report Tickerz signed has a say in when another came: a copy of one with another date moves nothing.
 */
export function seenWhenSigned(reports: readonly Pick<Seen, "report">[], keys: Keys): Seen[] {
  type Told = { s: Pick<Seen, "report">; ms: number; depth: number; replaces: string | null };
  const told = reports.map((s): Told => {
    try {
      const { f } = read(s as Seen, keys);
      return { s, ms: f.publishedAt * 1000, depth: 0, replaces: f.status === "corrected" ? f.replaces : null };
    } catch {
      // Not a report Tickerz signed: it comes at the start, and settle says why it is refused.
      return { s, ms: 0, depth: 0, replaces: null };
    }
  });
  const of = new Map(told.filter((t) => t.ms > 0).map((t) => [hashOf(t.s as Seen)!, t]));
  // Each correction after the one it corrects, however long the chain. A signed report cannot name one made after it, so no chain is a ring.
  const after = new Map<Told, Told[]>(), first: Told[] = [];
  for (const t of of.values()) {
    const before = t.replaces === null ? undefined : of.get(t.replaces);
    if (before) after.set(before, [...(after.get(before) ?? []), t]);
    else first.push(t);
  }
  for (let t = first.pop(); t; t = first.pop()) for (const next of after.get(t) ?? []) {
    next.ms = Math.max(next.ms, t.ms);
    next.depth = t.depth + 1;
    first.push(next);
  }
  // A second copy of a report comes with the first.
  for (const t of told) if (t.ms > 0) { const one = of.get(hashOf(t.s as Seen)!)!; t.ms = one.ms; t.depth = one.depth; }
  return told.sort((a, b) => a.ms - b.ms || a.depth - b.depth).map(({ s, ms }) => ({ ...s, at: Math.floor(ms / 1000) }));
}
