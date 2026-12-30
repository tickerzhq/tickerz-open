/**
 * The recount's signatures on final reports (finals/): each is the recount key's, over the hash its file is named by, on
 * a number the recount counted, and a period has one. And the workflow keeps every folder the job writes.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FINALS_DIR, RECOUNT_DIRS } from "../oracle/scripts/cosign";
import type { CountFile, FinalFile } from "../oracle/src/lib/oracle/cosign";
import { COSIGN_PREFIX, FIRST_PUBLISHER, verifySigned } from "../oracle/src/lib/oracle/report";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), RECOUNT = "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3";
let passed = 0;
const check = (name: string, run: () => void) => { run(); passed++; console.log(`ok ${name}`); };
const read = <T>(dir: string, name: string) => JSON.parse(readFileSync(path.join(root, dir, name), "utf8")) as T;

/** What is wrong with a file, or null. */
function wrong(name: string, f: FinalFile, count: CountFile | null): string | null {
  if (name !== `${f.report_hash}.json`) return "named by another hash";
  if (f.by !== RECOUNT || !verifySigned(f.report_hash, f, COSIGN_PREFIX)) return "not the recount's signature";
  if (!count || count.report_hash !== f.finalizes || count.ticker !== f.ticker || count.period !== f.period || count.value !== f.value) return "not a number the recount counted";
  return null;
}

check("every file in finals/ is the recount's, on a number it counted, one a period under each publisher key", () => {
  const files = existsSync(path.join(root, FINALS_DIR)) ? readdirSync(path.join(root, FINALS_DIR)).filter((n) => n.endsWith(".json")) : [], seen = new Set<string>();
  for (const name of files) {
    const f = read<FinalFile>(FINALS_DIR, name), behind = `${f.finalizes}.json`;
    assert.equal(wrong(name, f, existsSync(path.join(root, "cosigns", behind)) ? read<CountFile>("cosigns", behind) : null), null, name);
    // A file that names no publisher is about the first key.
    const one = `${f.ticker} ${f.period} ${f.publisher ?? FIRST_PUBLISHER}`;
    assert.ok(!seen.has(one), `${one} has two`);
    seen.add(one);
  }
});

check("a co-signature on the provisional report does not pass for one on the final", () => {
  const name = readdirSync(path.join(root, "cosigns")).find((n) => n.endsWith(".json") && read<CountFile>("cosigns", n).by === RECOUNT)!, c = read<CountFile>("cosigns", name);
  const f = { ...c, finalizes: c.report_hash } as FinalFile, other = "ab".repeat(32);
  assert.equal(wrong(name, f, c), null, "the check itself passes a good file");
  assert.equal(wrong(`${other}.json`, { ...f, report_hash: other }, c), "not the recount's signature");
  assert.equal(wrong(name, f, null), "not a number the recount counted");
  assert.equal(wrong(name, { ...f, value: "0" }, { ...c, value: "1" }), "not a number the recount counted");
});

check("the workflow hands on and commits every folder the job writes, one with nothing in it too", () => {
  const yml = readFileSync(path.join(root, ".github", "workflows", "cosign.yml"), "utf8"), dirs = [...RECOUNT_DIRS, FINALS_DIR];
  assert.deepEqual(/path: \|\n((?: {12}\w+\n)+)/.exec(yml)?.[1]?.trim().split(/\s+/), dirs);
  assert.ok(yml.includes(`mkdir -p ${dirs.join(" ")}\n`) && yml.includes(`\n          git add ${dirs.join(" ")}\n`));
  // A run that could not read one number ends red. What it did count is still handed on and committed.
  assert.equal(yml.match(/if: \$\{\{ !cancelled\(\) \}\}/g)?.length, 2);
  // Both jobs start from main as it is, so a run started again sees every signature already given.
  assert.equal(yml.match(/^          ref: main$/gm)?.length, yml.match(/uses: actions\/checkout@/g)?.length);
});

check("an older run committed late adds no second final report for a period, and loses none of its others", () => {
  const steps = /- name: Commit co-signatures\n {8}run: \|\n((?: {10}.*\n?)+)/.exec(readFileSync(path.join(root, ".github", "workflows", "cosign.yml"), "utf8"))![1]!.replace(/^ {10}/gm, "");
  const run = steps.slice(0, steps.indexOf("# Other jobs")), dir = mkdtempSync(path.join(tmpdir(), "finals-"));
  const sh = (script: string) => execFileSync("bash", ["-e", "-c", script], { cwd: dir, stdio: "pipe" }).toString().trim().split("\n");
  const put = (hash: string, ticker: string, period: string, publisher?: string) => writeFileSync(path.join(dir, "finals", `${hash}.json`), JSON.stringify({ report_hash: hash, ticker, period, publisher }));
  try {
    sh("git init -q -b main && git config commit.gpgsign false && mkdir finals cosigns && echo 1 > cosigns/a.json");
    put("b1", "JOBS", "2026-11"); put("c1", "MINTS", "2026-12-01");
    sh(run);
    // The artifact of the run before: another report for JOBS, and two nobody has.
    put("a1", "JOBS", "2026-11"); put("a2", "JOBS", "2026-10"); put("a3", "PERM", "2026-11");
    sh(run);
    assert.deepEqual(sh("git ls-files finals; git status --short"), ["finals/a2.json", "finals/a3.json", "finals/b1.json", "finals/c1.json"]);
    // One run that signed two reports of a period keeps one of them.
    put("d1", "CPI", "2026-11"); put("d2", "CPI", "2026-11"); put("d3", "CPI", "2026-10");
    sh(run);
    assert.deepEqual(sh("git ls-files 'finals/d*'; git status --short"), ["finals/d1.json", "finals/d3.json"]);
    // Signed again under a new key: its final stands beside the old one, which names no key. A second one under either gives way.
    put("e1", "JOBS", "2026-11", "new"); put("e2", "JOBS", "2026-11", "new"); put("e3", "JOBS", "2026-11", FIRST_PUBLISHER);
    sh(run);
    assert.deepEqual(sh("git ls-files 'finals/[be]*'; git status --short"), ["finals/b1.json", "finals/e1.json"]);
    // Nothing new: no commit, no failure.
    const at = sh("git rev-parse HEAD");
    sh(run);
    assert.deepEqual(sh("git rev-parse HEAD"), at);
  } finally { rmSync(dir, { recursive: true }); }
});

console.log(`${passed} passed`);
