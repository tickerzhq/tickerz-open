import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { ed25519 } from "@noble/curves/ed25519.js";
import { type Hex } from "viem";
import { chain } from "./chain";
import { base58, hex, keyPoint } from "../carry";
import { PUBLISHER, RECOUNT, address, fails, read, report, seal } from "./help";

test("the signature check agrees with Wycheproof on every vector", async () => {
  const { deploy } = await chain();
  const h = await deploy("Harness");
  const v = read("wycheproof-ed25519.json").vectors as [number, string, string, string, string, string][];
  assert.ok(v.length > 190);
  let valid = 0;
  for (const [id, key, msg, sig, result, comment] of v) {
    const k = Buffer.from(key, "hex");
    let p: { x: bigint; y: bigint };
    try { p = ed25519.Point.fromBytes(k).toAffine(); } catch { assert.notEqual(result, "valid"); continue; }
    let got = false;
    // A point the constructor refuses can make the arithmetic run out: that is a refusal too.
    try { got = await h.call("verify", [`0x${msg}`, `0x${sig.slice(0, 64)}`, `0x${sig.slice(64)}`, hex(k), p.x, p.y]); } catch { got = false; }
    if (result === "valid") { assert.equal(got, true, `${id} ${comment}`); valid++; }
    if (result === "invalid") assert.equal(got, false, `${id} ${comment}`);
  }
  assert.ok(valid > 50);
});

test("the constructor takes a key only with its own point", async () => {
  const c = await chain(), a = keyPoint(address(1)), b = keyPoint(address(2)), P = 2n ** 255n - 19n;
  for (const [key, x] of [[a.key, a.x + 1n], [a.key, P - a.x], [a.key, a.x + P], [a.key, 0n], [b.key, a.x], [`0x01${"00".repeat(31)}`, 0n], [`0x${"00".repeat(32)}`, 1n]] as const)
    await fails(c.deploy("TickerzKeys", [key, x, b.key, b.x]), "NotAKey");
});

test("neither real key is one the curve code gets wrong", () => {
  // Its table adds small multiples of the base point and the key, and its addition is wrong when two of them meet.
  // That happens only when b times the key is a times the base point for small a and b.
  for (const address of [PUBLISHER, RECOUNT]) {
    const Q = ed25519.Point.fromBytes(base58(address, 32));
    assert.ok(!Q.isSmallOrder() && Q.isTorsionFree());
    for (let b = 1n; b <= 4n; b++) for (let a = 1n; a <= 8n; a++) {
      const aG = ed25519.Point.BASE.multiply(a), bQ = Q.multiply(b);
      assert.ok(!bQ.equals(aG) && !bQ.equals(aG.negate()));
    }
  }
});

test("the vendored curve code is the upstream commit, but for the two changes the readme names", () => {
  const want = read("vendor.json") as { files: Record<string, string> };
  for (const [f, sum] of Object.entries(want.files)) {
    let t = readFileSync(new URL(`../vendor/scl/${f}`, import.meta.url), "utf8");
    if (f === "src/modular/SCL_modular.sol") t = t.replace('"../fields/SCL_wei25519.sol"', '"../include/SCL_field.h.sol"');
    if (f === "src/lib/libSCL_EIP6565.sol") t = t.replace(/^( function ? ?(?:ecPow128|BasePointMultiply|BasePointMultiply_Edwards|edCompress|HashInternal)\(.*\) )internal /gm, "$1public ").replace(/^ internal view returns\(bool flag\)/gm, " public view returns(bool flag)");
    assert.equal(createHash("sha256").update(t).digest("hex"), sum, f);
  }
});
