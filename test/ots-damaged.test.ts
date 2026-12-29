/**
 * The timestamp reader refuses a proof that was damaged or written wrongly, as the OpenTimestamps reference library
 * does. Each file here is built in the test, and each damaged one differs from a good one that is read in one way only.
 * No network. Run: node --import tsx test/ots-damaged.test.ts
 */
import assert from "node:assert/strict";
import { parseOts, serializeOts } from "../oracle/src/lib/ots";

const hex = (s: string) => Buffer.from(s, "hex");
/** The header (version 1, SHA-256) and a digest, then the steps. */
const file = (...steps: Uint8Array[]) => new Uint8Array(Buffer.concat([hex("004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e8929401"), hex("08"), Buffer.alloc(32, 7), ...steps]));
const varuint = (n: number) => { const out: number[] = []; while (n > 127) { out.push((n % 128) + 128); n = Math.floor(n / 128); } return Buffer.from([...out, n]); };
const attestation = (tag: string, payload: Uint8Array) => Buffer.concat([hex("00"), hex(tag), varuint(payload.length), payload]);
const bitcoin = (height: number, extra = "") => attestation("0588960d73d71901", Buffer.concat([varuint(height), hex(extra)]));
const uri = Buffer.from("https://alice.btc.calendar.opentimestamps.org");
const pending = (extra = "") => attestation("83dfe30d2ef90c8e", Buffer.concat([varuint(uri.length), uri, hex(extra)]));
const sha256 = hex("08"), more = hex("ff");
const steps = (n: number) => Buffer.alloc(n, sha256);

const pairs: [string, Uint8Array, Uint8Array, RegExp][] = [
  ["bytes left over after a block height", file(bitcoin(900_000)), file(bitcoin(900_000, "00")), /^Error: ots_trailing_bytes$/],
  ["bytes left over after a calendar name", file(pending()), file(pending("00")), /^Error: ots_trailing_bytes$/],
  ["a block height past 32 bits", file(bitcoin(2 ** 32 - 1)), file(bitcoin(2 ** 32)), /^Error: ots_bad_block_height$/],
  ["256 steps", file(steps(255), bitcoin(900_000)), file(steps(256), bitcoin(900_000)), /^Error: ots_too_deep$/],
  ["the same step twice at one node", file(more, sha256, bitcoin(900_000), hex("f00101"), bitcoin(900_000)), file(more, sha256, bitcoin(900_000), sha256, bitcoin(900_000)), /^Error: ots_repeated_op$/],
];

for (const [name, good, damaged, error] of pairs) {
  assert.deepEqual(serializeOts(parseOts(good)), good, `the good file beside "${name}" is read, and written back as it was`);
  assert.throws(() => parseOts(damaged), error, name);
  console.log(`ok refused: ${name}`);
}
console.log(`${pairs.length} passed`);
