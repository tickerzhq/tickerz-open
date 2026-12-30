/**
 * A small OpenTimestamps client on fetch: the binary .ots format, the two calendar calls and the block-time check that
 * Tickerz uses. It replaced the opentimestamps 0.4.9 package (last published May 2022), which pulled in request,
 * request-promise, bitcore-lib, elliptic and uuid for these few calls. Proofs read and write byte for byte as that package
 * did, and info() prints the same text; src/lib/__tests__/ots.test.ts checks both on the proofs in public/resolution.
 *
 *   stamp     a 16-byte nonce is appended to the digest and the result hashed; that hash is POSTed to /digest on the
 *             four public aggregators at once, and every answer that is a promise and nothing else is kept (one is enough;
 *             none is an error)
 *   upgrade   each pending attestation whose calendar is on the whitelist asks GET /timestamp/<commitment> for the path
 *             to a Bitcoin block. The path is kept only when the block really holds it. A calendar that has none yet answers
 *             404 and the proof stays as it was
 *   blockTime the confirming block's header from a public Esplora explorer, checked against the proof's merkle root
 *
 * Format reference: python-opentimestamps (opentimestamps/core/timestamp.py, op.py, notary.py, serialize.py).
 */
import { createHash, randomBytes } from "node:crypto";
import { must } from "./must";

/** "\x00OpenTimestamps\x00\x00Proof\x00" plus 8 magic bytes, then major version 1. */
const MAGIC = Buffer.from("004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294", "hex");
const MAJOR_VERSION = 1;
const MAX_MSG = 4096;
const MAX_PAYLOAD = 8192;
const MAX_URI = 1000;
const MAX_DEPTH = 256;
const MAX_HEIGHT = 2 ** 32 - 1;
const MAX_RESPONSE = 10_000;
/** The most promises and blocks one answer may hold. Real ones hold one. Each costs requests, to a calendar or the explorer. */
const MAX_CLAIMS = 4;
const URI_CHARS = /^[A-Za-z0-9\-._/:]*$/;
const TAG_PENDING = Buffer.from("83dfe30d2ef90c8e", "hex");
const TAG_BITCOIN = Buffer.from("0588960d73d71901", "hex");

/** The public aggregators the package stamped with; each forwards to one calendar (alice, bob, finney, catallaxy). */
export const AGGREGATORS = [
  "https://a.pool.opentimestamps.org",
  "https://b.pool.opentimestamps.org",
  "https://a.pool.eternitywall.com",
  "https://ots.btc.catallaxy.com",
];
/** Calendars an upgrade may ask, as the package's default whitelist: https://*.calendar.<one of these>. */
const CALENDAR_WHITELIST = /^https:\/\/(?!\.)[^/]+\.calendar\.(?:opentimestamps\.org|eternitywall\.com|catallaxy\.com)\/*$/;
/** The same rule on the host a request really reaches, so a URL such as https://evil.com#.calendar.opentimestamps.org never passes. */
const CALENDAR_HOST = /^(?!\.)[^/]+\.calendar\.(?:opentimestamps\.org|eternitywall\.com|catallaxy\.com)$/;
const EXPLORER = "https://blockstream.info/api";
const USER_AGENT = "tickerz-agent/proofs";

export type HashName = "sha256" | "sha1" | "ripemd160";
export type Op = { kind: "append" | "prepend"; arg: Uint8Array } | { kind: "reverse" } | { kind: HashName };
export type Attestation =
  | { kind: "pending"; uri: string }
  | { kind: "bitcoin"; height: number }
  | { kind: "unknown"; tag: Uint8Array; payload: Uint8Array };
/** A node of the proof: a message, the attestations made on it, and the operations that lead on from it, in file order. */
export type Timestamp = { msg: Uint8Array; attestations: Attestation[]; ops: { op: Op; stamp: Timestamp }[] };
/** A detached .ots file: the hash of the stamped file and the proof tree that starts from it. */
export type OtsFile = { hashOp: HashName; timestamp: Timestamp };

export type OtsOptions = {
  /** Calendar and explorer requests go through this; tests pass a stub. */
  fetch?: typeof fetch;
  /** Aggregators to stamp with. Defaults to AGGREGATORS. */
  calendars?: string[];
  /** Per request. Calendars 10 s (the package set none, so one silent server could hold a cron to its limit), explorer 5 s. */
  timeoutMs?: number;
  /** Esplora API base. Defaults to blockstream.info. */
  explorer?: string;
};

const OP_TAGS: Record<Op["kind"], number> = { append: 0xf0, prepend: 0xf1, reverse: 0xf2, sha1: 0x02, ripemd160: 0x03, sha256: 0x08 };
const OP_BY_TAG = new Map(Object.entries(OP_TAGS).map(([k, v]) => [v, k as Op["kind"]]));
const DIGEST_LENGTH: Record<HashName, number> = { sha256: 32, sha1: 20, ripemd160: 20 };
const isHash = (k: Op["kind"]): k is HashName => k in DIGEST_LENGTH;
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const reversed = (b: Uint8Array) => Uint8Array.from(b).reverse();
const sha256 = (b: Uint8Array) => new Uint8Array(createHash("sha256").update(b).digest());

// ---------------------------------------------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------------------------------------------

function applyOp(op: Op, msg: Uint8Array): Uint8Array {
  let out: Uint8Array;
  if (op.kind === "append") out = Buffer.concat([msg, op.arg]);
  else if (op.kind === "prepend") out = Buffer.concat([op.arg, msg]);
  else if (op.kind === "reverse") out = reversed(msg);
  else out = createHash(op.kind).update(msg).digest();
  if (out.length > MAX_MSG) throw new Error("ots_message_too_long");
  return new Uint8Array(out);
}

function opText(op: Op): string {
  return op.kind === "append" || op.kind === "prepend" ? `${op.kind} ${hex(op.arg)}` : op.kind;
}

const sameOp = (a: Op, b: Op) => opText(a) === opText(b);

function attestationText(a: Attestation): string {
  if (a.kind === "pending") return `PendingAttestation('${a.uri}')`;
  if (a.kind === "bitcoin") return `BitcoinBlockHeaderAttestation(${a.height})`;
  return `UnknownAttestation ${hex(a.tag)} ${hex(a.payload)}`;
}

const tagOf = (a: Attestation) => (a.kind === "pending" ? TAG_PENDING : a.kind === "bitcoin" ? TAG_BITCOIN : a.tag);

/** The order attestations are written in: by tag, then by calendar, height or payload. */
function compareAttestations(a: Attestation, b: Attestation): number {
  if (a.kind === "pending" && b.kind === "pending") return Buffer.compare(Buffer.from(a.uri, "latin1"), Buffer.from(b.uri, "latin1"));
  if (a.kind === "bitcoin" && b.kind === "bitcoin") return a.height - b.height;
  if (a.kind === "unknown" && b.kind === "unknown") return Buffer.compare(a.payload, b.payload);
  return Buffer.compare(tagOf(a), tagOf(b));
}

// ---------------------------------------------------------------------------------------------------------------
// The binary format
// ---------------------------------------------------------------------------------------------------------------

class Reader {
  pos = 0;
  constructor(private readonly buf: Uint8Array) {}
  get done() {
    return this.pos >= this.buf.length;
  }
  bytes(n: number): Uint8Array {
    if (this.pos + n > this.buf.length) throw new Error("ots_truncated");
    const out = this.buf.slice(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  byte(): number {
    return must(this.bytes(1)[0]);
  }
  varuint(): number {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      if (shift > 49) throw new Error("ots_varuint_too_long");
      const b = this.byte();
      value += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return value;
    }
  }
  varbytes(max: number, min = 0): Uint8Array {
    const n = this.varuint();
    if (n > max || n < min) throw new Error("ots_bad_length");
    return this.bytes(n);
  }
}

class Writer {
  private readonly parts: Uint8Array[] = [];
  bytes(b: Uint8Array | number[]) {
    this.parts.push(Uint8Array.from(b));
  }
  byte(b: number) {
    this.bytes([b]);
  }
  varuint(n: number) {
    const out: number[] = [];
    do {
      let b = n % 0x80;
      n = Math.floor(n / 0x80);
      if (n > 0) b |= 0x80;
      out.push(b);
    } while (n > 0);
    this.bytes(out);
  }
  varbytes(b: Uint8Array) {
    this.varuint(b.length);
    this.bytes(b);
  }
  output(): Uint8Array {
    return new Uint8Array(Buffer.concat(this.parts));
  }
}

function readOp(r: Reader, tag: number): Op {
  const kind = OP_BY_TAG.get(tag);
  if (!kind) throw new Error(`ots_unknown_op_${tag.toString(16).padStart(2, "0")}`);
  if (kind === "append" || kind === "prepend") return { kind, arg: r.varbytes(MAX_MSG, 1) };
  return { kind } as Op;
}

function readAttestation(r: Reader): Attestation {
  const tag = r.bytes(8);
  const payload = r.varbytes(MAX_PAYLOAD);
  const p = new Reader(payload);
  if (Buffer.from(tag).equals(TAG_PENDING)) {
    const uri = Buffer.from(p.varbytes(MAX_URI)).toString("latin1");
    if (!URI_CHARS.test(uri)) throw new Error("ots_bad_calendar_uri");
    if (!p.done) throw new Error("ots_trailing_bytes");
    return { kind: "pending", uri };
  }
  if (Buffer.from(tag).equals(TAG_BITCOIN)) {
    const height = p.varuint();
    if (height > MAX_HEIGHT) throw new Error("ots_bad_block_height");
    if (!p.done) throw new Error("ots_trailing_bytes");
    return { kind: "bitcoin", height };
  }
  return { kind: "unknown", tag, payload };
}

/** One node and everything under it. 0xff marks "another item follows"; 0x00 starts an attestation; any other tag is an op. */
function readTimestamp(r: Reader, msg: Uint8Array, depth = 0): Timestamp {
  if (depth >= MAX_DEPTH) throw new Error("ots_too_deep");
  const ts: Timestamp = { msg, attestations: [], ops: [] };
  const item = (tag: number) => {
    if (tag === 0x00) {
      ts.attestations.push(readAttestation(r));
      return;
    }
    const op = readOp(r, tag);
    if (ts.ops.some((o) => sameOp(o.op, op))) throw new Error("ots_repeated_op");
    ts.ops.push({ op, stamp: readTimestamp(r, applyOp(op, msg), depth + 1) });
  };
  let tag = r.byte();
  while (tag === 0xff) {
    item(r.byte());
    tag = r.byte();
  }
  item(tag);
  return ts;
}

function writeAttestation(w: Writer, a: Attestation) {
  w.bytes(tagOf(a));
  const p = new Writer();
  if (a.kind === "pending") p.varbytes(Buffer.from(a.uri, "latin1"));
  else if (a.kind === "bitcoin") p.varuint(a.height);
  else p.bytes(a.payload);
  w.varbytes(p.output());
}

function writeOp(w: Writer, op: Op) {
  w.byte(OP_TAGS[op.kind]);
  if (op.kind === "append" || op.kind === "prepend") w.varbytes(op.arg);
}

function writeTimestamp(w: Writer, ts: Timestamp) {
  const atts = [...ts.attestations].sort(compareAttestations);
  if (atts.length === 0 && ts.ops.length === 0) throw new Error("ots_empty_timestamp");
  atts.forEach((a, i) => {
    const last = i === atts.length - 1;
    // The last attestation of a leaf is the node's last item, so it takes no "more follows" marker.
    w.bytes(last && ts.ops.length === 0 ? [0x00] : [0xff, 0x00]);
    writeAttestation(w, a);
  });
  ts.ops.forEach(({ op, stamp }, i) => {
    if (i < ts.ops.length - 1) w.byte(0xff);
    writeOp(w, op);
    writeTimestamp(w, stamp);
  });
}

/**
 * Read a .ots file. Throws on a bad header, an unknown op, truncation, trailing bytes, a step repeated at one node, or a
 * block height past 32 bits, as the reference does. src/lib/__tests__/timestampOutside.test.ts runs its own cases.
 */
export function parseOts(bytes: Uint8Array): OtsFile {
  const r = new Reader(bytes);
  if (!Buffer.from(r.bytes(MAGIC.length)).equals(MAGIC)) throw new Error("ots_bad_magic");
  if (r.varuint() !== MAJOR_VERSION) throw new Error("ots_unsupported_version");
  const hashOp = OP_BY_TAG.get(r.byte());
  if (!hashOp || !isHash(hashOp)) throw new Error("ots_bad_file_hash_op");
  const timestamp = readTimestamp(r, r.bytes(DIGEST_LENGTH[hashOp]));
  if (!r.done) throw new Error("ots_trailing_bytes");
  return { hashOp, timestamp };
}

export function serializeOts(file: OtsFile): Uint8Array {
  const w = new Writer();
  w.bytes(MAGIC);
  w.varuint(MAJOR_VERSION);
  w.byte(OP_TAGS[file.hashOp]);
  w.bytes(file.timestamp.msg);
  writeTimestamp(w, file.timestamp);
  return w.output();
}

// ---------------------------------------------------------------------------------------------------------------
// Reading a proof
// ---------------------------------------------------------------------------------------------------------------

/** Every node, parent before children, children in file order. */
function* nodes(ts: Timestamp): Generator<Timestamp> {
  yield ts;
  for (const { stamp } of ts.ops) yield* nodes(stamp);
}

/** The Bitcoin block height of the first Bitcoin attestation in the proof, in the order info() prints them. */
export function bitcoinHeight(ts: Timestamp): number | null {
  for (const n of nodes(ts)) for (const a of n.attestations) if (a.kind === "bitcoin") return a.height;
  return null;
}

/** The calendars of the proof's pending attestations, each once, in the order info() prints them. */
export function pendingCalendars(ts: Timestamp): string[] {
  const out = new Set<string>();
  for (const n of nodes(ts)) for (const a of n.attestations) if (a.kind === "pending") out.add(a.uri);
  return [...out];
}

/**
 * The attestation each node is judged by, with its message. Like the package, only a node's last attestation counts:
 * real proofs never put two on one node, and keeping the rule keeps every result the same as before.
 */
function judgedAttestations(ts: Timestamp): { msg: Uint8Array; att: Attestation }[] {
  const out: { msg: Uint8Array; att: Attestation }[] = [];
  for (const n of nodes(ts)) if (n.attestations.length) out.push({ msg: n.msg, att: must(n.attestations[n.attestations.length - 1]) });
  return out;
}

/** True once anything under this node is final: a Bitcoin attestation, or one this client does not know. */
function isComplete(ts: Timestamp): boolean {
  return judgedAttestations(ts).some(({ att }) => att.kind !== "pending");
}

/**
 * The nodes that wait for a block, and how deep in the proof each one is. It looks below a node that waits too: one
 * calendar can put its promise on the node that all the others build on.
 */
function waitingNodes(ts: Timestamp, depth = 0): { node: Timestamp; depth: number }[] {
  const here = ts.attestations.some((a) => a.kind === "pending") && !isComplete(ts);
  return [...(here ? [{ node: ts, depth }] : []), ...ts.ops.flatMap(({ stamp }) => waitingNodes(stamp, depth + 1))];
}

/**
 * Whether a message parses as a Bitcoin transaction (legacy or segwit), read the way bitcore-lib's Transaction did for
 * the package's info(): fixed-size fields must be there, a variable-length field may run short only where bitcore let it.
 * Only for the "# transaction id" lines of info().
 */
function isTransaction(msg: Uint8Array): boolean {
  const b = Buffer.from(msg);
  let pos = 0;
  const u32 = () => {
    const v = b.readUInt32LE(pos);
    pos += 4;
    return v;
  };
  const u64 = () => {
    const lo = u32();
    return u32() * 0x100000000 + lo;
  };
  const varint = () => {
    const first = b.readUInt8(pos);
    pos += 1;
    if (first === 0xfd) {
      const v = b.readUInt16LE(pos);
      pos += 2;
      return v;
    }
    if (first === 0xfe) return u32();
    if (first !== 0xff) return first;
    const v = u64();
    if (v > 2 ** 53) throw new RangeError("varint too large");
    return v;
  };
  try {
    if (b.length === 0) return false;
    b.readInt32LE(pos);
    pos += 4;
    let inputs = varint();
    let witness = false;
    if (inputs === 0 && b[pos] !== 0) {
      pos += 1;
      witness = true;
      inputs = varint();
    }
    for (let i = 0; i < inputs; i++) {
      pos += 32;
      u32();
      const script = varint();
      if (pos + script > b.length) throw new RangeError("short script");
      pos += script;
      u32();
    }
    const outputs = varint();
    for (let i = 0; i < outputs; i++) {
      u64();
      const script = varint();
      pos += script;
    }
    if (witness) {
      for (let i = 0; i < inputs; i++) {
        const items = varint();
        for (let j = 0; j < items; j++) {
          const size = varint();
          pos += size;
        }
      }
    }
    u32();
    return true;
  } catch {
    return false;
  }
}

function tree(ts: Timestamp, indent: number): string {
  const pad = "    ".repeat(indent);
  let r = "";
  for (const a of ts.attestations) {
    r += `${pad}verify ${attestationText(a)}\n`;
    if (a.kind === "bitcoin") r += `${pad}# Bitcoin block merkle root ${hex(reversed(ts.msg))}\n`;
  }
  const txid = () => hex(reversed(sha256(sha256(ts.msg))));
  if (ts.ops.length > 1) {
    for (const { op, stamp } of ts.ops) {
      if (isTransaction(ts.msg)) r += `${pad}# Bitcoin transaction id ${txid()}\n`;
      r += `${pad} -> ${opText(op)}\n`;
      r += tree(stamp, indent + 1);
    }
  } else if (ts.ops.length === 1) {
    const { op, stamp } = must(ts.ops[0]);
    if (isTransaction(ts.msg)) r += `${pad}# transaction id ${txid()}\n`;
    r += `${pad}${opText(op)}\n`;
    r += tree(stamp, indent);
  }
  return r;
}

/** The proof as text, as `ots info` and the package print it. */
export function info(file: OtsFile): string {
  return `File ${file.hashOp} hash: ${hex(file.timestamp.msg)}\nTimestamp:\n${tree(file.timestamp, 0)}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Calendars and the explorer
// ---------------------------------------------------------------------------------------------------------------

async function calendarCall(url: URL, init: RequestInit, opts: OtsOptions): Promise<Uint8Array> {
  const res = await (opts.fetch ?? fetch)(url, {
    ...init,
    headers: { Accept: "application/vnd.opentimestamps.v1", "User-Agent": USER_AGENT, ...(init.headers as Record<string, string>) },
    signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
  });
  if (!res.ok) throw new Error(`ots_calendar_${res.status}`);
  const body = new Uint8Array(await res.arrayBuffer());
  if (body.length > MAX_RESPONSE) throw new Error("ots_calendar_too_large");
  return body;
}

/** An answer as it will stand in our proof, `depth` steps in. */
function readAnswer(body: Uint8Array, msg: Uint8Array, depth: number): Timestamp {
  const ts = readTimestamp(new Reader(body), msg, depth);
  if ([...nodes(ts)].reduce((n, x) => n + x.attestations.length, 0) > MAX_CLAIMS) throw new Error("ots_answer_claims_too_much");
  return ts;
}

/** POST a commitment to an aggregator; the answer is a proof that starts from it, `depth` steps into ours, and only promises. */
async function submit(calendar: string, msg: Uint8Array, depth: number, opts: OtsOptions): Promise<Timestamp> {
  const body = await calendarCall(new URL("/digest", calendar), {
    method: "POST",
    body: Buffer.from(msg),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    redirect: "manual",
  }, opts);
  const ts = readAnswer(body, msg, depth);
  // No block can hold what was sent a moment ago. A proof that names one would never be asked about again.
  if ([...nodes(ts)].some((n) => n.attestations.some((a) => a.kind !== "pending"))) throw new Error("ots_answer_is_no_promise");
  return ts;
}

/** GET what a calendar now holds for a commitment. 404 while it waits for a Bitcoin block. */
function fetchTimestamp(calendar: string, commitment: Uint8Array, opts: OtsOptions): Promise<Uint8Array> {
  return calendarCall(new URL(`/timestamp/${hex(commitment)}`, calendar), { method: "GET", redirect: "error" }, opts);
}

/** Graft another proof of the same message onto this node: its attestations and its branches, after ours, each once. */
function merge(into: Timestamp, other: Timestamp) {
  if (!Buffer.from(into.msg).equals(Buffer.from(other.msg))) throw new Error("ots_merge_mismatch");
  for (const a of other.attestations) if (!into.attestations.some((x) => attestationText(x) === attestationText(a))) into.attestations.push(a);
  for (const o of other.ops) {
    const mine = into.ops.find((x) => sameOp(x.op, o.op));
    if (mine) merge(mine.stamp, o.stamp);
    else into.ops.push(o);
  }
}

const hasAttestation = (ts: Timestamp) => [...nodes(ts)].some((n) => n.attestations.length > 0);

export function isWhitelistedCalendar(uri: string): boolean {
  if (!CALENDAR_WHITELIST.test(uri)) return false;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  return u.protocol === "https:" && !u.username && !u.password && !u.port && !u.search && !u.hash && /^\/*$/.test(u.pathname) && CALENDAR_HOST.test(u.hostname);
}

/**
 * Stamp a SHA-256 digest: append a random 16-byte nonce, hash, and send that hash to every aggregator at once. Each
 * answer becomes one branch, in the order of the list. Throws when no aggregator answers, so nothing half-made is stored.
 */
export async function stamp(digest: Uint8Array, opts: OtsOptions = {}): Promise<Uint8Array> {
  if (digest.length !== DIGEST_LENGTH.sha256) throw new Error("ots_digest_length");
  const root: Timestamp = { msg: Uint8Array.from(digest), attestations: [], ops: [] };
  const nonce: Op = { kind: "append", arg: new Uint8Array(randomBytes(16)) };
  const nonced: Timestamp = { msg: applyOp(nonce, root.msg), attestations: [], ops: [] };
  const tip: Timestamp = { msg: applyOp({ kind: "sha256" }, nonced.msg), attestations: [], ops: [] };
  root.ops.push({ op: nonce, stamp: nonced });
  nonced.ops.push({ op: { kind: "sha256" }, stamp: tip });
  const answers = await Promise.allSettled((opts.calendars ?? AGGREGATORS).map((c) => submit(c, tip.msg, 2, opts)));
  for (const a of answers) if (a.status === "fulfilled") merge(tip, a.value);
  if (!hasAttestation(tip)) throw new Error("ots_no_calendar_answered");
  return serializeOts({ hashOp: "sha256", timestamp: root });
}

/**
 * Ask each pending attestation's calendar for the rest of the path, where the node under it is not already final and
 * the calendar is on the whitelist. Calendars that fail or have nothing yet leave the proof as it was. So does an answer that
 * cannot be read, or names a block which does not hold it or which the explorer cannot show now: `refused` says so, and the
 * calendar is asked again next time. `times` has the time of each block that was checked, in Unix seconds.
 */
export async function upgrade(file: OtsFile, opts: OtsOptions = {}): Promise<{ file: OtsFile; changed: boolean; refused: { calendar: string; why: string }[]; times: Map<number, number> }> {
  const blocks: Blocks = new Map(), times = new Map<number, number>(), refused: { calendar: string; why: string }[] = [];
  const asks: Promise<{ node: Timestamp; remote: Timestamp } | null>[] = [];
  const refuse = (calendar: string, e: unknown) => {
    const why = e instanceof Error ? e.message : "error";
    refused.push({ calendar, why });
    console.error("ots_path_refused", calendar, why);
    return null;
  };
  for (const { node, depth } of waitingNodes(file.timestamp)) {
    for (const att of node.attestations) {
      if (att.kind !== "pending" || !isWhitelistedCalendar(att.uri)) continue;
      asks.push(fetchTimestamp(att.uri, node.msg, opts).then(async (body) => {
        try {
          const remote = readAnswer(body, node.msg, depth);
          if (bitcoinHeight(remote) === null) return null;
          // Every one, not only those a node is judged by: a false block beside a promise would be stored unseen.
          const named = [...nodes(remote)].flatMap(({ msg, attestations }) => attestations.map((a) => ({ msg, att: a })));
          for (const { height, time } of await checkedBlocks(named, opts, blocks)) times.set(height, time);
          return { node, remote };
        } catch (e) {
          return refuse(att.uri, e);
        }
      }, (e: unknown) => (e instanceof Error && e.message === "ots_calendar_too_large" ? refuse(att.uri, e) : null)));
    }
  }
  let changed = false;
  for (const a of await Promise.allSettled(asks)) {
    if (a.status !== "fulfilled" || !a.value) continue;
    merge(a.value.node, a.value.remote);
    changed = true;
  }
  return { file, changed, refused, times };
}

async function explorerGet(url: string, accept: string, opts: OtsOptions): Promise<Response> {
  const res = await (opts.fetch ?? fetch)(url, {
    headers: { Accept: accept, "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(opts.timeoutMs ?? 5_000),
  });
  if (!res.ok) throw new Error(`ots_explorer_${res.status}`);
  return res;
}

/** Resolve each height once so all paths at that height use the same block. */
async function readBitcoinBlock(height: number, opts: OtsOptions) {
  const base = opts.explorer ?? EXPLORER;
  const hash = (await (await explorerGet(`${base}/block-height/${height}`, "plain/text", opts)).text()).trim();
  if (!/^[0-9a-f]{64}$/i.test(hash)) throw new Error("ots_explorer_bad_hash");
  const block = (await (await explorerGet(`${base}/block/${hash}`, "application/json", opts)).json()) as { id?: string; height?: number; merkle_root?: string; timestamp?: number };
  if (block.height !== height || block.id?.toLowerCase() !== hash.toLowerCase()) throw new Error("ots_explorer_wrong_block");
  if (!block.merkle_root || !/^[0-9a-f]{64}$/i.test(block.merkle_root) || !block.timestamp ||
      !Number.isSafeInteger(block.timestamp) || block.timestamp < 0 || block.timestamp > 0xffffffff) throw new Error("ots_explorer_bad_block");
  return { root: Buffer.from(block.merkle_root, "hex"), time: block.timestamp };
}

function checkRoot(msg: Uint8Array, root: Buffer) {
  const digest = reversed(msg);
  if (digest.length !== 32 || !Buffer.from(digest).equals(root)) throw new Error("ots_merkle_root_mismatch");
}

/**
 * The first block named in a proof that really holds it, with its time in Unix seconds. `times` has the ones `upgrade` just
 * read. Any other was in the proof before, so it is read here. Null while no block holds it, or none can be read.
 */
export async function confirmedBlock(file: OtsFile, times: ReadonlyMap<number, number>, opts: OtsOptions = {}): Promise<{ height: number; time: number } | null> {
  const named = [...nodes(file.timestamp)].flatMap(({ msg, attestations }) => attestations.flatMap((att) => (att.kind === "bitcoin" ? [{ msg, att }] : [])));
  const blocks: Blocks = new Map();
  // As many as four calendars could have given.
  for (const one of named.slice(0, 4 * MAX_CLAIMS)) {
    const height = one.att.height, time = times.get(height);
    if (time !== undefined) return { height, time };
    try {
      const [block] = await checkedBlocks([one], opts, blocks);
      if (block) return block;
    } catch (e) {
      console.error("ots_block_not_confirmed", height, e instanceof Error ? e.message : "error");
    }
  }
  return null;
}

type Blocks = Map<number, ReturnType<typeof readBitcoinBlock>>;

/** The height and time of each block named here. Throws when one does not hold its message. */
async function checkedBlocks(named: { msg: Uint8Array; att: Attestation }[], opts: OtsOptions, blocks: Blocks = new Map()): Promise<{ height: number; time: number }[]> {
  return Promise.all(named.flatMap(({ msg, att }) => {
    if (att.kind !== "bitcoin") return [];
    const block = blocks.get(att.height) ?? readBitcoinBlock(att.height, opts);
    blocks.set(att.height, block);
    return [block.then(({ root, time }) => {
      checkRoot(msg, root);
      return { height: att.height, time };
    })];
  }));
}

/**
 * Check every Bitcoin path, then return the named block's time in Unix seconds or null if absent.
 * Without a height, receipt verification retains the earliest verified time across paths.
 */
export async function bitcoinBlockTime(file: OtsFile, opts: OtsOptions = {}, expectedHeight?: number): Promise<number | null> {
  const found = await checkedBlocks(judgedAttestations(file.timestamp), opts);
  if (expectedHeight !== undefined) return found.find((b) => b.height === expectedHeight)?.time ?? null;
  return found.length ? Math.min(...found.map((b) => b.time)) : null;
}
