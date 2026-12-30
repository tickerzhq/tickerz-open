/**
 * A recount key of your own beside Tickerz's: which key a command means, and that key's signatures on file. The folder is
 * the one npm run own-recount writes (../own-recount/README.md): DIR/KEY/finals/REPORT_HASH.json, one folder a key.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ed25519 } from "@noble/curves/ed25519.js";
import { base58, signs, type Envelope, type Signature } from "./carry";
import { seenWhenSigned, settle, type Question, type Seen, type Settled, type Why } from "./settle";

/** The key of Tickerz's own public recount (../SECURITY.md). */
export const TICKERZ = "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3";
export const COSIGN = "tickerz-cosign-v1:";

/** The key --recount names. What was typed is never repeated: it can be a secret pasted in the wrong place. */
export function recountKey(name: string): string {
  if (name === "tickerz") return TICKERZ;
  try {
    // Some 32 bytes are no key at all, and for a few anyone can sign.
    if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(name)) {
      const point = ed25519.Point.fromBytes(base58(name, 32));
      if (point.isTorsionFree() && !point.is0()) return name;
    }
  } catch { /* not a key: said below */ }
  throw new Error("--recount takes tickerz, or a public key in base58");
}

/** `at`: UTC seconds, the time the file gives. It is the word of whoever wrote the file. */
export type OnFile = { signature: Signature; at: number };

/** This key's signature on the report with this hash, or null when there is no file. Nothing else the file says is believed. */
export function onFile(dir: string, key: string, kind: "cosigns" | "finals", hash: string): OnFile | null {
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  const file = path.join(dir, key, kind, `${hash}.json`);
  if (!existsSync(file)) return null;
  try {
    const f = JSON.parse(readFileSync(file, "utf8")) as { signature: string; at: string }, ms = Date.parse(f.at), signature = { by: key, signature: f.signature };
    if (ms >= 0 && new Date(ms).toISOString() === f.at && signs(key, COSIGN, hash, signature)) return { signature, at: Math.floor(ms / 1000) };
  } catch { /* said below */ }
  throw new Error(`${file}: not that key's signature on this report`);
}

/** Every value of an option, taken out of the arguments. */
export function take(args: string[], name: string): string[] {
  const out: string[] = [];
  for (let i = args.indexOf(name); i >= 0; i = args.indexOf(name)) {
    const value = args.splice(i, 2)[1];
    if (value === undefined) throw new Error(`${name} needs a value`);
    out.push(value);
  }
  return out;
}

const own = (e: Envelope, key: string) => signs(key, COSIGN, e.hash, e.final_cosignature);
/** Without a recount's signature. Another key's would have settle.ts and the contracts refuse the whole report. */
const bare = ({ final_cosignature: _, ...e }: Envelope): Envelope => e;

/** The report with this key's recount on it, from its file or as it came. Without one when this key did not sign. */
export function withRecount(e: Envelope, key: string, dir: string): Envelope {
  const file = onFile(dir, key, "finals", e.hash);
  return file ? { ...e, final_cosignature: file.signature } : own(e, key) ? e : bare(e);
}

/**
 * The reports as one recount key saw them. A signature on file counts from the time in its file and not from the report's
 * date, as a contract counts it from when it arrives. If not, one made after the deadline would still decide a question.
 */
export function seenBy(entries: readonly Pick<Seen, "report">[], publisher: string, key: string, dir: string): Seen[] {
  const files = new Map<string, OnFile>();
  const reports = entries.map((s) => {
    // Not a report: settle refuses it and says why.
    if (!s?.report || typeof s.report.hash !== "string") return s;
    const file = onFile(dir, key, "finals", s.report.hash);
    if (file) files.set(s.report.hash, file);
    return { ...s, report: !file && own(s.report, key) ? s.report : bare(s.report) };
  });
  const seen = seenWhenSigned(reports, { publisher, recount: key });
  // The last one with a hash is the real one: a changed copy sits at the start.
  const of = new Map(seen.map((s) => [s?.report?.hash, s]));
  return [...seen, ...[...files].map(([hash, file]): Seen => {
    const s = of.get(hash)!;
    return { ...s, report: { ...s.report, final_cosignature: file.signature }, at: Math.max(s.at, file.at) };
  })];
}

export type Combined = { answer: Settled["answer"]; why: Why | "recounts_disagree"; report: string | null; fixed_at: number | null; each: ({ recount: string } & Settled)[] };

/** What the question pays when each of these recount keys has to give the same answer: settle once a key, then all together. */
export function settleAll(q: Question, entries: readonly Pick<Seen, "report">[], now: number, publisher: string, keys: readonly string[], dir: string): Combined {
  const each = [...new Set(keys)].map((recount) => ({ recount, ...settle(q, seenBy(entries, publisher, recount, dir), now, { publisher, recount }) }));
  const [first] = each, fixed = (s: Settled) => s.fixed_at!;
  if (!first) throw new Error("name a recount key");
  const [gone] = each.filter((s) => s.answer === "void").sort((a, b) => fixed(a) - fixed(b));
  if (gone) return { answer: "void", why: gone.why, report: gone.report, fixed_at: gone.fixed_at, each };
  const yes = each.find((s) => s.answer === "yes"), no = each.find((s) => s.answer === "no");
  if (yes && no) return { answer: "void", why: "recounts_disagree", report: null, fixed_at: Math.max(fixed(yes), fixed(no)), each };
  const open = each.find((s) => s.answer === "open");
  if (open) return { answer: "open", why: open.why, report: open.report, fixed_at: null, each };
  // Two keys can have signed two final reports that pay the same. Then no one report decided it.
  return { answer: first.answer, why: first.why, report: each.every((s) => s.report === first.report) ? first.report : null, fixed_at: Math.max(...each.map(fixed)), each };
}
