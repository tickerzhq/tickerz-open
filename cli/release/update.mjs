/**
 * Brings both clients in step with cli/openapi.json after `gen.mjs --fetch`, and gives the change a version.
 *
 *   node cli/release/update.mjs <the openapi.json from before> <is the current version released: true or false> <date>
 *
 * The version only moves when the current one is already on npm and PyPI and the client's code changed: a new
 * operation is a minor version, any other change a patch. A change in wording alone waits for the next release.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Every operation by its name, with the parameters its path shares. */
function operations(spec) {
  const out = new Map();
  for (const item of Object.values(spec.paths ?? {})) {
    for (const o of Object.values(item ?? {})) if (o?.operationId) out.set(o.operationId, { ...o, shared: item.parameters ?? [] });
  }
  return out;
}

/** The changelog's line for the difference between two specs. */
export function describe(before, after, date) {
  const a = operations(before), b = operations(after);
  const tick = (names) => names.sort().map((n) => `\`${n}\``).join(", ");
  const added = [...b.keys()].filter((k) => !a.has(k));
  const changed = [...b.keys()].filter((k) => a.has(k) && !isDeepStrictEqual(a.get(k), b.get(k)));
  const was = before.components?.schemas ?? {}, is = after.components?.schemas ?? {};
  const types = Object.keys(is).filter((k) => k in was && !isDeepStrictEqual(was[k], is[k]));
  const parts = [
    added.length && `New: ${tick(added)}.`,
    changed.length && `Changed: ${tick(changed)}.`,
    types.length && `Changed types: ${tick(types)}.`,
  ].filter(Boolean);
  return { added, line: `- From the API on ${date}. ${parts.join(" ") || "Wording only."}` };
}

/** A generated client without its comments: what a program that uses it can notice. */
export const code = (client) => client.split("\n").filter((l) => !/^\s*(\/\/|\/\*\*|#|""")/.test(l)).join("\n");

export function nextVersion(version, { released, added, codeChanged }) {
  if (!released || !codeChanged) return version;
  const [major, minor, patch] = version.split(".").map(Number);
  return added.length ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

/** The line goes at the end of the newest section, or opens a new one when the version moved. */
export function changelog(text, version, next, line, date) {
  const at = text.search(/^## \d/m);
  if (at < 0) throw new Error("cli/CHANGELOG.md has no version heading");
  if (next !== version) return `${text.slice(0, at)}## ${next} (${date})\n\n${line}\n\n${text.slice(at)}`;
  const rest = text.slice(at);
  const end = rest.slice(3).search(/^## \d/m);
  const section = end < 0 ? rest : rest.slice(0, end + 3);
  return `${text.slice(0, at)}${section.trimEnd()}\n${line}\n${end < 0 ? "" : `\n${rest.slice(end + 3)}`}`;
}

function main([beforePath, released, date]) {
  if (!beforePath || !["true", "false"].includes(released) || !/^\d{4}-\d\d-\d\d$/.test(date ?? "")) throw new Error("update.mjs <openapi.json from before> <true|false> <YYYY-MM-DD>");
  const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
  const read = (p) => readFileSync(at(p), "utf8");
  const clients = ["node/src/client.ts", "python/src/tickerz/client.py"];
  const old = clients.map(read);
  execFileSync("node", [at("codegen/gen.mjs")], { stdio: "inherit" });
  const { added, line } = describe(JSON.parse(readFileSync(beforePath, "utf8")), JSON.parse(read("openapi.json")), date);
  const codeChanged = clients.some((p, i) => code(read(p)) !== code(old[i]));
  const version = JSON.parse(read("node/package.json")).version;
  const next = nextVersion(version, { released: released === "true", added, codeChanged });
  if (released === "false" || next !== version) writeFileSync(at("CHANGELOG.md"), changelog(read("CHANGELOG.md"), version, next, line, date));
  if (next !== version) {
    // Each place the version is written, and how many times it is there.
    const places = [
      ["node/package.json", (v) => `"version": "${v}"`, 1],
      ["node/package-lock.json", (v) => `"name": "tickerz",\n  "version": "${v}"`, 1],
      ["node/package-lock.json", (v) => `"name": "tickerz",\n      "version": "${v}"`, 1],
      ["node/src/core.ts", (v) => `VERSION = "${v}"`, 1],
      ["python/pyproject.toml", (v) => `\nversion = "${v}"`, 1],
      ["python/src/tickerz/__init__.py", (v) => `__version__ = "${v}"`, 1],
    ];
    for (const [p, text, times] of places) {
      const parts = read(p).split(text(version));
      if (parts.length !== times + 1) throw new Error(`cli/${p} has the version ${parts.length - 1} times, not ${times}`);
      writeFileSync(at(p), parts.join(text(next)));
    }
  }
  console.log(`${version} -> ${next}: ${line.slice(2)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
