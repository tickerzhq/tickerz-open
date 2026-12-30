/**
 * The key list: which keys sign Tickerz numbers now, which are closed, and what a closed key's signatures are still
 * worth. No real list exists yet (PINNED_KEYSET is null). KEYS.md says it in words.
 *
 * Two of three recovery keys, held offline, sign each list. The keys that sign numbers have no say in it. A closed key's
 * signature counts only when the signature log (signature-log.ts) held it by the last good log the list names. The date
 * written in a report proves nothing, because whoever holds the key writes it.
 *
 * The log is the one clock. The signatures on a list are in it too, and everything counts from the time written in the
 * file it is in. That time is part of the text each later file names by its hash, so every reader has the same one. A
 * Bitcoin block has to confirm it, and any block that does will do: two readers can hold proofs of different blocks.
 * When a reader fetched something, or what a copy of it says, changes nothing.
 *
 * This file only checks. It holds no key and makes none.
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { canonicalHash } from "../oracle/src/lib/oracle/canonical";
import { COSIGN_PREFIX, REPORT_PREFIX, reportHash, verifySigned, type ReportEnvelope, type Signed } from "../oracle/src/lib/oracle/report";
import { addressBytes } from "../oracle/src/lib/solanaTx";
import { check, KEYSET_PREFIX, parse, sha256, type Kind, type LogFile } from "./signature-log";

export { KEYSET_PREFIX };
type Role = Exclude<Kind, "keyset">;
/** The hash of the newest list, moved at each release. Null: Tickerz has no key list yet. */
export const PINNED_KEYSET: string | null = null;
export const DAY = 86_400, HOUR = 3_600;
/** How far apart the clocks of the signer, the log's job and the reader can be, with the hour the job has to publish a file. */
export const SKEW = 3 * HOUR;
/** A block has to hold a file, or one after it, within this long of the time written in the file. */
export const PROVEN = 3 * DAY;
const NEEDED = 2, HELD = 3, LONGEST = 400 * DAY;

/** Only "exposed" says someone else may hold the key. */
export type Closing = { role: Role; key: string; reason: "lost" | "exposed" | "retired"; last_good_log: string | null };
export type Keyset = {
  schema: "tickerz-keyset/1"; version: number; previous: string | null; issued_at: string; expires_at: string;
  recovery: string[]; publisher: { key: string; from: string }; recount: { key: string }; closes: Closing[];
};
export type SignedKeyset = { keyset: Keyset; signatures: Signed[] };

/** A key some list has named. `version` is the list that brought it, and each closing has the list that made it. */
export type Key = { role: Role; version: number; from: number | null; closed: readonly (Closing & { version: number })[] };
type Chain = {
  version: number; hash: string; issuedAt: number; expiresAt: number; publisher: string; recount: string; recovery: readonly string[];
  keys: ReadonlyMap<string, Key>;
  /** Every key ever named, recovery keys too, and the hash of every list followed. */
  used: ReadonlySet<string>; chain: readonly string[];
  /** Lists that were given and not followed, and why. */
  ignored: readonly { list: string | null; why: string }[];
};
export type Keyring = Chain & {
  /** When a version came, by the log. A reader of a folder has no log to ask, and takes it that nothing was held by then. */
  came: (version: number) => number;
};

const refuse = (why: string): never => { throw new Error(why); };
const why = (e: unknown) => (e instanceof Error ? e.message : "failed");
const shape = (v: unknown, names: string): Record<string, any> =>
  v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).sort().join(" ") === names ? v : refuse("bad_shape");
const key = (v: unknown): string => (addressBytes(v) ? (v as string) : refuse("bad_key"));
const hash = (v: unknown): string => (typeof v === "string" && /^[0-9a-f]{64}$/.test(v) ? v : refuse("bad_hash"));
/** 2027-01-05T09:00:00Z in UTC seconds. A time has one way to be written. */
const time = (v: unknown): number => {
  const ms = typeof v === "string" ? Date.parse(v) : NaN;
  return ms >= 0 && new Date(ms).toISOString().replace(".000Z", "Z") === v ? ms / 1000 : refuse("bad_time");
};

/** One list on its own: its form, and what must hold inside it. Throws a short reason. */
export function checkKeyset(v: unknown): Keyset {
  const k = shape(v, "closes expires_at issued_at previous publisher recount recovery schema version");
  if (k.schema !== "tickerz-keyset/1") refuse("bad_schema");
  if (!Number.isSafeInteger(k.version) || k.version < 1 || (k.version === 1) !== (k.previous === null)) refuse("bad_version");
  if (k.previous !== null) hash(k.previous);
  const issued = time(k.issued_at), expires = time(k.expires_at);
  if (expires <= issued || expires > issued + LONGEST) refuse("bad_expiry");
  if (time(shape(k.publisher, "from key").from) >= expires) refuse("from_after_it_expires");
  shape(k.recount, "key");
  if (!Array.isArray(k.recovery) || k.recovery.length !== HELD) refuse("not_three_recovery_keys");
  if (new Set([k.publisher.key, k.recount.key, ...k.recovery].map(key)).size !== HELD + 2) refuse("one_key_two_roles");
  if (!Array.isArray(k.closes) || k.closes.length > 20) refuse("bad_shape");
  for (const c of k.closes) {
    shape(c, "key last_good_log reason role");
    key(c.key);
    if (!["publisher", "recount"].includes(c.role) || !["lost", "exposed", "retired"].includes(c.reason)) refuse("bad_closing");
    if (c.last_good_log !== null) hash(c.last_good_log);
  }
  return k as Keyset;
}
export const keysetHash = (k: Keyset): string => canonicalHash(k);
/** Whether someone can hold this key and nobody can sign without it. Some 32 bytes are no key at all, and for a few anyone can sign. */
export function realKey(k: string): boolean {
  try { return ed25519.Point.fromBytes(addressBytes(k)!).isTorsionFree() && !ed25519.Point.fromBytes(addressBytes(k)!).is0(); } catch { return false; }
}

/** A list as published, read on its own: its hash, and who signed it. Throws a short reason. */
export function openKeyset(v: unknown): { k: Keyset; hash: string; by: Set<string>; unsigned: number } {
  const { keyset, signatures } = shape(v, "keyset signatures"), k = checkKeyset(keyset), h = keysetHash(k);
  if (!Array.isArray(signatures) || signatures.length > 2 * HELD) refuse("bad_shape");
  const good = (signatures as Signed[]).filter((s) => typeof s?.signature === "string" && s.signature.length <= 88 && addressBytes(s.by) && verifySigned(h, s, KEYSET_PREFIX));
  return { k, hash: h, by: new Set(good.map((s) => s.by)), unsigned: signatures.length - good.length };
}

type Opened = { k: Keyset; hash: string; by: ReadonlySet<string>; at: number };

/** The keys after list `l`, which comes right after `ring`, or first. Throws when it may not. */
function follow(ring: Chain | null, { k, hash: h, by, at }: Opened): Chain {
  const signed = (keys: readonly string[]) => keys.filter((x) => by.has(x)).length >= NEEDED || refuse("under_signed");
  if (ring ? k.version !== ring.version + 1 || k.previous !== ring.hash : k.version !== 1) refuse("does_not_follow");
  const issuedAt = time(k.issued_at), from = time(k.publisher.from), keys = new Map(ring?.keys), used = new Set(ring?.used);
  if (ring) {
    if (issuedAt > at + SKEW) refuse("issued_in_the_future");
    if (issuedAt <= ring.issuedAt) refuse("issued_before_the_last");
    if (k.publisher.key === ring.publisher && from !== keys.get(ring.publisher)!.from) refuse("from_moved");
    if (k.publisher.key !== ring.publisher && from < ring.issuedAt) refuse("from_too_early");
  }
  // A key keeps the place it has. It never comes back to one, or moves to another.
  for (const [now, before] of [[[k.publisher.key], [ring?.publisher]], [[k.recount.key], [ring?.recount]], [k.recovery, ring?.recovery ?? []]] as const)
    if (now.some((x) => used.has(x) && !(before as readonly unknown[]).includes(x))) refuse("key_returns");
  for (const role of ["publisher", "recount"] as const)
    if (ring && k[role].key !== ring[role] && !k.closes.some((c) => c.key === ring[role])) refuse("not_closed");
  for (const c of k.closes) {
    const old = keys.get(c.key);
    if (old?.role !== c.role || c.key === k[c.role].key) return refuse("bad_closing");
    keys.set(c.key, { ...old, closed: [...old.closed, { ...c, version: k.version }] });
  }
  if (!keys.has(k.publisher.key)) keys.set(k.publisher.key, { role: "publisher", version: k.version, from, closed: [] });
  if (!keys.has(k.recount.key)) keys.set(k.recount.key, { role: "recount", version: k.version, from: null, closed: [] });
  for (const x of [k.publisher.key, k.recount.key, ...k.recovery]) used.add(x);
  // Last, so a list that is only waiting for its signatures says so, and one with a mistake in it says that instead.
  signed(k.recovery);
  if (ring) signed(ring.recovery);
  if (![k.publisher.key, k.recount.key, ...k.recovery].every((x) => ring?.used.has(x) || realKey(x))) refuse("not_a_real_key");
  return { version: k.version, hash: h, issuedAt, expiresAt: time(k.expires_at), publisher: k.publisher.key, recount: k.recount.key, recovery: k.recovery, keys, used, chain: [...(ring?.chain ?? []), h], ignored: [] };
}

/** `lists` by hash, with who signed each and when it came. `at` is Infinity for one that has not come yet. */
function walk(lists: ReadonlyMap<string, Opened>, pin: string, bad: Keyring["ignored"] = []): Chain {
  const tried = new Map<string, string>(), pinned = [lists.get(pin) ?? refuse("no_pinned_list")];
  while (pinned[0]!.k.previous !== null) pinned.unshift(lists.get(pinned[0]!.k.previous) ?? refuse("list_missing"));
  // Version 1 is always known. A later one counts from when it came, pinned or not.
  const here = [...lists.values()].filter((l) => l.at < Infinity || l === pinned[0]);
  let ring = follow(null, pinned[0]!), waits = false;
  for (const l of pinned.slice(1)) {
    if ((waits = !here.includes(l))) break;
    // Its second signature can be in a later file. Until then the list before it holds, as for a reader with an older pin.
    try { ring = follow(ring, l); } catch (e) { if (why(e) !== "under_signed") throw e; waits = true; break; }
  }
  const grow = (r: Chain): Chain[] => [r, ...here.filter((l) => l.k.previous === r.hash).flatMap((l) => {
    try { return grow(follow(r, l)); } catch (e) { tried.set(l.hash, why(e)); return []; }
  })];
  if (!waits) {
    const grown = grow(ring), last = grown.at(-1)!;
    if (grown.length > last.version - ring.version + 1) throw new Error("two_lists");
    ring = last;
  }
  const left = here.filter((l) => !ring.chain.includes(l.hash)).map((l) => ({ list: l.hash, why: tried.get(l.hash) ?? "does_not_follow" }));
  return { ...ring, ignored: [...left, ...bad] };
}

/**
 * The keys as a folder of signed lists leaves them, for a list that is not in the log yet. The order changes nothing.
 *
 * The pin names one list by its hash, and that list names the one before it, so nothing up to the pin can be replaced,
 * not even by someone who holds old recovery keys. After the pin, a list that is broken or not signed by enough keys is
 * left out: if it stopped anything, anyone could stop everything with a false one. Two good lists for one version do
 * stop, because two holders signed both and nobody here can say which is meant.
 */
export function readKeysets(given: readonly unknown[], pin: string, now: number): Keyring {
  const lists = new Map<string, Opened>(), bad: Keyring["ignored"][number][] = [];
  for (const v of given) {
    try {
      const { k, hash: h, by } = openKeyset(v);
      // Two copies of one list put their signatures together.
      lists.set(h, { k, hash: h, by: new Set([...by, ...(lists.get(h)?.by ?? [])]), at: now });
    } catch (e) { bad.push({ list: null, why: why(e) }); }
  }
  return { ...walk(lists, pin, bad), came: () => -Infinity };
}

/** A file of the signature log, and the time of every Bitcoin block the reader knows to hold it (UTC seconds). */
export type SeenLog = LogFile & { blocks: readonly number[] };
export type Held = { signature: string; n: number; at: number };
export type Log = {
  head: string | null;
  /** The place of each file, by its hash. */
  files: ReadonlyMap<string, number>;
  /** The time each file gives, and whether Bitcoin confirms it. */
  times: readonly { at: number; proven: boolean }[];
  /** By kind, hash and key: the signature, the place of its file, and the time of that file. */
  held: ReadonlyMap<string, Held>;
};

/** The whole log, every signature and link checked. A signature by a key no list names is kept, and counts for nothing. */
export function readLogs(logs: readonly SeenLog[]): Log {
  const sorted = [...logs].sort((a, b) => (a.name < b.name ? -1 : 1)), read = sorted.map(parse), of = (kind: Kind) => [...new Set(read.flatMap((f) => f.lines.filter((l) => l.kind === kind).map((l) => l.by)))];
  const lines = check(sorted, { publisher: of("publisher"), recount: of("recount"), keyset: of("keyset") }), times: { at: number; proven: boolean }[] = [];
  // A block that holds a later file proves this one too, because the later one names it.
  let first = Infinity;
  for (let n = sorted.length - 1; n >= 0; n--) {
    const at = Date.parse(read[n]!.at) / 1000;
    for (const b of sorted[n]!.blocks) { if (!(Number.isSafeInteger(b) && b > 0)) throw new Error(`${sorted[n]!.name}: no_time`); first = Math.min(first, b); }
    times.unshift({ at, proven: first <= at + PROVEN });
  }
  const place = new Map(sorted.map((f, n) => [f.name, { n, at: times[n]!.at }]));
  return { head: sorted.length ? sha256(sorted.at(-1)!.text) : null, files: new Map(sorted.map((f, n) => [sha256(f.text), n])), times, held: new Map([...lines].map(([k, x]) => [k, { signature: x.line.signature, ...place.get(x.file)! }])) };
}
/** Whether Bitcoin confirms every file up to that moment. One that comes later changes nothing before it. */
export const proven = (log: Log, t: number): boolean => log.times.every((f) => f.at > t || f.proven);

/**
 * The keys at moment `t`, from the signatures on lists that the log holds. `given` are the lists themselves, as published:
 * who signed one is read from the log and never from the copy. A list the log does not hold is not looked at.
 */
export function loggedKeysets(given: readonly unknown[], pin: string, log: Log): { times: number[]; at: (t: number) => Keyring } {
  const signed = new Map<string, { by: string; at: number }[]>(), found = new Map<string, Keyset>(), broken = new Set<string>();
  for (const [key, { at }] of log.held) {
    const [kind, h, by] = key.split(" ") as [Kind, string, string];
    if (kind === "keyset") signed.set(h, [...(signed.get(h) ?? []), { by, at }]);
  }
  for (const v of given) {
    try {
      const k = (v as SignedKeyset).keyset, h = keysetHash(k);
      if (!signed.has(h)) continue;
      // One that is in the log and is no list was given all the same, so it is not missing. Nobody follows it.
      try { found.set(h, checkKeyset(k)); } catch { broken.add(h); }
    } catch { continue; } // It has no hash, so it is not one the log holds: a list missing below is said.
  }
  const times = [...new Set([...signed.values()].flat().map((s) => s.at))].sort((a, b) => a - b), first = new Map<number, number>();
  const chain = (t: number): Chain => {
      const ring = walk(new Map([...found].map(([h, k]) => {
        const by = signed.get(h)!, known = k.version === 1 ? by : by.filter((s) => s.at <= t);
        // A list counts from its first signature here when its own date is checked, so a later one cannot change that.
        return [h, { k, hash: h, by: new Set(known.map((s) => s.by)), at: Math.min(...known.map((s) => s.at), Infinity) }];
      })), pin);
      // Only two holders can sign a next list, so only their signatures on a list nobody gave stop anything.
      // Up to the pin the pin says which lists there are, so nothing is missing there.
      const holders = ring.chain.includes(pin) ? ring.chain.slice(ring.chain.indexOf(pin)).map((h) => found.get(h)?.recovery ?? []) : [];
      for (const [h, by] of signed) if (!found.has(h) && !broken.has(h) && holders.some((r) => by.filter((s) => s.at <= t && r.includes(s.by)).length >= NEEDED)) refuse("list_missing");
      return ring;
  };
  /** The first moment the log led to this version or a later one. */
  const came = (version: number): number => {
    if (!first.has(version)) first.set(version, [-Infinity, ...times].find((t) => { try { return chain(t).version >= version; } catch { return false; } }) ?? Infinity);
    return first.get(version)!;
  };
  return { times, at: (t) => ({ ...chain(t), came }) };
}

/**
 * Whether this key's signature on that hash counts under these lists, and since when. `at` is null when the log does not
 * hold it, which only a current key gets away with.
 * A key that was lost or retired, not exposed, keeps what the log already held when the list that closed it came.
 */
export function stands(ring: Keyring, log: Log, kind: Role, hash: string, by: string): { why: string | null; at: number | null } {
  const k = ring.keys.get(by), line = log.held.get(`${kind} ${hash} ${by}`), no = (why: string) => ({ why, at: null });
  if (k?.role !== kind) return no("unknown_key");
  // Every closing counts, so a later list can take away and never give back.
  for (const c of k.closed) {
    const last = c.last_good_log === null ? -1 : log.files.get(c.last_good_log);
    if (last === undefined) return no("log_missing");
    if (!line) return no("not_in_the_log");
    if (line.n > last && !(c.reason !== "exposed" && line.at <= ring.came(c.version))) return no("after_the_last_good_log");
  }
  return { why: null, at: line ? Math.max(line.at, ring.came(k.version)) : null };
}

/** What one place says is the log's newest file, and when the reader asked it, not whoever handed over the report (UTC seconds). */
export type Place = { name: string; log: string; at: number };
/**
 * Whether two places the reader asked, between `since` and now, name the log's last file. The log holds the signatures on
 * the lists too. Without this, someone with a closed key can hand over the log from before it was closed.
 */
export const fresh = (log: Log, places: readonly Place[], since: number, now: number): boolean =>
  new Set(places.map((p) => p.name)).size >= 2 && places.every((p) => p.at >= since && p.at <= now && p.log === log.head);

export type Checked = {
  /** "good" needs a fresh log. Everything else can be right and still out of date. */
  verdict: "good" | "not_checked_for_freshness" | "refused"; reason: string | null;
  /** The recount signed this very report. */
  recounted: boolean;
  /** When the log held the publisher's signature, or null while Bitcoin does not confirm it. A date in the report long before this is a warning. */
  logged_at: number | null; keyset: number;
};
/** How many recount signatures on one copy are looked at. A copy holds whatever its sender put in it. */
const LOOKED_AT = 20;
/** One signed report under the lists. */
export function checkReportUnder(ring: Keyring, env: ReportEnvelope, log: Log, places: readonly Place[], now: number): Checked {
  const good = (kind: Role, s: Signed | null | undefined) => (typeof s?.signature !== "string" || s.signature.length > 88 || !verifySigned(env.hash, s, kind === "publisher" ? REPORT_PREFIX : COSIGN_PREFIX) ? { why: "bad_signature", at: null } : stands(ring, log, kind, env.hash, s.by));
  const refused = (reason: string): Checked => ({ verdict: "refused", reason, recounted: false, logged_at: null, keyset: ring.version });
  try {
    const r = env.report, p = good("publisher", env.signature);
    if (reportHash(r) !== env.hash) return refused("hash_mismatch");
    if (r.publisher !== env.signature.by) return refused("not_the_publisher");
    const t = Date.parse(r.published_at) / 1000, from = ring.keys.get(r.publisher)?.from, line = log.held.get(`publisher ${env.hash} ${r.publisher}`);
    const bad = p.why ?? (!Number.isFinite(t) ? "bad_time" : from != null && t < from ? "before_its_key" : t > Math.min(now + HOUR, line ? line.at + SKEW : Infinity) ? "in_the_future" : t > ring.expiresAt ? "key_list_expired" : null);
    if (bad) return refused(bad);
    // On a final report only a signature on the final itself counts. The one on the provisional report cannot say which final is the real one.
    const by = r.status === "final" ? [env.final_cosignature] : r.status === "provisional" && Array.isArray(env.cosignatures) ? env.cosignatures.filter((s) => ring.keys.get(s?.by)?.role === "recount").slice(0, LOOKED_AT) : [];
    const is = fresh(log, places, now - 3 * DAY, now) && now <= ring.expiresAt;
    return { verdict: is ? "good" : "not_checked_for_freshness", reason: null, recounted: by.some((s) => good("recount", s).why === null), logged_at: p.at !== null && proven(log, p.at) ? p.at : null, keyset: ring.version };
  } catch { return refused("not_a_report"); }
}
