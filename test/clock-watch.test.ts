/**
 * The scheduler's net (.github/workflows/clock-watch.yml): it must run without a schedule of its own, after workflows
 * that exist, hold no permission but starting a workflow, run no code from the repository, and start clock.yml only
 * when no clock run is running or queued. No network.
 * Run: node --import tsx test/clock-watch.test.ts
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { CLOCK } from "../scheduler/clock";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok ${name}`);
}

const dir = new URL("../.github/workflows/", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, dir), "utf8");
const yml = read("clock-watch.yml");
const code = yml.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");

check("it has no schedule of its own and runs after workflows that exist", () => {
  assert.doesNotMatch(code, /schedule:|cron:/);
  const after = /workflow_run:\n\s+workflows: \[([^\]]+)\]\n\s+types: \[completed\]/.exec(code);
  assert.ok(after);
  const names = readdirSync(dir).map((f) => /^name: (.+)$/m.exec(read(f))?.[1]);
  const list = after[1].split(",").map((s) => s.trim());
  for (const n of list) assert.ok(names.includes(n), `no workflow named ${n}`);
  // The uptime check runs on every scheduler tick and on GitHub's own schedule; the other two run on every push to main.
  assert.ok(list.includes("uptime"));
  assert.ok(!list.includes("clock") && !list.includes("clock-watch"));
});

check("it may start a workflow and nothing else, and runs no code from the repository", () => {
  assert.match(code, /^permissions: \{\}$/m);
  assert.deepEqual([...code.matchAll(/^\s+([a-z-]+): (read|write)$/gm)].map((m) => `${m[1]}: ${m[2]}`), ["actions: write"]);
  assert.doesNotMatch(code, /uses:|checkout|npm |node |secrets\./);
  assert.doesNotMatch(code, /github\.event\./);
});

check("it starts the scheduler's own file, on main, only when no run is running or queued", () => {
  assert.equal(CLOCK, "clock.yml");
  assert.match(code, new RegExp(`workflows/${CLOCK}/runs\\?per_page=20`));
  assert.match(code, new RegExp(`-X POST "repos/\\$GH_REPO/actions/workflows/${CLOCK}/dispatches" -f ref=main`));
  assert.equal([...code.matchAll(/dispatches/g)].length, 1);
  assert.match(code, /case "\$live" in\n\s+0\)\n\s+gh api -X POST/);
});

check("the count it reads treats queued and in progress as alive and completed as not", () => {
  const filter = /--jq '([^']+)'/.exec(code)?.[1];
  assert.ok(filter);
  let jq = true;
  try { execFileSync("jq", ["--version"], { stdio: "ignore" }); } catch (e) { jq = false; console.log(`jq is not installed, filter not run (${e instanceof Error ? e.name : "error"})`); }
  if (!jq) return;
  const count = (statuses: string[]) => execFileSync("jq", [filter], { input: JSON.stringify({ workflow_runs: statuses.map((status) => ({ status })) }), encoding: "utf8" }).trim();
  assert.equal(count(["completed", "completed"]), "0");
  assert.equal(count([]), "0");
  assert.equal(count(["in_progress", "completed"]), "1");
  assert.equal(count(["queued", "in_progress", "completed"]), "2");
  assert.equal(count(["pending"]), "1");
});

check("the clock still restarts itself on its own schedule, so this net is the second one", () => {
  assert.match(read(CLOCK), /schedule:\n\s+- cron: "\d+ \S+ \* \* \*"/);
  assert.match(read(CLOCK), /workflow_dispatch:/);
});

console.log(`${passed} passed`);
