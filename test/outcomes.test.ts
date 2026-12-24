/**
 * Every dispute has a published outcome, and the late recount rule is the one the Lean model states.
 * Run: node --import tsx test/outcomes.test.ts
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { decideRecount, RECOUNT_IN_TIME_MS, recountIsLate, sourceMoves } from "../oracle/src/lib/oracle/late";
import { handled, RECOUNT_DIRS } from "../oracle/scripts/cosign";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok ${name}`);
}

const root = path.join(import.meta.dirname, "..");
const json = (dir: string) => readdirSync(path.join(root, dir)).filter((f) => f.endsWith(".json")).map((f) => ({ name: f, ...JSON.parse(readFileSync(path.join(root, dir, f), "utf8")) }));
const KINDS = ["late", "source_revised", "recount_error", "upheld"];
/** How long a dispute may wait for its written outcome. */
const ANSWER_WITHIN_MS = 7 * 864e5;

check("every dispute more than 7 days old has an outcome, and each outcome repeats its dispute file", () => {
  const disputes = json("disputes");
  const outcomes = new Map(json("outcomes").map((o) => [o.report_hash as string, o]));
  for (const d of disputes) {
    const o = outcomes.get(d.report_hash);
    if (!o) {
      assert.ok(Date.now() - Date.parse(d.at) <= ANSWER_WITHIN_MS, `${d.ticker} ${d.period}: disputed on ${d.at} and no outcome in outcomes/`);
      continue;
    }
    assert.equal(o.name, `${d.report_hash}.json`);
    assert.deepEqual([o.ticker, o.period, o.signed, o.recounted, o.recounted_at], [d.ticker, d.period, d.signed, d.recounted, d.at]);
    assert.equal(o.dispute, `disputes/${d.report_hash}.json`);
  }
  for (const o of outcomes.values()) {
    assert.ok(existsSync(path.join(root, "disputes", `${o.report_hash}.json`)), `${o.name} answers no dispute on file`);
    assert.ok(KINDS.includes(o.outcome) && o.summary.length > 40 && o.evidence.length >= 2 && o.report_after.length > 20, o.name);
  }
});

check("an outcome of `late` was read past the limit the rule sets", () => {
  for (const o of json("outcomes").filter((x) => x.outcome === "late")) {
    assert.equal(recountIsLate({ ticker: o.ticker, cadence: "day", published_at: o.signed_at }, Date.parse(o.recounted_at)), true, o.name);
  }
});

/** lean/Recount.lean `decideCosign`, written again here line for line. */
const lean = (recounted: string | null, signed: string, late: boolean) => (recounted == null ? "dispute" : recounted === signed ? "cosigned" : late ? "late" : "dispute");

check("decideRecount is Lean's decideCosign on every case, and the Lean file still states it", () => {
  const values = [null, "0", "15", "21", "015", "-15", ""];
  for (const r of values) for (const s of values.filter((v) => v != null)) for (const late of [false, true]) {
    assert.equal(decideRecount(r, s as string, late), lean(r, s as string, late), `${r} ${s} ${late}`);
  }
  const model = readFileSync(path.join(root, "lean", "Recount.lean"), "utf8");
  assert.ok(model.includes("| some v => if v = signed then .cosigned else if late then .late else .dispute"));
  assert.ok(model.includes("theorem late_never_disputes") && model.includes("theorem late_iff"));
});

check("the limit is 6 hours, 2 for an hourly print, and a Solana day is never late", () => {
  assert.deepEqual(RECOUNT_IN_TIME_MS, { hour: 2 * 3600e3, day: 6 * 3600e3, week: 6 * 3600e3, month: 6 * 3600e3 });
  const signed = "2026-12-23T15:10:12.000Z";
  assert.equal(recountIsLate({ ticker: "PERM", cadence: "day", published_at: signed }, Date.parse("2026-12-23T16:40:00Z")), false);
  assert.equal(recountIsLate({ ticker: "PERM", cadence: "day", published_at: signed }, Date.parse("2026-12-24T05:52:00Z")), true);
  assert.equal(sourceMoves("MINTS"), false);
  assert.equal(recountIsLate({ ticker: "MINTS", cadence: "day", published_at: signed }, Date.parse("2027-01-23T00:00:00Z")), false);
});

check("the job writes three folders, the workflow commits all three, and a late file counts as handled", () => {
  assert.deepEqual([...RECOUNT_DIRS], ["cosigns", "disputes", "late"]);
  const yml = readFileSync(path.join(root, ".github", "workflows", "cosign.yml"), "utf8");
  assert.ok(yml.includes("git add cosigns disputes late"));
  assert.match(yml, /cosigns\n\s+disputes\n\s+late\n/);
  // late/ holds a README, so the folder exists for `git add` before the first late file.
  assert.ok(existsSync(path.join(root, "late", "README.md")));
  const done = handled(root);
  for (const d of json("disputes")) assert.ok(done.has(`${d.ticker}|${d.period}`));
});

console.log(`${passed} passed`);
