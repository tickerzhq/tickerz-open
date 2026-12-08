/**
 * The second signature on a signed report: ML-DSA-65 (FIPS 204, NIST security category 3), beside the Ed25519 one.
 *
 * Why two: Ed25519 is what Solana checks on chain and what every report has carried since Oct 7 2026; a large enough
 * quantum computer could forge it (NIST IR 8547, Oct 2026: EdDSA deprecated after 2030, disallowed after 2035).
 * ML-DSA-65 is a post-quantum signature. Both sign the same bytes: ascii("tickerz-report-v1:") followed by the 32 bytes
 * of sha256(canonical JSON of the report). The report and its hash do not change; the envelope gains `signature_pq`.
 * A hybrid, not a swap: a forger has to break both, and a flaw found in one scheme (Anthropic's Nov 30 2026 lattice
 * papers lowered long-term confidence in structured lattices) leaves the other standing.
 *
 * The library is @noble/post-quantum (pinned, pure TypeScript, no Node imports), so the browser check on /signed and
 * the server share this file. Its README (0.7.1) says it was self-audited at 0.6.1 in Apr 2026 and has no independent
 * audit yet; Ed25519 stays the signature a contract relies on until that changes.
 *
 * The secret is a 32 byte seed (FIPS 204 keygen input xi), base64, in ORACLE_MLDSA_SEED (Vercel production, sensitive;
 * set Dec 7 2026). The public key is derived from it at run time and carried in each envelope; the sha256 fingerprints
 * of the keys the publisher may sign with are pinned in PQ_PUBLISHER_FINGERPRINTS and published in
 * /.well-known/tickerz-signer.json. A seed whose key is not pinned signs nothing post-quantum: a reader can always tie
 * a report's key to the published fingerprint. The seed is never logged.
 */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

export const PQ_SCHEME = "ml-dsa-65" as const;

/** The environment variable that holds the publisher's ML-DSA-65 seed (base64 of 32 bytes). Never in git or a log. */
export const PQ_SEED_ENV = "ORACLE_MLDSA_SEED";

/** sha256 of the publisher's ML-DSA-65 public key bytes (1,952 bytes), hex: the oracle report key made Dec 7 2026. */
export const PQ_PUBLISHER_FINGERPRINTS: readonly string[] = ["d3d457fcf7cd83ed13a9654de4ea05c77ba78651b603b568675c54429c0c563f"];

/** A post-quantum signature in an envelope: the public key and the signature, both base64. */
export type PqSigned = { scheme: typeof PQ_SCHEME; public_key: string; signature: string };

export const PQ_PUBLIC_KEY_BYTES = 1952;
export const PQ_SIGNATURE_BYTES = 3309;

export function b64encode(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function b64decode(text: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) throw new Error("not_base64");
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function seedBytes(seedB64: string): Uint8Array {
  let out: Uint8Array;
  try {
    out = b64decode(seedB64.trim());
  } catch {
    throw new Error("bad_pq_seed");
  }
  if (out.length !== 32) throw new Error("bad_pq_seed");
  return out;
}

const cache = new Map<string, { publicKey: Uint8Array; secretKey: Uint8Array }>();

/** The key pair a seed makes (FIPS 204 ML-DSA.KeyGen_internal). Throws bad_pq_seed on anything but base64 of 32 bytes. */
export function pqKeysFromSeed(seedB64: string): { publicKey: Uint8Array; secretKey: Uint8Array } {
  const hit = cache.get(seedB64);
  if (hit) return hit;
  const keys = ml_dsa65.keygen(seedBytes(seedB64));
  cache.clear();
  cache.set(seedB64, keys);
  return keys;
}

/** ML-DSA-65 over `msg` (hedged signing, empty context: any FIPS 204 verifier checks it as it stands). */
export function pqSign(msg: Uint8Array, secretKey: Uint8Array): Uint8Array {
  return ml_dsa65.sign(msg, secretKey);
}

/** Whether `sig` is a valid ML-DSA-65 signature over `msg` by `publicKey`. Never throws. */
export function pqVerify(sig: Uint8Array, msg: Uint8Array, publicKey: Uint8Array): boolean {
  try {
    if (publicKey.length !== PQ_PUBLIC_KEY_BYTES || sig.length !== PQ_SIGNATURE_BYTES) return false;
    return ml_dsa65.verify(sig, msg, publicKey);
  } catch {
    return false;
  }
}
