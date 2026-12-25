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
    "list-a-market-on-tickerz",
    "request-a-new-number",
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
  const tools = new Set(["board", "asset", "base_rate", "receipts", "open_questions", "get_question", "get_forecast_questions", "number", "find_index", "list_indices", "get_index", "get_listing_kit", "name_a_number", "get_rule", "get_report", "check_number", "list_feeds", "compare", "verify_close", "signed_numbers", "get_long_term_forecasts", "research", "connections", "search_community_tickers", "methodology", "check_draft", "factory_proof", "get_receipt", "number_at", "revised_numbers", "sheet"]);
  for (const f of folders) {
    const text = readFileSync(path.join(skillsDir, f, "SKILL.md"), "utf8");
    for (const m of text.matchAll(/MCP `([a-z_]+)`/g)) assert.ok(tools.has(m[1]), `${f}: MCP tool ${m[1]}`);
  }
});

const skill = (name: string) => readFileSync(path.join(skillsDir, name, "SKILL.md"), "utf8");

check("number examples use the MCP inputs, including a text claim and the two ways to identify an index", () => {
  const examples = [...skill("tickerz-index").matchAll(/MCP `(number|check_number)` with `(\{[^\n`]+\})`/g)]
    .map(([, name, args]) => ({ name, input: JSON.parse(args) }));
  assert.ok(examples.some((x) => x.name === "number"));
  for (const key of ["ticker", "question"]) {
    assert.ok(examples.some((x) => x.name === "check_number" && x.input[key]), `missing check_number by ${key}`);
  }
  for (const { name, input } of examples) {
    if (name === "number") {
      assert.ok(Object.keys(input).every((k) => ["question", "explain"].includes(k)));
      assert.equal(typeof input.question, "string");
      if ("explain" in input) assert.equal(typeof input.explain, "boolean");
    } else {
      assert.ok(Object.keys(input).every((k) => ["ticker", "question", "claim", "period"].includes(k)));
      assert.notEqual(typeof input.ticker === "string", typeof input.question === "string");
      assert.equal(typeof input.claim, "string");
      if ("period" in input) assert.match(input.period, /^\d{4}-\d{2}(-\d{2})?$/);
    }
  }
});

check("feed coverage is discovered and settlement needs the standing report for that period", () => {
  for (const name of ["tickerz-index", "verify-a-tickerz-number", "list-a-market-on-tickerz"]) {
    const text = skill(name);
    for (const tool of ["list_feeds", "signed_numbers", "get_report"]) assert.ok(text.includes(`\`${tool}\``), `${name}: ${tool}`);
    for (const field of ["period", "report_hash", "disputed", "settleable"]) assert.ok(text.includes(field), `${name}: ${field}`);
    assert.doesNotMatch(text, /only [^\n.]* are signed|publishes \d+ live indexes|means that index is not signed|final 24 hours|final` 24 hours/i);
  }
  const verify = skill("verify-a-tickerz-number");
  assert.match(verify, /no_report/);
  assert.match(verify, /halted/);
  assert.match(verify, /corrected/);
  assert.match(verify, /dispute_url/);
  assert.match(skill("list-a-market-on-tickerz"), /report\.settleable/);
});

check("both lookup guides distinguish period, report, dispute and eligibility, including missing evidence", () => {
  for (const name of ["tickerz-index", "verify-a-tickerz-number"]) {
    const text = skill(name);
    for (const field of ["period_complete", "report_final", "disputed", "settlement_eligible"]) {
      assert.ok(text.includes(`verification.${field}`), `${name}: verification.${field}`);
    }
    assert.match(text, /verification\.disputed[^\n]*null[^\n]*unknown/i);
  }
});

check("the one write tool needs consent, and no skill publishes without an account", () => {
  assert.match(skill("request-a-new-number"), /explicit consent before/i);
  for (const f of folders) assert.doesNotMatch(skill(f), /submit_forecast|handle_key|\bwatch: true\b/, f);
});

check("Arena examples use the advertised read tool and send entries to the site", () => {
  for (const name of ["tickerz-index", "forecast-the-next-print"]) {
    const text = skill(name);
    assert.ok(text.includes("`get_forecast_questions`"));
    const links = text.match(/https:\/\/[^\s)`]+/g)?.map((u) => u.replace(/\.$/, "")) ?? [];
    assert.ok(links.some((u) => u === "https://tickerz.com/arena"), `${name} links the Arena`);
    assert.ok(!text.includes("`arena`"));
  }
});

check("forecast receipts are conditional and display only", () => {
  const text = skill("forecast-the-next-print");
  for (const field of ["receipt_url", "made_at", "issued_at", "display_only", "model_version", "https://tickerz.com/data/engine.json"]) assert.ok(text.includes(field), field);
  assert.match(text, /same run/);
  assert.doesNotMatch(text, /never a printed, signed or settled number|every index's range/i);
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
