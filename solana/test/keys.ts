/** The compiled program with the two pinned keys swapped for keys a test holds. Nothing else in it changes, and the program has no test switch. */
import { readFileSync } from "node:fs";
import { ed25519 } from "@noble/curves/ed25519.js";
import { PUBLISHER, RECOUNT, base58, base58Decode, canonical, carry as withKeys, sha256, signatureIx, type Envelope, type Report } from "../carry.ts";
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
/** The instructions for a report, signed by whom the test says. `carry` itself names the two keys the program is built with. */
export const carry = (e: Envelope, payer: string, first?: number, under?: string) => withKeys(e, payer, first, under, { publisher: e.signature.by, recount: e.final_cosignature?.by ?? RECOUNT });

/** Both keys swapped, or only the ones named. */
export function swapped(keys: { publisher?: string; recount?: string } = { publisher: publisher.address, recount: counter.address }): Uint8Array {
  const b = readFileSync(BUILT);
  const put = (from: Uint8Array, to: Uint8Array) => {
    const at = b.indexOf(from);
    if (at < 0 || b.indexOf(from, at + 1) >= 0) throw new Error("a pinned key is not in the program exactly once");
    b.set(to, at);
  };
  if (keys.publisher && keys.publisher !== PUBLISHER) {
    if (keys.publisher.length !== PUBLISHER.length) throw new Error("a key whose text is of another length does not fit");
    put(base58Decode(PUBLISHER, 32), base58Decode(keys.publisher, 32));
    put(Buffer.from(PUBLISHER), Buffer.from(keys.publisher));
  }
  if (keys.recount && keys.recount !== RECOUNT) put(base58Decode(RECOUNT, 32), base58Decode(keys.recount, 32));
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
/** The same report once the recount has signed it too, or with its signature on another hash. */
export const recounted = (e: Envelope, hash = e.hash): Envelope => ({ ...e, final_cosignature: sign(counter, "tickerz-cosign-v1:", hash) });
/** The program with Tickerz's own key and the test's recount key, for real reports. */
export const realButRecount = () => swapped({ recount: counter.address });
/** The publisher's key on the recount's words, and the recount's on the publisher's: good signatures on the wrong thing. */
export const crossed = (e: Envelope) => ({ carry: signatureIx(sign(publisher, "tickerz-cosign-v1:", e.hash), e.hash, "tickerz-cosign-v1:"), recount: signatureIx(sign(counter, "tickerz-report-v1:", e.hash), e.hash, "tickerz-report-v1:") });
