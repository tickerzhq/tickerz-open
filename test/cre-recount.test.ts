/**
 * The recount workflow in cre/tickerz-recount: its verdict on the saved publisher files and signed reports, and the
 * figures its README gives. The handlers, the ten simulated nodes and the contract are tested with `bun test` in that
 * folder. No network, no keys.
 * Run: node --import tsx test/cre-recount.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SERIES } from "../cre/tickerz-recount/series";
import { explain, judge, REASONS, type Verdict } from "../cre/tickerz-recount/verdict";
import { copyProblems } from "./skill-rules";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");
const dir = "cre/tickerz-recount";
const config = JSON.parse(read(`${dir}/config.staging.json`)) as { pins: { ticker: string; ruleHash: string }[]; keys: { publisher: string; cosigners: string[] } };
const readme = read(`${dir}/README.md`);

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok ${name}`);
}
function verdict(ticker: string, period: string, report: string, source: string, settlement?: string): Verdict {
  const pin = config.pins.find((p) => p.ticker === ticker)!;
  return judge(SERIES[ticker], period, pin, config.keys, { reportText: read(report), sourceText: read(`${dir}/fixtures/${source}`), settlementText: settlement ? read(`${dir}/fixtures/${settlement}`) : null, today: "2026-12-23" });
}

const jobs = verdict("JOBS", "2026-11-01", "test/fixtures/report-jobs-2026-11-01.json", "bls-ces-read-2026-12-13.json", "settlement-jobs-2026-11-01.json");
const perm = verdict("PERM", "2026-12-17", `${dir}/fixtures/report-perm-2026-12-17.json`, "nola-permits-2026-12-17-read-2026-12-23.json");
const quakes = verdict("BIGQUAKE", "2026-11-01", `${dir}/fixtures/report-bigquake-2026-11-01.json`, "usgs-2026-11-read-2026-12-23.csv");

check("payrolls: the count and the signed report agree, so the value comes out", () => {
  assert.equal(jobs.safe, "yes");
  assert.equal(jobs.value, "-6000");
});

check("payrolls: without the provisional report the recount key signed, no value", () => {
  const alone = verdict("JOBS", "2026-11-01", "test/fixtures/report-jobs-2026-11-01.json", "bls-ces-read-2026-12-13.json");
  assert.deepEqual([alone.safe, alone.value, alone.reason], ["no", "", "cosign_unmatched"]);
});

check("New Orleans permits: 13 and 13, one rule, refused because the report is provisional", () => {
  assert.deepEqual([perm.safe, perm.value, perm.reported, perm.recounted, perm.reason], ["no", "", "13", "13", "still_provisional"]);
});

check("November earthquakes: 161 signed, 156 counted, refused with both", () => {
  assert.deepEqual([quakes.safe, quakes.value, quakes.reported, quakes.recounted, quakes.reason], ["no", "", "161", "156", "source_differs_from_report"]);
  const dispute = JSON.parse(read(`disputes/${quakes.reportHash}.json`));
  assert.deepEqual([dispute.signed, dispute.recounted], ["161", "162"]);
});

check("the README quotes the workflow's own words and names every refusal", () => {
  const flat = readme.replace(/\s+/g, " ");
  assert.ok(flat.includes(explain(quakes).split(" Also: ")[0]));
  for (const reason of Object.keys(REASONS)) assert.ok(readme.includes(`| \`${reason}\` |`), reason);
  assert.deepEqual(copyProblems(readme), []);
});

check("the README gives both fault limits: 7 for the answer, 4 signers for the contract", () => {
  const flat = readme.replace(/\s+/g, " ");
  assert.ok(flat.includes("it takes 7 that lie together to make a false one"));
  assert.ok(flat.includes("For a number written to the contract, 4 are enough"));
  assert.ok(read(`${dir}/testing/forwarder/v1/KeystoneForwarder.sol`).includes("if (f + 1 != signatures.length)"));
});

console.log(`${passed} passed`);
