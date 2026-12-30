/**
 * What a question pays when the keys can change (KEYS.md). evm/settle.ts still decides. This file says which key each
 * report is held to, and when each report counts from: when the signature log held it. The contracts in evm/ know
 * nothing of the log or the lists.
 *
 * The log is the one clock and the one source of signatures. Nothing here asks when a reader fetched something. A copy of
 * a report gives only its signed text, and only when that text has its hash.
 *
 * It goes through the lists in the order they came. What was paid, or void, before a list came stays so.
 */
import { createHash } from "node:crypto";
import { textOf, type Envelope } from "../evm/carry";
import { fields, seconds, settle, type Keys, type Question, type Seen, type Settled } from "../evm/settle";
import { DAY, fresh, HOUR, loggedKeysets, proven, readLogs, SKEW, stands, type Keyring, type Log, type Place, type SeenLog } from "./keyset";

/** The list the reader's code pins, the lists as published, the whole log, and what two places say is its newest file. */
export type Evidence = { pin: string; lists: readonly unknown[]; logs: readonly SeenLog[]; places: readonly Place[] };
export type Paid = Settled & {
  /** The version of the list it was decided under. */
  keyset: number;
  /** Reports the log names, nobody gave, and that could matter here, under this list or an earlier one. One of them can be a correction, so an answer is only as whole as this is empty. */
  missing: string[];
};

/**
 * How long a recounted number waits under the log. The log is written once a day, so a correction signed a day after the
 * number was logged is in the file of the day after that, which can be some hours late.
 */
export const LOG_WAIT = 3 * DAY;

type Report = { hash: string; text: string; f: ReturnType<typeof fields>; signed: string };
/** Every report given that is one, once, from its signed text. */
export function open(given: readonly { report: Envelope }[]): { reports: Map<string, Report>; bad: Settled["refused"]; known: Set<string> } {
  const reports = new Map<string, Report>(), bad: Settled["refused"] = [], known = new Set<string>();
  for (const s of given) {
    try {
      const e = s.report, text = textOf(e), hash = createHash("sha256").update(text).digest("hex");
      known.add(hash);
      if (!reports.has(hash)) reports.set(hash, { hash, text, f: fields({ ...e, text, hash }), signed: JSON.parse(text).published_at });
    } catch { bad.push({ report: null, why: "not_a_report" }); }
  }
  return { reports, bad, known };
}

/** A report whose signature stands: when it counts from, when its recount does, and its place among the reports of one moment. */
type Placed = { hash: string; text: string; f: Report["f"]; at: number; recount: { by: string; at: number } | null; signed: string; after: 0 | 1 };
/** The reports as settle takes them: each from the moment it counts, with the keys that signed it, or why it is refused. */
function under(ring: Keyring, log: Log, reports: ReadonlyMap<string, Report>) {
  const refused: Settled["refused"] = [], good = new Map<string, Placed>();
  for (const { hash, text, f, signed } of reports.values()) {
    const no = (why: string) => { refused.push({ report: hash, why }); }, p = stands(ring, log, "publisher", hash, f.publisher), from = ring.keys.get(f.publisher)?.from;
    if (p.why !== null) { no(p.why); continue; }
    if (p.at === null) { no("not_in_the_log"); continue; }
    if (from != null && f.publishedAt < from) { no("before_its_key"); continue; }
    // Against the file it is in, not the moment its key came: the key's holder cannot have signed it after that file.
    if (f.publishedAt > log.held.get(`publisher ${hash} ${f.publisher}`)!.at + SKEW) { no("in_the_future"); continue; }
    // The first recount that stands, by any key: a later one by a newer key pays the same.
    const all = f.status === "final" ? [...ring.keys].filter(([, k]) => k.role === "recount").map(([by]) => ({ by, ...stands(ring, log, "recount", hash, by) })) : [];
    const last = all.filter((x) => x.at !== null).sort((a, b) => a.at! - b.at!)[0];
    if (!last && f.status === "final") no(`recount_${all.find((x) => x.why !== null && x.why !== "not_in_the_log")?.why ?? "not_in_the_log"}`);
    // The job writes its time down before it reads the reports, so one can be dated a little later than its file.
    const at = Math.max(p.at, f.publishedAt);
    good.set(hash, { hash, text, f, at, recount: last ? { by: last.by, at: Math.max(at, last.at!) } : null, signed, after: 0 });
  }
  // A correction in the log before the report it corrects, or before that report's recount, is not lost: it counts right after it.
  // Only the first correction of a number decides anything, so a correction of a correction keeps its own place.
  for (const r of good.values()) {
    const before = r.f.status === "corrected" ? good.get(r.f.replaces!) : undefined;
    if (!before || before.f.status === "corrected") continue;
    r.at = Math.max(r.at, before.recount?.at ?? before.at);
    if (r.signed < before.signed) r.signed = before.signed;
    r.after = 1;
  }
  const keys = new Map<Seen, Keys>(), seen: Seen[] = [];
  // Reports in one file of the log count from the same moment. Their own dates put them in order.
  for (const r of [...good.values()].sort((a, b) => (a.signed !== b.signed ? (a.signed < b.signed ? -1 : 1) : a.after - b.after || (a.hash < b.hash ? -1 : 1)))) {
    const line = (kind: string, by: string) => ({ by, signature: log.held.get(`${kind} ${r.hash} ${by}`)!.signature });
    const put = (at: number, recount: string, more: Partial<Envelope> = {}) => {
      const s: Seen = { report: { report: {}, text: r.text, hash: r.hash, signature: line("publisher", r.f.publisher), cosignatures: [], ...more }, at };
      keys.set(s, { publisher: r.f.publisher, recount });
      seen.push(s);
    };
    if (r.recount?.at !== r.at) put(r.at, ring.recount);
    if (r.recount) put(r.recount.at, r.recount.by, { final_cosignature: line("recount", r.recount.by) });
  }
  return { seen, keys: (s: Seen) => keys.get(s)!, refused };
}

/** The lists in force one after the other, each from the moment it came. Signatures that change no list make no new stretch. */
export function stretches(keysets: ReturnType<typeof loggedKeysets>, now: number): { from: number; ring: Keyring | null; stops: unknown }[] {
  const all: { from: number; ring: Keyring | null; stops: unknown }[] = [];
  for (const from of [-Infinity, ...keysets.times.filter((t) => t <= now)]) {
    let ring: Keyring | null = null, stops: unknown = null;
    try { ring = keysets.at(from); } catch (e) { stops = e; }
    const last = all.at(-1);
    if (!ring || last?.ring?.hash !== ring.hash) all.push({ from, ring, stops });
  }
  return all;
}

/** What counts under one list from the moment it came: until the next one came or it expired, and never before it came. lean/Keys.lean starts here. */
export function stretch(ring: Keyring, log: Log, from: number, to: number, reports: ReturnType<typeof open>["reports"]) {
  const at = Math.min(to, ring.expiresAt);
  // A list can take a true correction away, or come while nobody could sign one. So a number still waiting then waits again in full.
  return at < from ? null : { at, again: ring.version > 1 ? ring.came(ring.version) : -Infinity, ...under(ring, log, reports) };
}

/**
 * What the question pays at `now` (UTC seconds). Throws when it cannot say.
 *
 * A paid answer or a void needs Bitcoin to confirm every file of the log up to the moment it was fixed, and two places
 * asked three hours after that moment. The log's job publishes a file within an hour, so nothing that comes later can
 * have an earlier time in it.
 */
export function settleUnder(q: Question, given: readonly { report: Envelope }[], { pin, lists, logs, places }: Evidence, now: number): Paid {
  const log = readLogs(logs), { reports, bad, known } = open(given), current = () => { if (!fresh(log, places, now - DAY, now)) throw new Error("not_fresh"); };
  if ((log.times.at(-1)?.at ?? 0) > now + HOUR) throw new Error("log_in_the_future");
  const parts = stretches(loggedKeysets(lists, pin, log), now), mattered = new Set<string>();
  for (const [i, { from, ring, stops }] of parts.entries()) {
    const end = i === parts.length - 1, to = parts[i + 1]?.from ?? now;
    if (!ring) { if (!end) continue; current(); throw stops; }
    if ([...ring.keys.values()].some((k) => k.closed.some((c) => c.last_good_log !== null && !log.files.has(c.last_good_log)))) throw new Error("log_missing");
    const part = stretch(ring, log, from, to, reports);
    if (!part) continue;
    const { at, again, seen, keys, refused } = part, out = settle(q, seen, at, keys, (since) => Math.max(since, again) + LOG_WAIT);
    // A report can only be about this period once it began, and only matters if the log held it before the answer was fixed.
    const since = seconds(q.period_start) - SKEW, until = out.answer === "open" ? at : Math.max(out.fixed_at!, from);
    const missing = [...log.held].map(([k, line]) => [...k.split(" "), line.at] as [string, string, string, number]).filter(([kind, hash, by, t]) => kind === "publisher" && !known.has(hash) && t >= since && t <= until && stands(ring, log, "publisher", hash, by).why === null);
    // Under an earlier list a report could have decided too, even one that a later list took away: a number whose recount and
    // whose wait were over by then, or a correction once the deadline had passed. A reader who has it knows that.
    const recountedBy = (hash: string, t: number) => [...ring.keys].some(([by, k]) => k.role === "recount" && (stands(ring, log, "recount", hash, by).at ?? Infinity) <= t);
    for (const [, hash, , t] of missing) if (out.answer !== "open" || end || seconds(q.deadline) <= at || (Math.max(t, again) + LOG_WAIT <= at && recountedBy(hash, at - LOG_WAIT))) mattered.add(hash);
    const all = { ...out, refused: [...bad, ...refused, ...out.refused], keyset: ring.version, missing: [...mattered] };
    if (out.answer !== "open") {
      const fixed_at = Math.max(out.fixed_at!, from);
      if (!proven(log, fixed_at)) throw new Error("waits_for_a_block");
      if (!fresh(log, places, fixed_at + SKEW, now)) throw new Error("not_fresh");
      return { ...all, fixed_at };
    }
    if (end && at === to) { current(); return all; }
  }
  current();
  throw new Error("key_list_expired");
}
