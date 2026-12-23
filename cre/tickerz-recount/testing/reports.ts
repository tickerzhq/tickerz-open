/* Reports for the tests: the real signed ones, and ones signed here with throwaway keys to show a wrong report. */
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { base58Decode, canonicalJson, type Envelope, type Report, type Signed } from "../../tickerz-receipt/receipt";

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

/** One key's signature over a prefix and a hash, as Tickerz writes it. */
export function signHash(k: typeof publisher, prefix: string, hash: string): Signed {
  const signature = base58(ed25519.sign(concatBytes(utf8ToBytes(prefix), hexToBytes(hash)), k.secret));
  if (base58Decode(signature).length !== 64) throw new Error("bad test signature");
  return { by: k.by, signature };
}

/** `from` with some fields changed, or left out when undefined, signed by the test publisher and co-signed over the hash it names, or its own. */
export function sign(change: Partial<Report>, from: Envelope): Envelope {
  const report = { ...from.report, publisher: publisher.by, finalizes: null, ...change } as Report;
  for (const [k, v] of Object.entries(report)) if (v === undefined) delete report[k];
  const digest = sha256(utf8ToBytes(canonicalJson(report)));
  const hash = bytesToHex(digest);
  return { report, hash, signature: signHash(publisher, "tickerz-report-v1:", hash), cosignatures: [signHash(recounter, "tickerz-cosign-v1:", report.finalizes ?? hash)] };
}
