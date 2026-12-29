import { createPublicKey, verify } from "node:crypto";

/** An Ed25519 public key's 32 bytes come after these in the form Node reads (RFC 8410). */
const SPKI = Buffer.from("302a300506032b6570032100", "hex");

/** Whether `sig` is this key's Ed25519 signature over `msg`. False on any wrong length, never throws. */
export function edVerify(sig: Uint8Array, msg: Uint8Array, publicKey: Uint8Array): boolean {
  if (publicKey.length !== 32 || sig.length !== 64) return false;
  try {
    return verify(null, msg, createPublicKey({ key: Buffer.concat([SPKI, publicKey]), format: "der", type: "spki" }), sig);
  } catch {
    return false;
  }
}
