/**
 * The recount's signatures on final reports (finals/): each is the recount key's, over the hash its file is named by, on
 * a number the recount counted, and a period has one. And the workflow keeps every folder the job writes.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FINALS_DIR, RECOUNT_DIRS } from "../oracle/scripts/cosign";
import type { CountFile, FinalFile } from "../oracle/src/lib/oracle/cosign";
import { COSIGN_PREFIX, verifySigned } from "../oracle/src/lib/oracle/report";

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

check("every file in finals/ is the recount's, on a number it counted, one a period", () => {
  const files = existsSync(path.join(root, FINALS_DIR)) ? readdirSync(path.join(root, FINALS_DIR)).filter((n) => n.endsWith(".json")) : [], seen = new Set<string>();
  for (const name of files) {
    const f = read<FinalFile>(FINALS_DIR, name), behind = `${f.finalizes}.json`;
    assert.equal(wrong(name, f, existsSync(path.join(root, "cosigns", behind)) ? read<CountFile>("cosigns", behind) : null), null, name);
    assert.ok(!seen.has(`${f.ticker} ${f.period}`), `${f.ticker} ${f.period} has two`);
    seen.add(`${f.ticker} ${f.period}`);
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
  assert.ok(yml.includes(`mkdir -p ${dirs.join(" ")}\n          git add ${dirs.join(" ")}\n`));
  // Both jobs start from main as it is, so a run started again sees every signature already given.
  assert.equal(yml.match(/^          ref: main$/gm)?.length, yml.match(/uses: actions\/checkout@/g)?.length);
});

console.log(`${passed} passed`);
