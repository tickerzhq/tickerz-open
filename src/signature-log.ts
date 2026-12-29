/**
 * The signature log: when each signature on a Tickerz number was made, provable without trusting Tickerz.
 *
 * A signature carries no time. A report says when it was signed, and whoever holds the key can write any time there. So
 * after each recount this repo writes every new signature down in a file in signatures/, and stamps the file in Bitcoin. A
 * signature in a file that a Bitcoin block holds existed before that block. If a key is ever stolen, everything logged
 * before the theft still stands, and a report made after it with an old date on it shows: its first line here is late.
 * These are the Ed25519 signatures. The post-quantum one on newer reports is not in the log.
 *
 * A file is plain text, one signature a line, sorted:
 *
 *   tickerz-signature-log-v1
 *   at 2026-12-30T17:10:12Z                              when this job wrote it. The Bitcoin stamp is the proof
 *   previous <sha256 of the file before it, or none>
 *   publisher <report hash> <address> <signature>        over "tickerz-report-v1:" and the hash
 *   recount <report hash> <address> <signature>          over "tickerz-cosign-v1:" and the hash
 *
 * Each file names the one before it, so none can be changed, dropped or put in between without changing the newest
 * file's hash. The newest file itself is held by its Bitcoin stamp and by whoever kept its hash.
 */
import { createHash } from "node:crypto";
import { COSIGN_PREFIX, REPORT_PREFIX, verifySigned, type Signed } from "../oracle/src/lib/oracle/report";

export const HEAD = "tickerz-signature-log-v1";
const NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.txt$/;
export type Kind = "publisher" | "recount";
export type Line = { kind: Kind; hash: string } & Signed;
export type LogFile = { name: string; text: string };
export type Signers = Record<Kind, readonly string[]>;

const PREFIX: Record<Kind, string> = { publisher: REPORT_PREFIX, recount: COSIGN_PREFIX };
export const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const write = (l: Line) => `${l.kind} ${l.hash} ${l.by} ${l.signature}`;
const key = (l: Pick<Line, "kind" | "hash" | "by">) => `${l.kind} ${l.hash} ${l.by}`;

/** Why a line cannot be in the log, or null. */
export function refused(l: Line, signers: Signers): string | null {
  if (!/^[0-9a-f]{64}$/.test(l.hash)) return "bad_hash";
  if (!signers[l.kind].includes(l.by)) return "unknown_signer";
  return verifySigned(l.hash, { by: l.by, signature: l.signature }, PREFIX[l.kind]) ? null : "bad_signature";
}

/** One file read back. Throws when it is not written exactly as `next` writes it. */
export function parse(f: LogFile): { at: string; previous: string | null; lines: Line[] } {
  const bad = (why: string) => new Error(`${f.name}: ${why}`);
  if (!NAME.test(f.name)) throw bad("bad_name");
  const [head, at, previous, ...rest] = f.text.split("\n");
  if (head !== HEAD || rest.pop() !== "" || !rest.length) throw bad("bad_shape");
  const when = /^at (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)$/.exec(at!)?.[1], before = /^previous (none|[0-9a-f]{64})$/.exec(previous!)?.[1];
  if (!when || !before || `${when.replaceAll(":", "-")}.txt` !== f.name) throw bad("bad_shape");
  const lines = rest.map((t): Line => {
    const m = /^(publisher|recount) ([0-9a-f]{64}) ([1-9A-HJ-NP-Za-km-z]{32,44}) ([1-9A-HJ-NP-Za-km-z]{64,88})$/.exec(t);
    if (!m) throw bad("bad_line");
    return { kind: m[1] as Kind, hash: m[2]!, by: m[3]!, signature: m[4]! };
  });
  if (rest.some((t, i) => i > 0 && t <= rest[i - 1]!)) throw bad("not_sorted");
  return { at: when, previous: before === "none" ? null : before, lines };
}

/** Reads the whole log and checks it: every signature, the order, no line twice, and each file naming the one before it. */
export function check(files: readonly LogFile[], signers: Signers): Map<string, { file: string; line: Line }> {
  const all = new Map<string, { file: string; line: Line }>();
  let before: LogFile | null = null;
  for (const f of [...files].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const { previous, lines } = parse(f);
    if (previous !== (before && sha256(before.text))) throw new Error(`${f.name}: does_not_follow ${before?.name ?? "nothing"}`);
    for (const line of lines) {
      const why = refused(line, signers) ?? (all.has(key(line)) ? "twice" : null);
      if (why) throw new Error(`${f.name}: ${why} ${key(line)}`);
      all.set(key(line), { file: f.name, line });
    }
    before = f;
  }
  return all;
}

/** The next file, with the signatures the log does not hold yet, or null when there is nothing new. Refuses a signature that does not verify. */
export function next(files: readonly LogFile[], found: readonly Line[], signers: Signers, now: Date): LogFile | null {
  const held = check(files, signers), fresh = new Map<string, Line>();
  for (const l of found) {
    const why = refused(l, signers);
    if (why) throw new Error(`${why} ${key(l)}`);
    if (!held.has(key(l))) fresh.set(key(l), l);
  }
  if (!fresh.size) return null;
  const at = now.toISOString().replace(/\.\d{3}Z$/, "Z"), last = [...files].sort((a, b) => (a.name < b.name ? -1 : 1)).at(-1), name = `${at.replaceAll(":", "-")}.txt`;
  if (last && name <= last.name) throw new Error(`${name}: not_after ${last.name}`);
  return { name, text: [HEAD, `at ${at}`, `previous ${last ? sha256(last.text) : "none"}`, ...[...fresh.values()].map(write).sort(), ""].join("\n") };
}
