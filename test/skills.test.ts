/**
 * The agent skills in skills/ (installed with `npx skills add tickerzhq/tickerz-open` and shipped in the Claude Code
 * plugin): each SKILL.md has valid frontmatter, follows the copy rules, and plugin/skills/ is an exact copy of
 * skills/. Plain asserts, no network. Run: node --import tsx test/skills.test.ts
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { skillCopyDiffs } from "../scripts/sync-plugin-skills";
import { copyProblems, skillProblems } from "./skill-rules";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok ${name}`);
}

const skillsDir = path.join(root, "skills");
const folders = readdirSync(skillsDir).filter((f) => statSync(path.join(skillsDir, f)).isDirectory()).sort();

check("the checker accepts a valid skill and names each problem in a bad one", () => {
  const good = "---\nname: read-a-thing\ndescription: Read a thing. Use when someone asks for the thing.\n---\n\n# Body\n";
  assert.deepEqual(skillProblems("read-a-thing", good), []);
  assert.deepEqual(skillProblems("x", "# no frontmatter"), ["no frontmatter between --- lines at the top"]);
  assert.ok(skillProblems("other", good).some((p) => p.includes("is not the folder name")));
  assert.ok(skillProblems("Bad_Name", good.replace("read-a-thing", "Bad_Name")).some((p) => p.includes("lowercase")));
  assert.ok(skillProblems("read-a-thing", good.replace(/description: .*/, `description: Use when ${"x".repeat(1100)}`)).some((p) => p.includes("over 1024")));
  assert.ok(skillProblems("read-a-thing", good.replace(/description: .*/, "description: Reads a thing.")).some((p) => p.includes("when to use")));
  assert.ok(skillProblems("read-a-thing", good.replace("---\n\n", "color: red\n---\n\n")).includes("unknown key color"));
  assert.deepEqual(copyProblems("Fine. `a!b` and ![badge](x)"), []);
  assert.deepEqual(copyProblems("Wow! The first print — here."), ["em or en dash", '"first print"', "exclamation point"]);
});

check("six skills, each a folder with a SKILL.md", () => {
  assert.deepEqual(folders, [
    "forecast-the-next-print",
    "request-a-new-number",
    "settle-a-market-on-tickerz",
    "tickerz-index",
    "unusual-trading-terminal",
    "verify-a-tickerz-number",
  ]);
  for (const f of folders) assert.ok(existsSync(path.join(skillsDir, f, "SKILL.md")), `${f}/SKILL.md`);
});

check("every SKILL.md has valid frontmatter: name is the folder, description says when to use it, 1024 characters at most", () => {
  for (const f of folders) {
    const problems = skillProblems(f, readFileSync(path.join(skillsDir, f, "SKILL.md"), "utf8"));
    assert.deepEqual(problems, [], `${f}: ${problems.join("; ")}`);
  }
});

check("every skill file follows the copy rules", () => {
  for (const f of folders) {
    for (const file of readdirSync(path.join(skillsDir, f), { recursive: true }).map(String).filter((p) => p.endsWith(".md"))) {
      const problems = copyProblems(readFileSync(path.join(skillsDir, f, file), "utf8"));
      assert.deepEqual(problems, [], `${f}/${file}: ${problems.join("; ")}`);
    }
  }
});

check("every MCP tool a skill names is a tool the Tickerz server lists", () => {
  const tools = new Set(["find_index", "list_indices", "get_index", "get_rule", "get_report", "list_feeds", "get_listing_kit", "name_a_number", "arena", "submit_forecast", "get_question", "open_questions", "board", "asset", "base_rate", "receipts", "methodology"]);
  for (const f of folders) {
    const text = readFileSync(path.join(skillsDir, f, "SKILL.md"), "utf8");
    for (const m of text.matchAll(/MCP `([a-z_]+)`/g)) assert.ok(tools.has(m[1]), `${f}: MCP tool ${m[1]}`);
  }
});

check("plugin/skills is an exact copy of skills (npx tsx scripts/sync-plugin-skills.ts)", () => {
  assert.deepEqual(skillCopyDiffs(root), []);
});

check("the plugin README and the repo README name every skill", () => {
  const plugin = readFileSync(path.join(root, "plugin", "README.md"), "utf8");
  const readme = readFileSync(path.join(root, "README.md"), "utf8");
  for (const f of folders) {
    assert.ok(plugin.includes(`\`${f}\``), `plugin/README.md: ${f}`);
    assert.ok(readme.includes(`skills/${f}`), `README.md: ${f}`);
  }
});

console.log(`\n${passed} passed`);
