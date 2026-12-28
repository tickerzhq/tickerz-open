/**
 * Check a Tickerz print receipt (schema tickerz-receipt/2, kind print; the format: https://tickerz.com/spec) with the
 * code and the records in this repo, and refuse one that was altered.
 *
 * It is written for this repo, apart from the verifier tickerz.com runs. The two must give the same answer on every
 * check: test/receipt.test.ts holds this one to the answers tickerz.com's verifier gave, frozen in
 * test/fixtures/receipt-mints-2026-12-26.json, and Tickerz's own tests hold that verifier to the same file.
 *
 * What it reuses: the report's hash and signatures (oracle/src/lib/oracle/report.ts), the OpenTimestamps reader
 * (oracle/src/lib/ots.ts), the rule for a number as first published (oracle/src/lib/firstPublished.ts), the seals
 * mirrored in daily-proofs/ and the notary's proofs in tls-proofs/.
 *
 * Nothing around the signed report is trusted: each field must equal what the report or the seal says. A check that
 * cannot run is "skip" with its reason, never "pass".
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { firstIn, type ProofDays } from "../oracle/src/lib/firstPublished";
import { INDICES, STORE_TO_TICKER, TICKER_TO_STORE } from "../oracle/src/lib/indices/registry";
import { scaled } from "../oracle/src/lib/oracle/canonical";
import { COSIGN_PREFIX, reportHash, verifyEnvelope, verifySigned, type ReportEnvelope, type SourceRead } from "../oracle/src/lib/oracle/report";
import { bitcoinBlockTime, parseOts, pendingCalendars, type OtsOptions, type Timestamp } from "../oracle/src/lib/ots";
import { isCalendarDay, sha256Hex } from "./seal";

export const RECEIPT_SCHEMA = "tickerz-receipt/2";
/** This repo's co-signing key (cosign.yml), also in https://tickerz.com/.well-known/tickerz-signer.json. */
export const COSIGNER = "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3";

export type SealedNumber = { seal_day: string; seal_digest_sha256: string; value: number };
export type PrintReceipt = {
  schema: typeof RECEIPT_SCHEMA;
  kind: "print";
  subject: { ticker: string; period: string; cadence: string };
  value: { scaled: string; decimals: number; unit: string };
  rule: { version: number; hash: string };
  vintage: {
    status: string;
    first_recorded: SealedNumber | null;
    first_published: SealedNumber | null;
    revisions: number;
    corrects: string | null;
    finalizes: string | null;
  };
  source: { reads: SourceRead[]; run_root: string | null; recount: string | null; tls?: unknown };
  proof: { envelope: ReportEnvelope };
  anchors: {
    seal: { day: string; digest_sha256: string; canonical_json: string; ots_proof_base64: string | null; bitcoin_height: number | null } | null;
    factory_close: unknown;
  };
};

export type Check = { id: string; status: "pass" | "fail" | "skip"; detail: string };
/** `ok`: no check failed and the publisher's signature checks. `anchored`: only confirmReceipt sets it. */
export type Verdict = { ok: boolean; anchored: boolean; checks: Check[] };
export type ReceiptOptions = {
  /** Recount keys whose co-signature counts. */
  cosigners?: readonly string[];
  /** The rule hash you expect for this index, from a copy you trust. */
  ruleHash?: string;
  /** The day of the first seal that holds each period of this index (mirrorProofDays). */
  proofDays?: ProofDays | null;
  /** The digest of each mirrored seal by its day (mirrorDigests). Without it a seal is compared only with itself. */
  sealDigests?: ReadonlyMap<string, string>;
  /** The folder of the notary's proofs. */
  tlsDir?: string;
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HEX64 = /^[0-9a-f]{64}$/;
const STATUSES = ["provisional", "final", "corrected", "counted", "forecast"];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const textOrNull = (v: unknown) => v === null || typeof v === "string";
const intOrNull = (v: unknown) => v === null || Number.isInteger(v);
const isSealed = (v: unknown) => isObj(v) && isText(v.seal_day) && typeof v.seal_digest_sha256 === "string" && typeof v.value === "number";

/** Equal as JSON, whatever order the keys come in. Nesting too deep to read is not equal. */
function sameJson(a: unknown, b: unknown): boolean {
  const sort = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sort) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v;
  return safe(() => JSON.stringify(sort(a)) === JSON.stringify(sort(b))) === true;
}

/** The first part that is missing or malformed, or null. Nothing else is read before this passes. */
export function shapeProblem(r: unknown): string | null {
  if (!isObj(r)) return "the receipt";
  if (r.schema !== RECEIPT_SCHEMA) return `schema (this reads ${RECEIPT_SCHEMA})`;
  if (r.kind !== "print") return "kind (this reads print receipts)";
  const { subject: s, value: v, rule, vintage: vin, source: src, proof, anchors: a } = r;
  if (!isObj(s) || !isText(s.ticker) || !isText(s.period) || !isText(s.cadence)) return "subject";
  if (!isObj(v) || typeof v.scaled !== "string" || !/^-?\d{1,19}$/.test(v.scaled) || typeof v.unit !== "string") return "value";
  if (!Number.isInteger(v.decimals) || (v.decimals as number) < 0 || (v.decimals as number) > 18) return "value.decimals";
  if (!isObj(rule) || !Number.isInteger(rule.version) || typeof rule.hash !== "string" || !HEX64.test(rule.hash)) return "rule";
  if (!isObj(vin) || !STATUSES.includes(vin.status as string) || !Number.isInteger(vin.revisions) || (vin.revisions as number) < 0) return "vintage";
  if (!textOrNull(vin.corrects) || !textOrNull(vin.finalizes)) return "vintage";
  if (vin.first_published !== null && !isSealed(vin.first_published)) return "vintage.first_published";
  if (vin.first_recorded !== null && !isSealed(vin.first_recorded)) return "vintage.first_recorded";
  if (!isObj(src) || !Array.isArray(src.reads) || !textOrNull(src.run_root) || !textOrNull(src.recount)) return "source";
  if (!src.reads.every((x) => isObj(x) && isText(x.provider) && typeof x.snapshot_sha256 === "string")) return "source.reads";
  if (src.tls !== undefined && !isObj(src.tls)) return "source.tls";
  const env = isObj(proof) ? proof.envelope : null;
  if (!isObj(env) || !isObj(env.report) || typeof env.hash !== "string" || !isObj(env.signature) || !Array.isArray(env.cosignatures)) return "proof.envelope";
  if (env.signature_pq !== undefined && !isObj(env.signature_pq)) return "proof.envelope.signature_pq";
  if (!env.cosignatures.every((c) => isObj(c) && typeof c.by === "string" && typeof c.signature === "string")) return "proof.envelope.cosignatures";
  if (!Array.isArray(env.report.sources) || !env.report.sources.every((x) => isObj(x) && typeof x.snapshot_sha256 === "string")) return "proof.envelope.report.sources";
  if (!isObj(a)) return "anchors";
  const { seal, factory_close: fc } = a;
  if (seal !== null && (!isObj(seal) || !isText(seal.day) || typeof seal.digest_sha256 !== "string" || typeof seal.canonical_json !== "string" || !textOrNull(seal.ots_proof_base64) || !intOrNull(seal.bitcoin_height))) return "anchors.seal";
  if (fc !== null && (!isObj(fc) || typeof fc.digest_sha256 !== "string" || !textOrNull(fc.opentimestamps) || !intOrNull(fc.bitcoin_height))) return "anchors.factory_close";
  return null;
}

/** The public ticker a seal row's ticker means: some indexes are sealed under a storage key, and the bare ticker there is a retired index. */
function sealedAs(ticker: string): string {
  const t = ticker.toUpperCase();
  return TICKER_TO_STORE.has(t) ? `${t}.RETIRED` : (STORE_TO_TICKER.get(t) ?? t);
}

/** A function that throws on malformed input is a failed check, not a crash. */
function safe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}

type Row = Obj & { ticker: string; period: string };
const rowsOf = (text: string): { day: unknown; since: unknown; rows: Row[] } => {
  const doc = safe(() => JSON.parse(text) as unknown);
  if (!isObj(doc)) return { day: undefined, since: undefined, rows: [] };
  const rows = Array.isArray(doc.rows) ? doc.rows.filter((x): x is Row => isObj(x) && typeof x.ticker === "string" && typeof x.period === "string") : [];
  return { day: doc.day, since: doc.since, rows };
};

/** The Bitcoin blocks a proof names. A node counts by its last attestation, as the OpenTimestamps client reads it. */
function blocksNamed(t: Timestamp, out = new Set<number>()): Set<number> {
  const last = t.attestations.at(-1);
  if (last?.kind === "bitcoin") out.add(last.height);
  for (const { stamp } of t.ops) blocksNamed(stamp, out);
  return out;
}

const readOts = (base64: string) => parseOts(Uint8Array.from(Buffer.from(base64, "base64")));

/**
 * The day of the first seal that holds each period of an index, from the seals mirrored in daily-proofs/, up to
 * `through`. Null when the mirror cannot show it: a day is missing, a file is not its digest, or it does not start at
 * the first seal.
 */
export function mirrorProofDays(ticker: string, through: string, dir = path.join(ROOT, "daily-proofs")): ProofDays | null {
  const days = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).filter((d) => d <= through).sort() : [];
  if (days.at(-1) !== through) return null;
  const out = new Map<string, string>();
  for (const [i, day] of days.entries()) {
    const file = safe(() => JSON.parse(readFileSync(path.join(dir, `${day}.json`), "utf8")) as Obj);
    if (typeof file?.canonical_json !== "string" || sha256Hex(file.canonical_json) !== file.digest_sha256) return null;
    const seal = rowsOf(file.canonical_json);
    const next = i ? new Date(Date.parse(`${days[i - 1]}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : day;
    if (seal.day !== day || day !== next || (i === 0 && seal.since !== null)) return null;
    for (const r of seal.rows) if (sealedAs(r.ticker) === ticker && !out.has(r.period)) out.set(r.period, day);
  }
  return out;
}

/** The digest of every seal mirrored in daily-proofs/, by day. A file whose text is not its digest holds "". */
export function mirrorDigests(dir = path.join(ROOT, "daily-proofs")): ReadonlyMap<string, string> {
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort() : [];
  return new Map(files.map((f) => {
    const seal = safe(() => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as Obj);
    const good = typeof seal?.canonical_json === "string" && sha256Hex(seal.canonical_json) === seal.digest_sha256;
    return [f.slice(0, 10), good ? String(seal.digest_sha256) : ""];
  }));
}

/** Every check that needs no network. Never throws, whatever the receipt holds. */
export function verifyReceipt(input: unknown, opts: ReceiptOptions = {}): Verdict {
  const checks: Check[] = [];
  const add = (id: string, status: Check["status"], detail: string) => void checks.push({ id, status, detail });
  const test = (id: string, ok: boolean, yes: string, no: string) => add(id, ok ? "pass" : "fail", ok ? yes : no);
  const verdict = (): Verdict => ({ ok: checks.every((c) => c.status !== "fail") && checks.some((c) => c.id === "signature" && c.status === "pass"), anchored: false, checks });

  const bad = shapeProblem(input);
  test("shape", !bad, "every part of a print receipt is there", `${bad} is missing or malformed`);
  if (bad) return verdict();
  const r = input as PrintReceipt;
  const { vintage: vin } = r;

  // The signed report.
  const env = r.proof.envelope;
  const rep = env.report;
  const hashOk = safe(() => reportHash(rep) === env.hash) === true;
  test("report_hash", hashOk, "the report hashes to its stated SHA-256", "the report does not hash to its stated SHA-256");
  const sig = hashOk ? verifyEnvelope(env, { cosigners: opts.cosigners }) : { ok: false, reason: "hash_mismatch", cosigned: [], pq: undefined };
  test("signature", sig.ok, "the Tickerz publisher key signed the report (Ed25519)", `refused: ${sig.reason}`);
  add("pq_signature", sig.pq === "verified" ? "pass" : "skip", sig.pq === "verified" ? "the publisher's ML-DSA-65 key signed it too" : "no ML-DSA-65 signature was checked");
  // A co-signature is over the provisional report's hash, which a final report names in `finalizes`.
  if (sig.ok && env.cosignatures.some((c) => !verifySigned(rep.finalizes ?? env.hash, c, COSIGN_PREFIX))) add("cosignatures", "fail", "a co-signature on the report is not valid");
  else add("cosignatures", sig.cosigned.length ? "pass" : "skip", sig.cosigned.length ? `co-signed by the public recount key ${sig.cosigned.join(", ")}` : "no valid co-signature by a known recount key");

  // The receipt's own fields are claims until they equal the signed report's.
  const same = rep.ticker === r.subject.ticker && rep.period === r.subject.period && rep.cadence === r.subject.cadence &&
    rep.value === r.value.scaled && rep.decimals === r.value.decimals && rep.unit === r.value.unit &&
    rep.rule?.hash === r.rule.hash && rep.rule?.version === r.rule.version &&
    rep.status === vin.status && rep.corrects === vin.corrects && rep.finalizes === vin.finalizes;
  test("fields_match", same, "the number, unit, period, rule and status are the signed ones", "a field is not what the signed report says");
  // A report signs no run root and no recount query, so either one would be an unsigned claim.
  test("sources_match", sameJson(rep.sources, r.source.reads) && r.source.run_root === null && r.source.recount === null, "the source reads and their hashes are the signed ones", "the source reads are not the signed ones, or the receipt adds a claim nobody signed");
  if (r.source.tls === undefined) add("source_tls", "skip", "no TLS proof of the source on this receipt");
  else {
    const no = same ? tlsProblem(r, opts.tlsDir ?? path.join(ROOT, "tls-proofs")) : "a field is not the signed report's, so the TLS proof is not compared";
    if (no === STALE) add("source_tls", "skip", no);
    else test("source_tls", !no, "the TLS proof is the one this repo's notary made for this number", no ?? "");
  }
  if (hashOk) add("snapshots", "skip", "the raw source responses are not in the receipt, only their hashes");
  if (opts.ruleHash) test("rule_hash", opts.ruleHash === r.rule.hash, "the rule hash is the one you gave", "the rule hash is not the one you gave");
  else add("rule_hash", "skip", "no rule hash was given to compare");

  // The daily seal.
  const seal = r.anchors.seal;
  const fr = vin.first_recorded;
  let recorded = false;
  let unmirrored = false;
  const testRecorded = (ok: boolean, no: string) => {
    recorded = ok;
    if (ok && unmirrored) add("first_recorded", "skip", "the number first recorded is the one in this seal, but nothing here shows Tickerz made the seal");
    else test("first_recorded", ok, "the number first recorded is the one in this seal, never revised", no);
  };
  if (!seal) {
    add("anchor", "skip", "no daily seal on this receipt");
    if (fr) testRecorded(false, "the receipt says a number was first recorded but holds no seal to show it");
  } else {
    const digestOk = HEX64.test(seal.digest_sha256) && sha256Hex(seal.canonical_json) === seal.digest_sha256;
    test("seal_digest", digestOk, "the seal hashes to its digest", "the seal does not hash to its digest");
    const text = rowsOf(seal.canonical_json);
    // A seal carries no signature, so its digest alone does not show Tickerz made it. The mirror does.
    if (opts.sealDigests) {
      const day = typeof text.day === "string" && isCalendarDay(text.day) ? text.day : "";
      const newest = [...opts.sealDigests.keys()].at(-1) ?? "";
      // Only a day between the mirror's newest and today can be a real seal this copy does not hold yet.
      unmirrored = seal.day === day && day > newest && day <= new Date().toISOString().slice(0, 10);
      if (unmirrored) add("seal_mirrored", "skip", "this copy of the repo has no seal that new, so nothing here shows Tickerz made it: pull the newest and check again");
      else test("seal_mirrored", seal.day === day && opts.sealDigests.get(day) === seal.digest_sha256, "the seal is the one in daily-proofs/", "the seal is not the one in daily-proofs/ for its day");
    }
    const row = text.rows.find((x) => sealedAs(x.ticker) === r.subject.ticker.toUpperCase() && x.period === r.subject.period);
    if (!digestOk || !row) add("seal_entry", "fail", digestOk ? "the seal has no row for this index and period" : "the seal is not its digest, so its rows show nothing");
    else {
      if (typeof row.value === "number" && same) {
        // The seal holds the full level, the report the level rounded to the rule's decimals.
        const level = row.value;
        const equal = safe(() => scaled(level, r.value.decimals)) === r.value.scaled;
        add("seal_entry", equal ? "pass" : "skip", equal ? "the seal holds this number" : "the seal holds another number for this period: a revision");
        if (fr) testRecorded(fr.seal_day === text.day && seal.day === text.day && fr.seal_digest_sha256 === seal.digest_sha256 && fr.value === level && row.revisions === 0, "the number first recorded is not the seal's, or the seal says it was revised");
      } else {
        add("seal_entry", "skip", "no value to compare with the seal's row");
        if (fr) testRecorded(false, "the number first recorded cannot be compared with the seal");
      }
      test("revisions", row.revisions === vin.revisions, "the number of revisions is the seal's", "the number of revisions is not the seal's");
    }
    checkStamp(seal, add);
  }

  // The number as first published: the one first recorded, for a period recorded as it came out.
  const fp = vin.first_published;
  if (fp) {
    const def = INDICES.find((d) => d.ticker === r.subject.ticker);
    const days = opts.proofDays;
    if (!recorded || !sameJson(fp, fr)) add("first_published", "fail", "the number as first published is not the number first recorded");
    else if (!days || !def) add("first_published", "skip", "the seals before this one were not read, so nothing shows the period was recorded as it came out");
    else test("first_published", days.get(r.subject.period) === fp.seal_day && firstIn(def, days, null)(r.subject.period, fp.seal_day, false), "by every seal up to this one, the period was recorded as it came out", "by the earlier seals, the period was loaded as history or recorded late");
  }

  const chain = (vin.status === "corrected" ? HEX64.test(vin.corrects ?? "") : vin.corrects === null) && (vin.status === "final" ? HEX64.test(vin.finalizes ?? "") : vin.finalizes === null);
  test("vintage", chain && vin.status !== "forecast" && vin.status !== "counted", `status ${vin.status} agrees with its report hashes`, "the status and the report it finalizes or corrects do not agree");
  return verdict();
}

/** The proof must start from the seal's digest and name the block the receipt names. The block itself is read by confirmReceipt. */
function checkStamp(seal: NonNullable<PrintReceipt["anchors"]["seal"]>, add: (id: string, s: Check["status"], d: string) => void) {
  const say = (s: Check["status"], d: string) => add("bitcoin_stamp", s, d);
  if (!seal.ots_proof_base64) return say("skip", "no OpenTimestamps proof on this receipt");
  const base64 = seal.ots_proof_base64;
  const file = safe(() => readOts(base64));
  if (!file) return say("fail", "the OpenTimestamps proof cannot be read");
  if (Buffer.from(file.timestamp.msg).toString("hex") !== seal.digest_sha256) return say("fail", "the OpenTimestamps proof is for another digest");
  const blocks = [...blocksNamed(file.timestamp)].sort((a, b) => a - b);
  if (seal.bitcoin_height !== null && !blocks.includes(seal.bitcoin_height)) return say("fail", `the receipt names Bitcoin block ${seal.bitcoin_height} and the proof does not`);
  if (blocks.length) return say("skip", `the proof names Bitcoin block ${blocks.join(" and ")}, which was not read`);
  say("skip", pendingCalendars(file.timestamp).length ? "the proof waits for a Bitcoin block" : "the proof names no Bitcoin block");
}

const STALE = "this copy of the repo has no TLS proof for that period: pull the newest and check again";
/** Why a TLS proof is refused, STALE when it cannot be compared, or null. This repo made the proof, so it must be the file in tls-proofs/ and hold the receipt's number. */
function tlsProblem(r: PrintReceipt, dir: string): string | null {
  const { ticker, period } = r.subject;
  const name = `${ticker}/${period}.json`;
  if (!/^[A-Z0-9]+\/\d{4}-\d{2}-\d{2}\.json$/.test(name) || !existsSync(path.join(dir, ticker))) return `this repo's notary makes no TLS proof for $${ticker}`;
  if (!existsSync(path.join(dir, name))) return STALE;
  const mine = safe(() => JSON.parse(readFileSync(path.join(dir, name), "utf8")) as { statement: { value: string } });
  if (!mine || !sameJson(mine, r.source.tls)) return `the TLS proof is not the one in tls-proofs/${name}`;
  const m = /^(-?\d+)(?:\.(\d+))?$/.exec(mine.statement.value);
  const places = (m?.[2] ?? "").replace(/0+$/, "");
  const d = r.value.decimals;
  if (!m || places.length > d || BigInt(`${m[1]}${places.padEnd(d, "0")}`) !== BigInt(r.value.scaled)) return `the source sent ${mine.statement.value}, not this number`;
  return null;
}

/** verifyReceipt, then the one online step: each Bitcoin block the proof names is read from a public explorer and its Merkle root compared. */
export async function confirmReceipt(input: unknown, opts: ReceiptOptions = {}, ots: OtsOptions = {}): Promise<Verdict> {
  const v = verifyReceipt(input, opts);
  const stamp = v.checks.find((c) => c.id === "bitcoin_stamp");
  const base64 = stamp && stamp.status !== "fail" ? (input as PrintReceipt).anchors.seal?.ots_proof_base64 : null;
  if (!stamp || !base64) return v;
  try {
    const at = await bitcoinBlockTime(readOts(base64), ots);
    if (at == null) return v;
    stamp.status = "pass";
    stamp.detail = `a Bitcoin block timed ${new Date(at * 1000).toISOString()} holds the seal's digest`;
  } catch (e) {
    // Only a block that was read can refuse the proof. An explorer that does not answer shows nothing either way.
    const reason = e instanceof Error ? e.message : "no answer";
    const refused = reason === "ots_merkle_root_mismatch";
    stamp.status = refused ? "fail" : "skip";
    stamp.detail = refused ? "the Bitcoin block does not hold the seal's digest" : `the Bitcoin block could not be read (${reason})`;
  }
  const pass = (id: string) => v.checks.some((c) => c.id === id && c.status === "pass");
  const ok = v.ok && stamp.status !== "fail";
  return { ok, checks: v.checks, anchored: ok && pass("bitcoin_stamp") && pass("seal_digest") && pass("seal_entry") };
}
