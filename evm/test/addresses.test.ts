import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deployments, feed } from "../deploy";

test("the addresses are the published ones: a changed byte of a contract moves its address and fails here", () => {
  const want = JSON.parse(readFileSync(new URL("../addresses.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.fromEntries(deployments().map((d) => [d.name, d.address])), want.contracts);
  // A feed's address is known before anyone deploys it, and differs by number, rule and kind.
  const at = (t: string, r: string, only: boolean) => feed(want.contracts.TickerzNumbers, t, r.repeat(32), only).address;
  assert.equal(new Set([at("JOBS", "ab", true), at("JOBS", "ab", false), at("JOBS", "cd", true), at("LAYOFFS", "ab", true)]).size, 4);
});
