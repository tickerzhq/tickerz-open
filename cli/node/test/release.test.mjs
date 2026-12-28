// A release publishes both packages from one tag. These are the ways it can go wrong before a registry is asked.
// Run: node test/release.test.mjs (npm test runs it)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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

// npm reads a path with one slash and no ./ as a GitHub repository, so the release would fail after PyPI had published.
const workflow = read(".github/workflows/cli-release.yml");
const published = [...workflow.matchAll(/npm publish (\S+)/g)].map((m) => m[1]).filter((p) => p.includes("/"));
assert.deepEqual(published, ["./dist-npm/*.tgz"]);
assert.match(workflow, /\n {2}pypi:\n {4}needs: \[build, npm\]\n/, "PyPI waits for npm");

console.log("3 passed");
