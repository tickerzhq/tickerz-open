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
  /** Reports the log names, nobody gave, and that could still matter here. One of them can be a correction, so an answer is only as whole as this is empty. */
  missing: string[];
};

/**
 * How long a recounted number waits under the log. The log is written once a day, so a correction signed a day after the
 * number was logged is in the file of the day after that, which can be some hours late.
 */
export const LOG_WAIT = 3 * DAY;

type Report = { hash: string; text: string; f: ReturnType<typeof fields>; signed: string };
/** Every report given that is one, once, from its signed text. */
function open(given: readonly { report: Envelope }[]): { reports: Map<string, Report>; bad: Settled["refused"]; known: Set<string> } {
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

/** The reports as settle takes them: each from the moment it counts, with the keys that signed it, or why it is refused. */
function under(ring: Keyring, log: Log, came: (version: number) => number, reports: ReadonlyMap<string, Report>) {
  const held = new Map<Seen, Keys>(), refused: Settled["refused"] = [], order = new Map<Seen, string>();
  for (const { hash, text, f, signed } of reports.values()) {
    const no = (why: string) => { refused.push({ report: hash, why }); }, p = stands(ring, log, "publisher", hash, f.publisher, came), from = ring.keys.get(f.publisher)?.from;
    if (p.why !== null) { no(p.why); continue; }
    if (p.at === null) { no("not_in_the_log"); continue; }
    if (from != null && f.publishedAt < from) { no("before_its_key"); continue; }
    if (f.publishedAt > p.at + SKEW) { no("in_the_future"); continue; }
    // The job writes its time down before it reads the reports, so one can be dated a little later than its file.
    const at = Math.max(p.at, f.publishedAt), line = (kind: string, by: string) => ({ by, signature: log.held.get(`${kind} ${hash} ${by}`)!.signature });
    const put = (at: number, keys: Keys, cosigned?: { by: string; signature: string }) => {
      const s: Seen = { report: { report: {}, text, hash, signature: line("publisher", f.publisher), cosignatures: [], ...(cosigned ? { final_cosignature: cosigned } : {}) }, at };
      held.set(s, keys);
      order.set(s, `${signed} ${hash}`);
    };
    // The first recount that stands, by any key: a later one by a newer key pays the same.
    const all = f.status === "final" ? [...ring.keys].filter(([, k]) => k.role === "recount").map(([by]) => ({ by, ...stands(ring, log, "recount", hash, by, came) })) : [];
    const last = all.filter((x) => x.at !== null).sort((a, b) => a.at! - b.at!)[0], paired = last ? Math.max(at, last.at!) : Infinity;
    if (paired > at) put(at, { publisher: f.publisher, recount: ring.recount });
    if (last) put(paired, { publisher: f.publisher, recount: last.by }, line("recount", last.by));
    else if (f.status === "final") no(`recount_${all.find((x) => x.why !== null && x.why !== "not_in_the_log")?.why ?? "not_in_the_log"}`);
  }
  // Reports in one file of the log count from the same moment. Their own dates put them in order.
  return { seen: [...held.keys()].sort((a, b) => (order.get(a)! < order.get(b)! ? -1 : 1)), keys: (s: Seen) => held.get(s)!, refused };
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
  const keysets = loggedKeysets(lists, pin, log), starts = [-Infinity, ...keysets.times.filter((t) => t <= now)], came = new Map<number, number>();
  for (const [i, from] of starts.entries()) {
    const end = i === starts.length - 1, to = starts[i + 1] ?? now;
    let ring: Keyring;
    try { ring = keysets.at(from); } catch (e) { if (!end) continue; current(); throw e; }
    for (let v = 1; v <= ring.version; v++) if (!came.has(v)) came.set(v, from);
    if ([...ring.keys.values()].some((k) => k.closed.some((c) => c.last_good_log !== null && !log.files.has(c.last_good_log)))) throw new Error("log_missing");
    // Nothing is decided under a list after it expires, or before it came.
    const at = Math.min(to, ring.expiresAt);
    if (at < from) continue;
    const { seen, keys, refused } = under(ring, log, (v) => came.get(v)!, reports);
    // A list can take a true correction away, or come while nobody could sign one. So a number still waiting then waits again in full.
    const again = ring.version > 1 ? came.get(ring.version)! : -Infinity, out = settle(q, seen, at, keys, (since) => Math.max(since, again) + LOG_WAIT);
    // A report can only be about this period once it began, and only matters if the log held it before the answer was fixed.
    const since = seconds(q.period_start) - SKEW, until = out.answer === "open" ? at : Math.max(out.fixed_at!, from);
    const missing = [...log.held].map(([k, line]) => [...k.split(" "), line.at] as [string, string, string, number]).filter(([kind, hash, by, t]) => kind === "publisher" && !known.has(hash) && t >= since && t <= until && stands(ring, log, "publisher", hash, by, (v) => came.get(v)!).why === null).map(([, hash]) => hash);
    const all = { ...out, refused: [...bad, ...refused, ...out.refused], keyset: ring.version, missing };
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
