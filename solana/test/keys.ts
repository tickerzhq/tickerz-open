/** The compiled program with the two pinned keys swapped for keys a test holds. Nothing else in it changes, and the program has no test switch. */
import { readFileSync } from "node:fs";
import { ed25519 } from "@noble/curves/ed25519.js";
import { PUBLISHER, RECOUNT, base58, base58Decode, canonical, carry, recount, sha256, signatureIx, type Envelope, type Ix, type Report } from "../carry.ts";
import { BUILT } from "./chain.ts";

/** A key whose text is as long as the publisher's, so it fits in the same place. */
function key(from: number) {
  for (let i = from; ; i++) {
    const secret = sha256(Uint8Array.of(i));
    const address = base58(ed25519.getPublicKey(secret));
    if (address.length === PUBLISHER.length) return { secret, address };
  }
}
const publisher = key(1), counter = key(100);

export function swapped(): Uint8Array {
  const b = readFileSync(BUILT);
  const put = (from: Uint8Array, to: Uint8Array) => {
    const at = b.indexOf(from);
    if (at < 0 || b.indexOf(from, at + 1) >= 0) throw new Error("a pinned key is not in the program exactly once");
    b.set(to, at);
  };
  put(base58Decode(PUBLISHER, 32), base58Decode(publisher.address, 32));
  put(Buffer.from(PUBLISHER), Buffer.from(publisher.address));
  put(base58Decode(RECOUNT, 32), base58Decode(counter.address, 32));
  return new Uint8Array(b);
}

const sign = (k: { secret: Uint8Array; address: string }, label: string, hash: string) =>
  ({ by: k.address, signature: base58(ed25519.sign(Buffer.concat([Buffer.from(label), Buffer.from(hash, "hex")]), k.secret)) });

/** A report signed by the test's keys. */
export function envelope(part: Partial<Report>): Envelope {
  const report: Report = {
    agreement: "exact", cadence: "day", corrects: null, decimals: 0, finalizes: null, kind: "index", period: "2026-12-01", period_start: 1_796_083_200, published_at: "2026-12-02T10:00:00.000Z",
    publisher: publisher.address, rule: { hash: "ab".repeat(32), version: 1 }, schema: "tickerz-report/1", settleable: true, sources: [{ url: "https://example.com" }], status: "provisional", ticker: "TEST", unit: "things", value: "100", ...part,
  };
  const hash = Buffer.from(sha256(new Uint8Array(Buffer.from(canonical(report))))).toString("hex");
  return { report, hash, signature: sign(publisher, "tickerz-report-v1:", hash), cosignatures: [sign(counter, "tickerz-cosign-v1:", hash)] };
}
export const bring = (e: Envelope, payer: string, under?: string): Ix[] => carry(e, payer, 0, under);
/** The publisher's key on the recount's words, and the recount's on the publisher's: good signatures on the wrong thing. */
export const crossed = (e: Envelope) => ({ carry: signatureIx(sign(publisher, "tickerz-cosign-v1:", e.hash), e.hash, "tickerz-cosign-v1:"), recount: signatureIx(sign(counter, "tickerz-report-v1:", e.hash), e.hash, "tickerz-report-v1:") });
/** `recount` looks for the real recount's key, so the instruction is made with its name and sent with the test's signature. */
export const show = (e: Envelope): Ix[] => [signatureIx(e.cosignatures[0], e.hash, "tickerz-cosign-v1:"), recount({ ...e, cosignatures: [{ ...e.cosignatures[0], by: RECOUNT }] })[1]];
