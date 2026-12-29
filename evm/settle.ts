/**
 * What a yes or no question on a Tickerz number pays, worked out from the signed reports alone: no server, no key and
 * no chain. The same question, the same reports and the same moment always give the same answer.
 *
 * It follows TickerzNumbers and TickerzResolver. test/settle.test.ts puts every case in settle-cases.json, and questions
 * made at random, through this file and through the contracts, and fails on the first difference. ../lean/Settle.lean
 * proves that a paid answer never changes. To write it in another language, run your own against settle-cases.json.
 */
import { createHash } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import { encodeAbiParameters, keccak256, type Hex } from "viem";
import { base58, canonical, tickerBytes, type Envelope, type Signature } from "./carry";

/** The keys that sign: Tickerz's own, and the public recount's (../oracle/README.md). */
export type Keys = { publisher: string; recount: string };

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
  /** The final number and its recount must be out before this moment. After it a question with no answer is void. */
  deadline: string;
};

/** A signed report as it came out: `provisional` is the report the recount signed, beside a final one. */
export type Seen = { report: Envelope; provisional?: Envelope | null; /** UTC seconds. */ at: number };

export type Why =
  | "above" | "not_above"
  | "waiting_for_the_number" | "waiting_for_corrections"
  | "no_recounted_number" | "came_late" | "corrected_in_time" | "not_settleable" | "other_decimals" | "signed_before_the_period_ended";
export type Settled = {
  answer: "yes" | "no" | "void" | "open";
  why: Why;
  /** The hash of the report that decided it. */
  report: string | null;
  /** From when the answer can no longer change, in UTC seconds. Null while no number has come. */
  fixed_at: number | null;
  /** Reports that were not used, and why. */
  refused: { report: string; why: string }[];
};

/** How long a recounted number stands before it decides anything, so that anyone can bring a correction. */
export const WAIT = 86_400;
const HOUR = 3_600, INT64 = 2n ** 63n;

type Fields = {
  ticker: string; rule: string; version: number; value: bigint; decimals: number; periodStart: number; publishedAt: number;
  status: "provisional" | "final" | "corrected"; cadence: string; settleable: boolean; unit: string; publisher: string; replaces: string | null;
};
type Kept = { hash: string; f: Fields; at: number; recountedAt: number | null };

const refuse = (why: string): never => { throw new Error(why); };
const whole = (v: unknown, max: number): number => (typeof v === "number" && Number.isInteger(v) && !Object.is(v, -0) && v >= 0 && v <= max ? v : refuse("not_a_report"));
const hash64 = (v: unknown): string => (typeof v === "string" && /^[0-9a-f]{64}$/.test(v) && !/^0+$/.test(v) ? v : refuse("not_a_report"));
const NAMES = "agreement cadence corrects decimals finalizes kind period period_start published_at publisher rule schema settleable sources status ticker unit value";

/** The fields of a signed report, or a refusal: a text that is not one report in its one form is never read. */
function fields(e: Envelope): Fields {
  const r = e.report as Record<string, any>;
  if (createHash("sha256").update(canonical(r)).digest("hex") !== e.hash) refuse("hash_mismatch");
  if (Object.keys(r).sort().join(" ") !== NAMES || r.kind !== "index" || r.schema !== "tickerz-report/1" || !Array.isArray(r.sources)) refuse("not_a_report");
  if (!r.rule || Object.keys(r.rule).sort().join(" ") !== "hash version" || !/^[0-9a-f]{64}$/.test(r.rule.hash)) refuse("not_a_report");
  if (![r.agreement, r.period, r.unit, r.publisher].every((x) => typeof x === "string") || typeof r.settleable !== "boolean") refuse("not_a_report");
  if (!/^[A-Z0-9.]{2,20}$/.test(r.ticker) || !["hour", "day", "week", "month"].includes(r.cadence) || !["provisional", "final", "corrected"].includes(r.status)) refuse("not_a_report");
  if (typeof r.value !== "string" || !/^(0|-?[1-9]\d{0,18})$/.test(r.value)) refuse("not_a_report");
  const value = BigInt(r.value);
  if (value >= INT64 || value < -INT64) refuse("not_a_report");
  if (typeof r.published_at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(r.published_at) || Number.isNaN(Date.parse(r.published_at))) refuse("not_a_report");
  const corrects = r.corrects === null ? null : hash64(r.corrects), finalizes = r.finalizes === null ? null : hash64(r.finalizes);
  if ((r.status === "corrected") !== (corrects !== null) || (r.status === "final") !== (finalizes !== null)) refuse("not_a_report");
  return {
    ticker: r.ticker, rule: r.rule.hash, version: whole(r.rule.version, 2 ** 32 - 1), value, decimals: whole(r.decimals, 12), periodStart: whole(r.period_start, 2 ** 40 - 1),
    publishedAt: Math.floor(Date.parse(r.published_at) / 1000), status: r.status, cadence: r.cadence, settleable: r.settleable, unit: r.unit, publisher: r.publisher, replaces: corrects ?? finalizes,
  };
}

function signedBy(key: string, prefix: string, hash: string, s: Signature | undefined): boolean {
  if (s?.by !== key) return false;
  try {
    return ed25519.verify(base58(s.signature, 64), Buffer.concat([Buffer.from(prefix), Buffer.from(hash, "hex")]), base58(key, 32), { zip215: false });
  } catch {
    return false;
  }
}

/** Checks a report and its recount, as TickerzNumbers.check does. */
export function check({ report: e, provisional: p }: Seen, keys: Keys): { f: Fields; recounted: boolean } {
  const f = fields(e);
  if (f.publisher !== keys.publisher || !signedBy(keys.publisher, "tickerz-report-v1:", e.hash, e.signature)) refuse("not_signed_by_tickerz");
  if (!p) return { f, recounted: false };
  const g = fields(p), by = [...e.cosignatures, ...p.cosignatures].find((c) => c.by === keys.recount);
  if (!signedBy(keys.recount, "tickerz-cosign-v1:", p.hash, by)) refuse("not_signed_by_the_recount");
  if (f.status !== "final" || g.status !== "provisional" || f.replaces !== p.hash) refuse("recount_is_of_another_number");
  // A dispute can be raised for 24 hours after the provisional report, or 2 for an hourly number.
  if (f.publishedAt < g.publishedAt + (f.cadence === "hour" ? 2 : 24) * HOUR) refuse("dispute_window_open");
  const same = (x: Fields) => JSON.stringify([x.ticker, x.rule, x.version, String(x.value), x.decimals, x.periodStart, x.cadence, x.settleable, x.unit, x.publisher]);
  if (same(f) !== same(g)) refuse("recount_is_of_another_number");
  return { f, recounted: true };
}

/** Every number kept, in the order it came out, by the number and period it is filed under (TickerzNumbers.carry). */
function file(seen: readonly Seen[], keys: Keys, now: number): { kept: Map<string, Kept[]>; refused: Settled["refused"] } {
  const kept = new Map<string, Kept[]>(), ruleOf = new Map<string, string>(), refused: Settled["refused"] = [];
  for (const s of [...seen].sort((a, b) => a.at - b.at)) {
    if (s.at > now) continue;
    try {
      const { f, recounted } = check(s, keys), hash = s.report.hash;
      // A correction is filed with the number it corrects, which can be under an earlier rule.
      const rule = (f.status === "corrected" && ruleOf.get(f.replaces!)) || f.rule;
      const at = place(f.ticker, rule, f.periodStart), held = kept.get(at) ?? [], old = held.find((k) => k.hash === hash), last = held.at(-1);
      if (old) {
        // Already here. A final report can still gain its recount.
        if (!recounted || old.recountedAt !== null) refuse("already_here");
        old.recountedAt = s.at;
        continue;
      }
      if (f.status === "corrected") {
        if (last?.hash !== f.replaces) refuse("not_the_one_it_corrects");
      } else if (last && (last.f.status !== "provisional" || f.publishedAt <= last.f.publishedAt)) refuse("not_newer");
      ruleOf.set(hash, rule);
      kept.set(at, [...held, { hash, f, at: s.at, recountedAt: recounted ? s.at : null }]);
    } catch (e) {
      refused.push({ report: s.report.hash, why: (e as Error).message });
    }
  }
  return { kept, refused };
}
const place = (ticker: string, rule: string, periodStart: number) => `${ticker} ${rule} ${periodStart}`;

const seconds = (t: string): number => {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(t) || Number.isNaN(Date.parse(t))) throw new Error(`write a time as 2026-12-05T00:00:00Z, not ${t}`);
  return Date.parse(t) / 1000;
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

/** What the question pays at `now` (UTC seconds), from the reports seen by then (TickerzResolver.answer). */
export function settle(question: Question, seen: readonly Seen[], now: number, keys: Keys): Settled {
  const q = onchain(question), { kept, refused } = file(seen, keys, now);
  const all = kept.get(place(question.ticker, question.rule, q.periodStart)) ?? [], i = all.findIndex((k) => k.recountedAt !== null), n = all[i], next = all[i + 1];
  let bad: Why = "no_recounted_number";
  if (n) {
    const fixed = n.recountedAt! + WAIT;
    if (n.recountedAt! >= q.deadline) bad = "came_late";
    // Only corrections come after a final number. One that came once the day was over changes nothing.
    else if (next && next.at < fixed) bad = "corrected_in_time";
    else if (!n.f.settleable) bad = "not_settleable";
    else if (n.f.decimals !== q.decimals) bad = "other_decimals";
    else if (n.f.publishedAt < q.periodEnd) bad = "signed_before_the_period_ended";
    else {
      // A number that came in time is waited for, even past the deadline.
      if (now < fixed) return { answer: "open", why: "waiting_for_corrections", report: n.hash, fixed_at: fixed, refused };
      const yes = n.f.value > q.above;
      return { answer: yes ? "yes" : "no", why: yes ? "above" : "not_above", report: n.hash, fixed_at: fixed, refused };
    }
  }
  if (now < q.deadline) return { answer: "open", why: n ? bad : "waiting_for_the_number", report: n?.hash ?? null, fixed_at: null, refused };
  return { answer: "void", why: bad, report: n?.hash ?? null, fixed_at: q.deadline, refused };
}

/** A report counts as out when it says it was signed. The day's Bitcoin proof on tickerz.com bounds that from above. */
export const seenWhenSigned = (report: Envelope, provisional?: Envelope | null): Seen => ({ report, provisional, at: Math.floor(Date.parse(String(report.report.published_at)) / 1000) });
