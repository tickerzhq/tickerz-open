import { test } from "node:test";
import assert from "node:assert/strict";
import { type Hex } from "viem";
import { base58, hex } from "../carry";
import { L, neutral, report, seal, testing } from "./help";

test("a changed signature, hash or key is refused, and so is S plus the group order", async () => {
  const { keys } = await testing();
  const e = seal(report()), sig = base58(e.signature.signature, 64), hash: Hex = `0x${e.hash}`;
  const at = (b: Uint8Array) => [hash, hex(b.subarray(0, 32)), hex(b.subarray(32))];
  assert.equal(await keys.call("publisherSigned", at(sig)), true);
  assert.equal(await keys.call("recountSigned", at(sig)), false);
  for (let bit = 0; bit < 512; bit += 11) {
    const b = Uint8Array.from(sig); b[bit >> 3]! ^= 1 << (bit & 7);
    assert.equal(await keys.call("publisherSigned", at(b)), false, `bit ${bit}`);
  }
  const s = BigInt(hex(Uint8Array.from(sig.subarray(32)).reverse())) + L;
  const wide = Buffer.from(s.toString(16).padStart(64, "0"), "hex").reverse();
  assert.equal(await keys.call("publisherSigned", [hash, hex(sig.subarray(0, 32)), hex(wide)]), false);
  // R as the point of order 1 satisfies the equation, so the check itself has to refuse it.
  for (const [name, key, label] of [["publisherSigned", 1, "tickerz-report-v1:"], ["recountSigned", 2, "tickerz-cosign-v1:"]] as const) assert.equal(await keys.call(name, at(base58(neutral(key, label, e.hash).signature, 64))), false, name);
});
