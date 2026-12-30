/** Test keys, and reports signed with them. No EVM here, so scripts/lean-differential.ts can use it from the repo root. */
import { createHash } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import { canonical, hex, type Envelope, type Signature } from "../carry";

export const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export const to58 = (b: Uint8Array) => { let n = BigInt(hex(b)), s = ""; while (n) { s = ALPHABET[Number(n % 58n)] + s; n /= 58n; } return s; };
export const secret = (i: number) => createHash("sha256").update(`tickerz evm test key ${i}`).digest();
export const address = (i: number) => to58(ed25519.getPublicKey(secret(i)));
export const sha = (b: Uint8Array) => createHash("sha256").update(b).digest();
export const sign = (i: number, prefix: string, hash: string): Signature => ({ by: address(i), signature: to58(ed25519.sign(Buffer.concat([Buffer.from(prefix), Buffer.from(hash, "hex")]), secret(i))) });
export const RULE = "ab".repeat(32);
export type Fields = Record<string, unknown>;
export const report = (o: Fields = {}): Fields => ({
  agreement: "official", cadence: "month", corrects: null, decimals: 0, finalizes: null, kind: "index", period: "2026-11-01", period_start: 1793491200,
  published_at: "2026-12-04T15:10:12.246Z", publisher: address(1), rule: { hash: RULE, version: 1 }, schema: "tickerz-report/1", settleable: true,
  sources: [{ fetched_at: "2026-12-04T15:10:12.246Z", provider: "x", snapshot_sha256: "cd".repeat(32), value: "5" }], status: "provisional", ticker: "TEST", unit: "things", value: "5", ...o,
});
export const seal = (r: Fields, key = 1): Envelope => {
  const hash = sha(Buffer.from(canonical(r))).toString("hex");
  return { report: r, hash, signature: sign(key, "tickerz-report-v1:", hash), cosignatures: [sign(2, "tickerz-cosign-v1:", hash)] };
};
/** A signature only the key's holder can make, whose R is the point of order 1: S is k times the key. Node takes it, Solana does not. */
export const neutral = (i: number, prefix: string, hash: string): Signature => {
  const R = Uint8Array.from({ length: 32 }, (_, k) => (k ? 0 : 1)), n = ed25519.Point.Fn.ORDER, le = (b: Uint8Array) => BigInt(hex(Uint8Array.from(b).reverse()));
  const k = le(createHash("sha512").update(R).update(ed25519.getPublicKey(secret(i))).update(prefix).update(Buffer.from(hash, "hex")).digest()) % n;
  const S = Buffer.from(((k * ed25519.utils.getExtendedPublicKey(secret(i)).scalar) % n).toString(16).padStart(64, "0"), "hex").reverse();
  return { by: address(i), signature: to58(Buffer.concat([R, S])) };
};
/** The recount's signature on this very report, or on another one's hash. */
export const recounted = (e: Envelope, hash = e.hash, key = 2): Envelope => ({ ...e, final_cosignature: { ...sign(key, "tickerz-cosign-v1:", hash), by: address(2) } });
/** The same report before the recount signed it. */
export const bare = ({ final_cosignature: _, ...e }: Envelope): Envelope => e;
/** A final report of that provisional one, signed by the recount too. */
export const finalOf = (p: Envelope, o: Fields = {}): Envelope => recounted({ ...seal({ ...p.report, status: "final", finalizes: p.hash, published_at: "2026-12-05T15:10:12.000Z", ...o }), cosignatures: p.cosignatures });

// A small seeded generator, so a failure repeats. Math.imul keeps every digit: with a plain * it falls into a loop of about 10,000 numbers.
export const rng = (seed: number) => () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
