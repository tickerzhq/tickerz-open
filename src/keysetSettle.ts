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
import { fields, settle, type Keys, type Question, type Seen, type Settled } from "../evm/settle";
import { DAY, fresh, loggedKeysets, readLogs, SKEW, stands, type Keyring, type Log, type Place, type SeenLog } from "./keyset";

/** The list the reader's code pins, the lists as published, the whole log, and what two places say is its newest file. */
export type Evidence = { pin: string; lists: readonly unknown[]; logs: readonly SeenLog[]; places: readonly Place[] };
export type Paid = Settled & {
  /** The version of the list it was decided under. */
  keyset: number;
  /** Reports the log names and nobody gave. One of them can be a correction, so an answer is only as whole as this is empty. */
  missing: string[];
};

/**
 * How long a recounted number waits under the log. The log is written once a day, so a correction signed within a day of
 * the number can need most of a second day to be in it.
 */
export const LOG_WAIT = 2 * DAY;

type Report = { hash: string; text: string; f: ReturnType<typeof fields>; signed: string };
/** Every report given that is one, once, from its signed text. */
function open(given: readonly { report: Envelope }[]): { reports: Map<string, Report>; bad: Settled["refused"] } {
  const reports = new Map<string, Report>(), bad: Settled["refused"] = [];
  for (const s of given) {
    try {
      const e = s.report, text = textOf(e), hash = createHash("sha256").update(text).digest("hex");
      if (!reports.has(hash)) reports.set(hash, { hash, text, f: fields({ ...e, text, hash }), signed: JSON.parse(text).published_at });
    } catch { bad.push({ report: null, why: "not_a_report" }); }
  }
  return { reports, bad };
}

/** The reports as settle takes them: each from the moment it counts, with the keys that signed it, or why it is refused. */
function under(ring: Keyring, log: Log, came: (version: number) => number, reports: ReadonlyMap<string, Report>) {
  const held = new Map<Seen, Keys>(), refused: Settled["refused"] = [], order = new Map<Seen, string>();
  // A theft can take a true correction away with the false ones. So every number still waiting then waits again in full.
  const again = Math.max(0, ...[...ring.keys.values()].flatMap((k) => k.closed.filter((c) => c.reason === "exposed").map((c) => came(c.version))));
  for (const { hash, text, f, signed } of reports.values()) {
    const no = (why: string) => { refused.push({ report: hash, why }); }, p = stands(ring, log, "publisher", hash, f.publisher, came), from = ring.keys.get(f.publisher)?.from;
    if (p.why !== null) { no(p.why); continue; }
    if (p.at === null) { no("not_in_the_log"); continue; }
    if (from != null && f.publishedAt < from) { no("before_its_key"); continue; }
    if (f.publishedAt > p.at + SKEW) { no("in_the_future"); continue; }
    // A block's time can be behind the time in a report it holds.
    const at = Math.max(p.at, f.publishedAt), line = (kind: string, by: string) => ({ by, signature: log.held.get(`${kind} ${hash} ${by}`)!.signature });
    const put = (at: number, keys: Keys, cosigned?: { by: string; signature: string }) => {
      const s: Seen = { report: { report: {}, text, hash, signature: line("publisher", f.publisher), cosignatures: [], ...(cosigned ? { final_cosignature: cosigned } : {}) }, at };
      held.set(s, keys);
      order.set(s, `${signed} ${hash}`);
    };
    // The first recount that stands, by any key: a later one by a newer key pays the same.
    const all = f.status === "final" ? [...ring.keys].filter(([, k]) => k.role === "recount").map(([by]) => ({ by, ...stands(ring, log, "recount", hash, by, came) })) : [];
    const last = all.filter((x) => x.at !== null).sort((a, b) => a.at! - b.at!)[0], paired = last ? Math.max(at, last.at!, again) : Infinity;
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
 * A paid answer or a void needs every file of the log in a Bitcoin block, and two places asked after it was fixed. A
 * block's time can be some hours off, so they are asked three hours after. Then nothing logged later can change it.
 */
export function settleUnder(q: Question, given: readonly { report: Envelope }[], { pin, lists, logs, places }: Evidence, now: number): Paid {
  const log = readLogs(logs), { reports, bad } = open(given), current = () => { if (!fresh(log, places, now - DAY, now)) throw new Error("not_fresh"); };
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
    const { seen, keys, refused } = under(ring, log, (v) => came.get(v)!, reports), out = settle(q, seen, at, keys, LOG_WAIT);
    const missing = [...log.held.keys()].map((k) => k.split(" ") as [string, string, string]).filter(([kind, hash, by]) => kind === "publisher" && ring.keys.get(by)?.role === "publisher" && !reports.has(hash)).map(([, hash]) => hash);
    const all = { ...out, refused: [...bad, ...refused, ...out.refused], keyset: ring.version, missing };
    if (out.answer !== "open") {
      const fixed_at = Math.max(out.fixed_at!, from);
      if (!log.stamped) throw new Error("waits_for_a_block");
      if (!fresh(log, places, fixed_at + SKEW, now)) throw new Error("not_fresh");
      return { ...all, fixed_at };
    }
    if (end && at === to) { current(); return all; }
  }
  current();
  throw new Error("key_list_expired");
}
