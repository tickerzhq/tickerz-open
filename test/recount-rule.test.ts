/**
 * The recount signs a provisional report only when it is the index's published rule applied to its period. An equal
 * count says the amount is right, not what it is an amount of. Offline: a made-up answer stands in for the Bureau's.
 */
import assert from "node:assert/strict";
import { address, secret, to58 } from "../evm/test/signing";
import { indexByTicker } from "../oracle/src/lib/indices/registry";
import { recountAndCosign } from "../oracle/src/lib/oracle/cosign";
import { signReport, type Report } from "../oracle/src/lib/oracle/report";
import { ruleHash, signedRule } from "../oracle/src/lib/oracle/rules";
import { base58Decode } from "../oracle/src/lib/solanaTx";

let passed = 0;
const check = async (name: string, run: () => Promise<void>) => { await run(); passed++; console.log(`ok ${name}`); };

const key = (i: number) => to58(Buffer.concat([secret(i), base58Decode(address(i))])), AT = "2026-12-04T15:10:12.246Z";
const rule = signedRule(indexByTicker("JOBS")!, "2026-11-01", 1)!;
const right = {
  schema: "tickerz-report/1", kind: "index", ticker: "JOBS", period: "2026-11-01", period_start: 1793491200, value: "-6000", decimals: rule.decimals, unit: rule.unit, cadence: rule.cadence, rule: { version: 1, hash: ruleHash(rule) },
  sources: [{ provider: "x", value: "-6000", snapshot_sha256: "cd".repeat(32), fetched_at: AT }], agreement: "official", settleable: rule.settleable, status: "provisional", corrects: null, finalizes: null, published_at: AT, publisher: address(1),
} as Report;

/** What the recount answers for a report the publisher signed, and how often it asked the source, which gives the signed value. */
async function answer(change: Partial<Report>): Promise<[string, number]> {
  let asked = 0;
  const data = [{ year: "2026", period: "M10", value: "159500" }, { year: "2026", period: "M11", value: "159494" }];
  const fetchImpl = (async () => { asked++; return new Response(JSON.stringify({ status: "REQUEST_SUCCEEDED", Results: { series: [{ data }] } })); }) as typeof fetch;
  const got = await recountAndCosign(signReport({ ...right, ...change }, key(1), undefined, { pqSeed: null }), key(2), { publisher: address(1), now: Date.parse(AT) + 3_600_000, fetchImpl });
  return [got.status === "rejected" ? got.reason : got.status, asked];
}

await check("a report that is what its rule says is counted and signed", async () => assert.deepEqual(await answer({}), ["cosigned", 1]));

await check("the right amount under another unit, scale, settlement flag or cadence is refused, and its source is not read", async () => {
  for (const change of [{ unit: `million ${right.unit}` }, { decimals: rule.decimals + 1 }, { settleable: !rule.settleable }]) assert.deepEqual(await answer(change), ["not_what_the_rule_says", 0]);
  assert.deepEqual(await answer({ cadence: "hour" }), ["not_the_start_of_the_period", 0]);
});

await check("so is one under a rule not published here, or about another start", async () => {
  for (const r of [{ version: 1, hash: "ab".repeat(32) }, { version: 9, hash: ruleHash(rule) }]) assert.deepEqual(await answer({ rule: r }), ["not_the_rule_published_here", 0]);
  assert.deepEqual(await answer({ period_start: right.period_start + 60 }), ["not_the_start_of_the_period", 0]);
});

await check("a final report is not signed here, only by the step made for it", async () => assert.deepEqual(await answer({ status: "final", finalizes: "ef".repeat(32) }), ["not_provisional", 0]));

console.log(`${passed} passed`);
