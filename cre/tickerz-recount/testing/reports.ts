/* Reports for the tests: the real signed ones, and ones signed here with throwaway keys to show a wrong report. */
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { base58Decode, canonicalJson, type Envelope, type Report } from "../../tickerz-receipt/receipt";

export const read = (path: string) => Bun.file(new URL(`../${path}`, import.meta.url)).text();

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58(bytes: Uint8Array): string {
  let n = BigInt(`0x${bytesToHex(bytes)}`), out = "";
  for (; n > 0n; n /= 58n) out = ALPHABET[Number(n % 58n)] + out;
  for (const b of bytes) { if (b !== 0) break; out = `1${out}`; }
  return out;
}

/** Test keys made from a fixed phrase. They sign nothing outside these tests. */
const key = (name: string) => {
  const secret = sha256(utf8ToBytes(`tickerz-recount test key: ${name}`));
  return { secret, by: base58(ed25519.getPublicKey(secret)) };
};
export const publisher = key("publisher");
export const recounter = key("recounter");

export function sign(change: Partial<Report>, from: Envelope): Envelope {
  const report = { ...from.report, ...change, publisher: publisher.by, finalizes: null } as Report;
  const digest = sha256(utf8ToBytes(canonicalJson(report)));
  const by = (k: typeof publisher, prefix: string) => {
    const signature = base58(ed25519.sign(concatBytes(utf8ToBytes(prefix), digest), k.secret));
    if (base58Decode(signature).length !== 64) throw new Error("bad test signature");
    return { by: k.by, signature };
  };
  return { report, hash: bytesToHex(digest), signature: by(publisher, "tickerz-report-v1:"), cosignatures: [by(recounter, "tickerz-cosign-v1:")] };
}
