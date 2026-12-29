/** Turns a Tickerz signed report into the calldata TickerzNumbers takes. No key and no network. */
import { createHash, createPublicKey, verify } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import { encodeAbiParameters, type Hex } from "viem";

export type Signature = { by: string; signature: string };
export type Envelope = { report: Record<string, unknown>; hash: string; signature: Signature; cosignatures: Signature[] };
export type Signed = { report: Hex; tail: bigint; signature: [Hex, Hex]; provisional: Hex; provisionalTail: bigint; recount: [Hex, Hex] };

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58(text: string, length: number): Uint8Array {
  let n = 0n;
  for (const c of text) {
    const d = ALPHABET.indexOf(c);
    if (d < 0) throw new Error("not_base58");
    n = n * 58n + BigInt(d);
  }
  const hex = n.toString(16).padStart(length * 2, "0");
  if (hex.length !== length * 2) throw new Error("wrong_length");
  return Buffer.from(hex, "hex");
}
export const hex = (b: Uint8Array): Hex => `0x${Buffer.from(b).toString("hex")}`;

/** Keys sorted at every depth, no whitespace: the text whose sha256 is signed. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

function text(e: Envelope): { bytes: Buffer; tail: bigint } {
  const bytes = Buffer.from(canonical(e.report), "utf8");
  if (createHash("sha256").update(bytes).digest("hex") !== e.hash) throw new Error("hash_mismatch");
  return { bytes, tail: BigInt(bytes.lastIndexOf('],"status":"')) };
}
/**
 * Is this the key's Ed25519 signature of that report hash? The same test the contract makes: R is compared byte for byte.
 * A looser check, one that clears the cofactor first, takes signatures the contract refuses.
 */
export function signs(key: string, prefix: "tickerz-report-v1:" | "tickerz-cosign-v1:", hash: string, s: Signature | null | undefined): boolean {
  try {
    const point = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(base58(key, 32)).toString("base64url") }, format: "jwk" });
    return verify(null, Buffer.concat([Buffer.from(prefix), Buffer.from(hash, "hex")]), point, base58(s!.signature, 64));
  } catch {
    return false;
  }
}
const halves = (s: Signature): [Hex, Hex] => {
  const b = base58(s.signature, 64);
  return [hex(b.subarray(0, 32)), hex(b.subarray(32))];
};
const NONE: [Hex, Hex] = [`0x${"00".repeat(32)}`, `0x${"00".repeat(32)}`];

/** @param provisional the report the recount signed, when `e` is final */
export function signed(e: Envelope, recountKey: string, provisional?: Envelope): Signed {
  const r = text(e);
  const out: Signed = { report: hex(r.bytes), tail: r.tail, signature: halves(e.signature), provisional: "0x", provisionalTail: 0n, recount: NONE };
  if (!provisional) return out;
  // A final report can carry the recount's signature on itself too. Only the one on the provisional report counts here.
  const all = [...e.cosignatures, ...provisional.cosignatures], by = all.find((c) => signs(recountKey, "tickerz-cosign-v1:", provisional.hash, c)) ?? all.find((c) => c.by === recountKey);
  if (!by) throw new Error("no_recount");
  const p = text(provisional);
  return { ...out, provisional: hex(p.bytes), provisionalTail: p.tail, recount: halves(by) };
}

export const SIGNED_ABI = [{ type: "tuple", components: [
  { name: "report", type: "bytes" }, { name: "tail", type: "uint256" }, { name: "signature", type: "bytes32[2]" },
  { name: "provisional", type: "bytes" }, { name: "provisionalTail", type: "uint256" }, { name: "recount", type: "bytes32[2]" },
] }] as const;
/**
 * The rule a number is filed under. A correction sits with the number it corrects, which can be under an earlier rule.
 * @param read gives the report with a hash
 */
export async function filedUnder(e: Envelope, read: (hash: string) => Promise<Envelope>): Promise<string> {
  let at = e;
  for (let i = 0; at.report.corrects; i++) {
    if (i === 50) throw new Error("too_many_corrections");
    const hash = at.report.corrects as string;
    at = await read(hash);
    text(at);
    if (at.hash !== hash || at.report.ticker !== e.report.ticker || at.report.period_start !== e.report.period_start) throw new Error(`not_the_one_it_corrects: ${hash}`);
  }
  return (at.report.rule as { hash: string }).hash;
}

/** One entry of the update data TickerzPull takes. */
export const updateData = (s: Signed): Hex => encodeAbiParameters(SIGNED_ABI, [s]);

/** A key's 32 bytes and its point's x, which the TickerzKeys constructor takes. */
export function keyPoint(address: string): { key: Hex; x: bigint } {
  const key = base58(address, 32);
  return { key: hex(key), x: ed25519.Point.fromBytes(key).toAffine().x };
}
export const tickerBytes = (t: string): Hex => `0x${Buffer.from(t, "ascii").toString("hex").padEnd(40, "0")}`;
