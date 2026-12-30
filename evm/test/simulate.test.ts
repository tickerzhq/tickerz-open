import { test } from "node:test";
import assert from "node:assert/strict";
import { chain } from "./chain";
import { address, bare, finalOf, read, report, seal } from "./help";
import type { Envelope } from "../carry";
import { DEPLOYER } from "../deploy";
import { wholePath } from "../simulate";

/** The runtime code of the deterministic deployer: github.com/Arachnid/deterministic-deployment-proxy. */
const CODE = "0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";

test("the steps simulate.ts takes on a real chain work here: deploy, carry, deploy the feed, read it both ways", async () => {
  const c = await chain(), final = finalOf(seal(report({ value: "-6000" })));
  await c.put(DEPLOYER, CODE);
  const send = async (calls: Parameters<typeof c.send>[0][]) => { const out = []; for (const x of calls) out.push(await c.send(x)); return out; };
  const r = await wholePath(final, send, address(1), address(2));
  assert.equal(r.value, -6000n);
  console.log(`  gas here: deploy ${r.deploy}, carry ${r.carry}, feed ${r.feed}`);
  await assert.rejects(wholePath(bare(final), send, address(1), address(2)), /no signature of the recount/);
});

test("a real number with the recount's real signature goes the whole path under the two live keys", async () => {
  const real = read("unemp-2026-10-01.json") as Envelope;
  // A new chain each time: on one that has the contracts, the first step fails whatever the signature says.
  const path = async (r: Envelope) => {
    const c = await chain();
    await c.put(DEPLOYER, CODE);
    return wholePath(r, async (calls) => { const out = []; for (const x of calls) out.push(await c.send(x)); return out; });
  };
  assert.equal((await path(real)).value, BigInt(real.report.value as string));
  const by = real.final_cosignature!, flip = (s: string) => (s[20] === "a" ? "b" : "a");
  const forged = { ...real, final_cosignature: { ...by, signature: by.signature.slice(0, 20) + flip(by.signature) + by.signature.slice(21) } };
  await assert.rejects(path(forged), /NotSignedByTheRecount/);
});
