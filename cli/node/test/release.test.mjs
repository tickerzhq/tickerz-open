// A release publishes both packages from one tag. These are the ways it can go wrong before a registry is asked.
// Run: node test/release.test.mjs (npm test runs it)
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");
const version = JSON.parse(read("cli/node/package.json")).version;
const lock = JSON.parse(read("cli/node/package-lock.json"));
const python = /^version = "(.+?)"$/m.exec(read("cli/python/pyproject.toml"))?.[1];

assert.deepEqual(
  {
    lock: lock.version, lockRoot: lock.packages[""].version,
    core: /VERSION = "(.+?)"/.exec(read("cli/node/src/core.ts"))?.[1],
    python, init: /__version__ = "(.+?)"/.exec(read("cli/python/src/tickerz/__init__.py"))?.[1],
    changelog: /^## (\d+\.\d+\.\d+)/m.exec(read("cli/CHANGELOG.md"))?.[1],
  },
  { lock: version, lockRoot: version, core: version, python: version, init: version, changelog: version },
  "one version everywhere, and the changelog's newest release is it",
);

// npm reads a path with one slash and no ./ as a GitHub repository, so npm would refuse every release.
const workflow = read(".github/workflows/cli-release.yml");
const published = [...workflow.matchAll(/npm publish (\S+)/g)].map((m) => m[1]).filter((p) => p.includes("/"));
assert.deepEqual(published, ["./dist-npm/*.tgz"]);
// Neither registry waits for the other. A version PyPI has already never gets other code: the build checks that before
// any upload, and a pull request checks it before it merges.
for (const job of ["npm", "pypi"]) assert.match(workflow, new RegExp(`\\n {2}${job}:\\n {4}needs: build\\n`), `${job} waits only for the build`);
const guard = workflow.indexOf("- name: If PyPI has this version, it is these files");
assert.ok(guard > workflow.indexOf("python -m build") && guard < workflow.indexOf("\n  npm:\n"), "the build compares its files with PyPI's");
assert.ok(workflow.slice(guard, guard + 400).includes('cli/release/same.sh dist-pypi "$VERSION"'));
assert.ok(read(".github/workflows/cli.yml").includes('cli/release/same.sh dist-pypi "$(cli/release/version.sh)"'));
// npm's 404 means it does not trust the workflow yet. Only that is let through; any other refusal stops the run.
assert.match(workflow, /grep -q "npm error code E404" "\$RUNNER_TEMP\/npm\.txt" \|\| exit 1\n/);

// A new version number on main is what starts a release, and nothing is published by a trial run.
assert.match(workflow, /branches: \[main\]\n {4}paths: \["cli\/node\/package\.json", "cli\/python\/pyproject\.toml"\]/);
assert.equal(workflow.split("if: needs.build.outputs.released == 'false' && (github.event_name == 'push' || inputs.dry_run == false)").length, 3, "both publish jobs skip a trial run and a version already out");
// The tag comes last, after what went out was installed from its registry.
assert.match(workflow, /\n {2}installed:\n {4}needs: \[build, npm, pypi\]\n/);
assert.match(workflow, /\n {2}tag:\n {4}needs: \[build, installed\]\n/);

// A tag that does not match the packages stops the release.
const repo = fileURLToPath(new URL("../../..", import.meta.url));
const checked = (TAG) => spawnSync("bash", [join(repo, "cli/release/version.sh")], { env: { ...process.env, TAG }, encoding: "utf8" });
assert.equal(checked("").stdout.trim(), version);
assert.equal(checked(`cli-v${version}`).status, 0);
assert.equal(checked("cli-v9.9.9").status, 1);
assert.equal(checked("cli-v9.9.9").stdout, "");

// The install back is locked to the hash of the files the run built.
const dir = mkdtempSync(join(tmpdir(), "lock-"));
writeFileSync(join(dir, "tickerz-1.2.3.tgz"), "npm file");
writeFileSync(join(dir, "tickerz-1.2.3-py3-none-any.whl"), "wheel");
execFileSync("node", [join(repo, "cli/release/lock.mjs"), dir, dir, "1.2.3", join(dir, "out")]);
const locked = JSON.parse(readFileSync(join(dir, "out/package-lock.json"), "utf8")).packages["node_modules/tickerz"];
assert.equal(locked.integrity, `sha512-${createHash("sha512").update("npm file").digest("base64")}`);
assert.equal(readFileSync(join(dir, "out/requirements.txt"), "utf8"), `tickerz==1.2.3 --hash=sha256:${createHash("sha256").update("wheel").digest("hex")}\n`);
rmSync(dir, { recursive: true });

console.log("7 passed");
