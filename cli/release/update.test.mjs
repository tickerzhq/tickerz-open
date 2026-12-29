// The SDKs follow the API by themselves (.github/workflows/sdk-drift.yml). These are the ways that can go wrong.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { changelog, code, describe, gone, nextVersion } from "./update.mjs";

// The version moves only when the current one is out and the code changed.
const v = (released, added, codeChanged) => nextVersion("1.4.2", { released, added, codeChanged });
assert.equal(v(true, ["getX"], true), "1.5.0");
assert.equal(v(true, [], true), "1.4.3");
assert.equal(v(true, [], false), "1.4.2", "new wording alone is not a release");
assert.equal(v(false, ["getX"], true), "1.4.2", "a version nobody has yet takes the change");

// Comments are not code. Everything else is.
assert.equal(code("/** a */\nx: 1;"), code("  /** b */\nx: 1;"));
assert.equal(code('# a\n    """doc"""\nx = 1'), code('# b\n    """other"""\nx = 1'));
assert.notEqual(code("x: 1;"), code("x: 2;"));

// The changelog line names what changed, and lands in the right section.
const spec = (paths, schemas = {}) => ({ paths, components: { schemas } });
const before = spec({ "/a": { get: { operationId: "getA" } }, "/b": { get: { operationId: "getB" } } }, { T: { type: "string" } });
const after = spec({ "/a": { get: { operationId: "getA", summary: "new" } }, "/b": { get: { operationId: "getB" } }, "/c": { get: { operationId: "getC" } } }, { T: { type: "number" } });
const { added, line } = describe(before, after, "2026-12-30");
assert.deepEqual(added, ["getC"]);
assert.equal(line, "- From the API on 2026-12-30. New: `getC`. Changed: `getA`. Changed types: `T`.");
const log = "# Changelog\n\nBoth.\n\n## 1.4.2\n\n- One.\n\n## 1.4.1 (2026-01-01)\n\n- Old.\n";
assert.equal(changelog(log, "1.4.2", "1.4.2", "- Two.", "2026-12-30"), log.replace("- One.\n", "- One.\n- Two.\n"));
assert.equal(changelog(log, "1.4.2", "1.5.0", "- Two.", "2026-12-30"), log.replace("## 1.4.2\n", "## 1.5.0 (2026-12-30)\n\n- Two.\n\n## 1.4.2\n"));

// oasdiff lets these through, and each takes something away from a program that uses the SDK.
assert.deepEqual(gone(before, after), []);
assert.deepEqual(gone(after, before), ["getC"]);
assert.deepEqual(gone(before, spec({ "/a": { get: { operationId: "readA" } }, "/b": { get: { operationId: "getB" } } }, { U: {} })), ["T", "getA"]);

// The whole update, on a copy: a new operation after a release gives one new version in every file, and both clients have it.
const cli = fileURLToPath(new URL("..", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "sdk-"));
cpSync(cli, join(dir, "cli"), { recursive: true, filter: (p) => !["node_modules", "__pycache__", "dist", "tickerz.egg-info"].includes(basename(p)) });
const at = (p) => join(dir, "cli", p);
const live = join(dir, "live.json");
const run = (spec, released = "true") => {
  writeFileSync(live, JSON.stringify(spec));
  return spawnSync("node", [at("release/update.mjs"), released, "2026-12-30", live], { encoding: "utf8" });
};
const versionNow = () => execFileSync("bash", [at("release/version.sh")], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const was = versionNow();
const [major, minor] = was.split(".").map(Number);
const grown = JSON.parse(readFileSync(at("openapi.json"), "utf8"));
const first = Object.values(Object.values(grown.paths)[0]).find((o) => o.operationId);
first.summary = "Other words";
assert.equal(run(grown).status, 0);
assert.equal(versionNow(), was, "wording alone does not move the version");
grown.paths["/brand-new"] = { get: { operationId: "getBrandNew", summary: "A new read", responses: { 200: { description: "ok", content: { "application/json": { schema: { type: "object" } } } } } } };
const want = `${major}.${minor + 1}.0`;
const done = run(grown);
assert.equal(done.status, 0, done.stderr);
assert.equal(versionNow(), want);
const lock = JSON.parse(readFileSync(at("node/package-lock.json"), "utf8"));
assert.deepEqual([lock.version, lock.packages[""].version, /VERSION = "(.+?)"/.exec(readFileSync(at("node/src/core.ts"), "utf8"))[1]], [want, want, want]);
assert.match(readFileSync(at("node/src/client.ts"), "utf8"), /getBrandNew\(\)/);
assert.match(readFileSync(at("python/src/tickerz/client.py"), "utf8"), /def get_brand_new\(self\)/);
assert.match(readFileSync(at("CHANGELOG.md"), "utf8"), new RegExp(`## ${want.replaceAll(".", "\\.")} \\(2026-12-30\\)\n\n- From the API on 2026-12-30\\. New: \`getBrandNew\`\\.`));

// A spec with code in a name stops the update before a client is written, and a renamed method stops it too.
const good = readFileSync(at("node/src/client.ts"), "utf8");
assert.notEqual(run({ ...grown, paths: { ...grown.paths, "/bad": { get: { operationId: "a() {} evil", responses: {} } } } }).status, 0);
assert.equal(readFileSync(at("node/src/client.ts"), "utf8"), good);
writeFileSync(at("openapi.json"), JSON.stringify(grown));
const name = first.operationId;
first.operationId = "someOtherName";
const renamed = run(grown);
assert.notEqual(renamed.status, 0);
assert.match(renamed.stderr, new RegExp(`the SDKs would lose ${name}`));
assert.equal(versionNow(), want);
rmSync(dir, { recursive: true });

// The job that can write runs no installed code, and the files it commits leave the first job before any is installed.
const jobs = Object.fromEntries(readFileSync(new URL("../../.github/workflows/sdk-drift.yml", import.meta.url), "utf8").split("\njobs:")[1].split(/\n(?= {2}[a-z]+:\n {4})/).slice(1).map((j) => [j.trim().split(":")[0], j]));
assert.deepEqual(Object.keys(jobs), ["update", "commit", "release", "report"]);
assert.ok(jobs.update.indexOf("upload-artifact") < jobs.update.indexOf("npm ci") && jobs.update.indexOf("upload-artifact") < jobs.update.indexOf("go install"));
assert.doesNotMatch(jobs.update, /: write/);
assert.ok(["registry.npmjs.org/tickerz/", "pypi.org/pypi/tickerz/"].every((u) => jobs.update.includes(u)), "a version on either registry is taken");
for (const name of ["commit", "release", "report"]) {
  assert.doesNotMatch(jobs[name], /npm |pip|node |go install/, `${name} runs nothing installed`);
  assert.match(jobs[name], /github\.ref == 'refs\/heads\/main' && inputs\.dry_run != true/, `${name} runs only on main, and not in a trial run`);
}
assert.match(jobs.update, /breaking "\$RUNNER_TEMP\/before\.json" cli\/openapi\.json --fail-on ERR/);
assert.doesNotMatch(jobs.update, /update\.mjs[^\n]*\|/, "a pipe hides a failure");
assert.doesNotMatch(jobs.update, /--fetch/, "the generator would write over the clients before update.mjs has read them");
assert.match(jobs.commit, /ref: \$\{\{ github\.sha \}\}/, "the files go on the commit they were made from");

// Each registry gets its upload on its own, and the tag waits for both.
const release = Object.fromEntries(readFileSync(new URL("../../.github/workflows/cli-release.yml", import.meta.url), "utf8").split("\njobs:")[1].split(/\n(?= {2}[a-z]+:\n {4})/).slice(1).map((j) => [j.trim().split(":")[0], j]));
for (const name of ["npm", "pypi"]) assert.match(release[name], /\n {4}needs: build\n/, `${name} waits for no other registry`);
assert.match(release.installed, /needs: \[build, npm, pypi\]/);
assert.match(release.tag, /needs: \[build, installed\]/);
assert.match(release.build, /select\(\.packagetype == "bdist_wheel"\)/, "a version PyPI has gets no other code");
console.log("update: ok");
