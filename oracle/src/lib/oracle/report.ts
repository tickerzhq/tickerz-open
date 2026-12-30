/**
 * The signed report: one canonical JSON document per print, signed by the Tickerz publisher. It is what the Solana
 * feed's report_hash points at, what /api/indices/{ticker}/report serves, and what the public recount co-signs.
 *
 * Signature (Ed25519, the publisher's Solana key, SOLANA_PUBLISHER in keys.ts):
 *   message   = "tickerz-report-v1:" (18 ASCII bytes) followed by the 32 bytes of sha256(canonical JSON of the report)
 *   signature = Ed25519(message), base58 in the envelope
 * A co-signature uses "tickerz-cosign-v1:" in place of the prefix. The prefixes keep a report signature apart from a
 * Solana transaction signature by the same key: a transaction message never starts with these bytes.
 *
 * Ed25519 is what Solana verifies natively (the Ed25519 program), so the relay design (anyone carries a signed report
 * on chain) can follow without a new key. EVM contracts verify secp256k1; an EIP-712 signature (evm.ts) is added to
 * the envelope once a secp256k1 key sits in a managed key service (a founder ask: it costs money).
 */
import { createHash } from "node:crypto";
import { edVerify } from "../ed25519";
import { base58Decode, base58Encode, keypairFromSecret, signBytes } from "../solanaTx";
import { canonicalJson, sha256Bytes } from "./canonical";
import { b64decode, b64encode, pqKeysFromSeed, pqSign, pqVerify, PQ_PUBLISHER_FINGERPRINTS, PQ_SCHEME, PQ_SEED_ENV, type PqSigned } from "./pq";
import { SOLANA_PUBLISHER } from "./keys";
import { checkParts, type Parts } from "./parts";
import type { Cadence, PrintStatus } from "./solanaFeed";

/** How long a provisional print stays open to the recount before it can be final, by cadence. */
export const DISPUTE_WINDOW_MS: Record<Cadence, number> = { hour: 2 * 3600e3, day: 24 * 3600e3, week: 24 * 3600e3, month: 24 * 3600e3 };

export const REPORT_PREFIX = "tickerz-report-v1:";
export const COSIGN_PREFIX = "tickerz-cosign-v1:";
export { CLOSED_PUBLISHERS, FIRST_PUBLISHER, RENEWALS, SOLANA_PUBLISHER, type ClosedKey, type Renewal } from "./keys";

export type SourceRead = {
  /** Who served the read: "alchemy", "solana-public", "helius", "bls-api", "bls-flat-file", "dol-ar539". Never a URL (it can hold a key). */
  provider: string;
  /** The value this provider's read gave, scaled like the report's value. */
  value: string;
  /** sha256 of the raw response bytes as stored in source_snapshots. */
  snapshot_sha256: string;
  fetched_at: string;
  /**
   * The rows this read's value was summed from, when it is a sum over a few named rows (parts.ts; since Dec 24 2026,
   * $LAYOFFS: the 53 jurisdictions). Absent on every report signed before it and on a read that is not such a sum.
   */
  parts?: Parts;
};

export type Report = {
  schema: "tickerz-report/1";
  /** "index" for a Tickerz index, "launch" for a ticker launched through Ticker it. */
  kind: "index" | "launch";
  ticker: string;
  period: string;
  period_start: number;
  cadence: Cadence;
  /** The value as a scaled integer: value / 10^decimals in `unit`. */
  value: string;
  decimals: number;
  unit: string;
  status: PrintStatus;
  /** For a correction: the report hash it replaces. Null otherwise. */
  corrects: string | null;
  /** For a final report: the hash of the provisional report it finalizes, which the recount co-signed. Null otherwise. */
  finalizes: string | null;
  rule: { version: number; hash: string };
  settleable: boolean;
  sources: SourceRead[];
  /**
   * "two_providers" (two reads agreed), "official" (one official publisher, e.g. the BLS), "record" (the number as
   * Tickerz first published it, from the daily seal that holds it: what was published and when, not a new read).
   */
  agreement: "two_providers" | "official" | "record";
  published_at: string;
  publisher: string;
};

export type Signed = { by: string; signature: string };
/**
 * `signature_pq` (since Dec 8 2026, pq.ts): the publisher's ML-DSA-65 signature over the same message as `signature`.
 * Absent on reports signed before it and on runs without ORACLE_MLDSA_SEED; such reports verify on Ed25519 alone.
 */
export type ReportEnvelope = {
  report: Report; hash: string; signature: Signed; cosignatures: Signed[]; signature_pq?: PqSigned;
  /** On a final report, when the provisional one it finalizes was published. Not signed: recountIsOf checks it by hash. */
  provisional_at?: string;
  /** On a final report, the recount's signature on this very report, once it has given one (cosign.ts cosignFinal). */
  final_cosignature?: Signed;
};

export const reportBytes = (r: Report) => Buffer.from(canonicalJson(r), "utf8");
export const reportHash = (r: Report) => sha256Bytes(reportBytes(r)).toString("hex");

/** recountIsOf in words. Every page and file that says how to check a recount says this too (recountTie.test.ts). */
export const RECOUNT_STEP = "On a final report, check that the recount signed this number: set status to provisional, finalizes to null and published_at to the envelope's provisional_at. The sha256 of that canonical JSON must equal finalizes.";
/** The recount's signature on the final report, in words. Said wherever RECOUNT_STEP is. */
export const FINAL_STEP = "From Dec 30 2026 the recount also signs the final report's own hash, once a number it co-signed is final: one final report for each index and period. That signature is final_cosignature in the envelope, over tickerz-cosign-v1: and the 32 bytes of the report's hash.";
/** Where each signature is logged. Said wherever RECOUNT_STEP is, and on /trust. */
export const SIGNATURE_LOG = "https://github.com/tickerzhq/tickerz-open/tree/main/signatures";
export const LOG_STEP = `The date in a report is the signer's own word. The signature log at ${SIGNATURE_LOG} shows by when each Ed25519 signature existed: look for the report's hash there. A file is added after each recount and stamped in Bitcoin. The first is from Dec 30 2026 and holds the signatures made before it.`;

/**
 * Whether a co-signature on this envelope is over this number. The recount signs the provisional report, and a final
 * report only names that one's hash, so anyone with the publisher's key could name a hash the recount signed for another
 * number. A final report is its provisional one with three fields changed (print.ts decideFinal), so with the time the
 * provisional was published it can be written again and hashed. Without that time the answer is no.
 */
export function recountIsOf(env: Pick<ReportEnvelope, "report" | "provisional_at">): boolean {
  if (env.report.finalizes == null) return true;
  if (typeof env.provisional_at !== "string") return false;
  return reportHash({ ...env.report, status: "provisional", finalizes: null, published_at: env.provisional_at }) === env.report.finalizes;
}

export function signingMessage(hashHex: string, prefix: string = REPORT_PREFIX): Uint8Array {
  if (!/^[0-9a-f]{64}$/.test(hashHex)) throw new Error("bad_hash");
  return Buffer.concat([Buffer.from(prefix, "ascii"), Buffer.from(hashHex, "hex")]);
}

/** Checks a report's fields before anything signs it. Throws a short reason. */
export function checkReport(r: Report): void {
  if (r.schema !== "tickerz-report/1") throw new Error("bad_schema");
  if (!/^[A-Z0-9.]{2,20}$/.test(r.ticker)) throw new Error("bad_ticker");
  if (!/^-?\d{1,19}$/.test(r.value)) throw new Error("bad_value");
  const v = BigInt(r.value);
  if (v > 2n ** 63n - 1n || v < -(2n ** 63n)) throw new Error("value_out_of_range");
  if (!Number.isInteger(r.decimals) || r.decimals < 0 || r.decimals > 12) throw new Error("bad_decimals");
  if (!Number.isSafeInteger(r.period_start)) throw new Error("bad_period_start");
  if (!["hour", "day", "week", "month"].includes(r.cadence)) throw new Error("bad_cadence");
  if (r.status === "corrected" ? !/^[0-9a-f]{64}$/.test(r.corrects ?? "") : r.corrects !== null) throw new Error("bad_corrects");
  if (r.status === "final" ? !/^[0-9a-f]{64}$/.test(r.finalizes ?? "") : r.finalizes !== null) throw new Error("bad_finalizes");
  if (!/^[0-9a-f]{64}$/.test(r.rule.hash)) throw new Error("bad_rule_hash");
  if (r.agreement === "two_providers") {
    const providers = new Set(r.sources.map((s) => s.provider));
    if (providers.size < 2) throw new Error("two_providers_needs_two");
    if (r.sources.some((s) => s.value !== r.value)) throw new Error("sources_disagree");
  }
  if (r.sources.length === 0) throw new Error("no_sources");
  for (const s of r.sources) if (!/^[0-9a-f]{64}$/.test(s.snapshot_sha256)) throw new Error("bad_snapshot_hash");
  // Rows a read carries must be the rows of its value: sorted, hashed, and adding up to it.
  for (const s of r.sources) if ("parts" in s) checkParts(s.parts as Parts, s.value);
}

/** sha256 of a public key's bytes, hex: the fingerprint PQ_PUBLISHER_FINGERPRINTS pins. */
export const pqFingerprint = (publicKey: Uint8Array) => createHash("sha256").update(publicKey).digest("hex");

const noted = new Set<string>();
function noteOnce(line: string) {
  if (noted.has(line)) return;
  noted.add(line);
  console.info(line);
}

/**
 * The ML-DSA-65 signature for a report hash, or null with one log line a process saying why (no seed, a seed that is
 * not base64 of 32 bytes, or a key whose fingerprint is not pinned). Never throws: a run without a post-quantum key
 * signs Ed25519 only, as every report did before Dec 8 2026. The seed is never logged.
 */
export function pqSignature(hash: string, seed: string | undefined, fingerprints: readonly string[] = PQ_PUBLISHER_FINGERPRINTS): PqSigned | null {
  if (!seed) {
    noteOnce(`oracle_pq_off: ${PQ_SEED_ENV} is not set; signing Ed25519 only`);
    return null;
  }
  try {
    const keys = pqKeysFromSeed(seed);
    const fp = pqFingerprint(keys.publicKey);
    if (!fingerprints.includes(fp)) {
      noteOnce(`oracle_pq_key_not_published: key ${fp} is not in PQ_PUBLISHER_FINGERPRINTS; signing Ed25519 only`);
      return null;
    }
    return { scheme: PQ_SCHEME, public_key: b64encode(keys.publicKey), signature: b64encode(pqSign(signingMessage(hash), keys.secretKey)) };
  } catch (e) {
    noteOnce(`oracle_pq_failed: ${e instanceof Error ? e.message.slice(0, 80) : "error"}; signing Ed25519 only`);
    return null;
  }
}

/**
 * Signs a report with a Solana secret (the publisher's in production, a test key in tests), and with the publisher's
 * ML-DSA-65 key when ORACLE_MLDSA_SEED is set (`opts.pqSeed` in tests; null turns it off). Co-signatures stay Ed25519.
 */
export function signReport(r: Report, secret: string, prefix: string = REPORT_PREFIX, opts: { pqSeed?: string | null; pqFingerprints?: readonly string[] } = {}): ReportEnvelope {
  checkReport(r);
  const kp = keypairFromSecret(secret);
  if (prefix === REPORT_PREFIX && kp.address !== r.publisher) throw new Error("publisher_mismatch");
  const hash = reportHash(r);
  const env: ReportEnvelope = { report: r, hash, signature: { by: kp.address, signature: base58Encode(signBytes(kp.privateKey, signingMessage(hash, prefix))) }, cosignatures: [] };
  if (prefix === REPORT_PREFIX && opts.pqSeed !== null) {
    // An explicit pqSeed (the caller's injected env) wins, even when undefined; only without one is process.env read.
    const pq = pqSignature(hash, "pqSeed" in opts ? opts.pqSeed : process.env[PQ_SEED_ENV], opts.pqFingerprints);
    if (pq) env.signature_pq = pq;
  }
  return env;
}

/**
 * Checks an envelope's ML-DSA-65 signature: "absent" when it has none (a report from before Dec 8 2026, or a run
 * without the key), "verified" when the key's fingerprint is pinned and the signature is over the report's message,
 * otherwise the reason it fails. Never throws.
 */
export function verifyPq(env: Pick<ReportEnvelope, "hash" | "signature_pq">, fingerprints: readonly string[] = PQ_PUBLISHER_FINGERPRINTS): "absent" | "verified" | "unknown_pq_key" | "bad_pq_signature" {
  const pq = env.signature_pq;
  if (pq == null) return "absent";
  try {
    if (pq.scheme !== PQ_SCHEME) return "bad_pq_signature";
    const pub = b64decode(pq.public_key);
    if (!fingerprints.includes(pqFingerprint(pub))) return "unknown_pq_key";
    return pqVerify(b64decode(pq.signature), signingMessage(env.hash), pub) ? "verified" : "bad_pq_signature";
  } catch {
    return "bad_pq_signature";
  }
}

/** A co-signature over a report hash: the public recount's key says it counted the same value. */
export function cosign(hash: string, secret: string): Signed {
  const kp = keypairFromSecret(secret);
  return { by: kp.address, signature: base58Encode(signBytes(kp.privateKey, signingMessage(hash, COSIGN_PREFIX))) };
}

/** Whether `sig` is `by`'s Ed25519 signature over the report hash with this prefix. Never throws. */
export function verifySigned(hash: string, sig: Signed, prefix: string = REPORT_PREFIX): boolean {
  try {
    return edVerify(base58Decode(sig.signature), signingMessage(hash, prefix), base58Decode(sig.by));
  } catch {
    return false;
  }
}

/**
 * Everything a reader checks on an envelope: the hash is the report's, the publisher signed it, and each co-signature
 * is valid and from a known recount key. Co-signatures are over the provisional report's hash: on a final report,
 * that is `finalizes`, and `cosigned` is empty unless that report is shown to be this number (recountIsOf).
 * `final_cosigned` is the recount key that signed the final report itself, left out while none has.
 */
export function verifyEnvelope(
  env: ReportEnvelope,
  opts: { publisher?: string; cosigners?: readonly string[]; pqFingerprints?: readonly string[]; requirePq?: boolean } = {},
): { ok: boolean; reason?: string; cosigned: string[]; final_cosigned?: string; pq?: "absent" | "verified" } {
  const publisher = opts.publisher ?? SOLANA_PUBLISHER;
  if (reportHash(env.report) !== env.hash) return { ok: false, reason: "hash_mismatch", cosigned: [] };
  if (env.signature.by !== publisher || env.report.publisher !== publisher) return { ok: false, reason: "not_the_publisher", cosigned: [] };
  if (!verifySigned(env.hash, env.signature)) return { ok: false, reason: "bad_signature", cosigned: [] };
  // Both signatures, when the report carries both: a post-quantum signature that is there must be valid.
  const pq = verifyPq(env, opts.pqFingerprints);
  if (pq !== "absent" && pq !== "verified") return { ok: false, reason: pq, cosigned: [] };
  if (opts.requirePq && pq === "absent") return { ok: false, reason: "no_pq_signature", cosigned: [] };
  const known = new Set(opts.cosigners ?? []);
  const target = env.report.finalizes ?? env.hash;
  const cosigned = !recountIsOf(env) ? [] : env.cosignatures.filter((c) => known.has(c.by) && verifySigned(target, c, COSIGN_PREFIX)).map((c) => c.by);
  const fin = env.report.status === "final" ? env.final_cosignature : undefined;
  const signed = fin && known.has(fin.by) && verifySigned(env.hash, fin, COSIGN_PREFIX) ? { final_cosigned: fin.by } : {};
  return { ok: true, cosigned, ...signed, pq };
}
