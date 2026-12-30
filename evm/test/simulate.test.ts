import { test } from "node:test";
import assert from "node:assert/strict";
import { chain } from "./chain";
import { address, bare, finalOf, report, seal } from "./help";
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
