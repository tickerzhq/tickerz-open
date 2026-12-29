/** Compiles the contracts with solc 0.8.30. The settings and the paths are part of the bytecode, so of the addresses. */
import solc from "solc";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const SETTINGS = { optimizer: { enabled: true, runs: 1000000 }, evmVersion: "cancun" };

/** The standard JSON input a block explorer or Sourcify takes to verify a deployed contract. */
export function input(entries) {
  const sources = {};
  const add = (path) => {
    if (sources[path]) return;
    const own = join(here, path);
    const content = readFileSync(existsSync(own) ? own : join(here, "node_modules", path), "utf8");
    sources[path] = { content };
    for (const [, to] of content.matchAll(/^\s*import\s*(?:[^"']*from\s*)?["']([^"']+)["']/gm)) add(to.startsWith(".") ? normalize(join(dirname(path), to)) : to);
  };
  entries.forEach(add);
  return { language: "Solidity", sources, settings: { ...SETTINGS, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] } } } };
}

export function compile(entries) {
  const out = JSON.parse(solc.compile(JSON.stringify(input(entries))));
  const bad = (out.errors ?? []).filter((e) => e.severity === "error" || e.sourceLocation?.file.startsWith("src/"));
  if (bad.length) throw new Error(bad.map((e) => e.formattedMessage).join("\n"));
  const all = {};
  for (const file of Object.values(out.contracts)) for (const [name, c] of Object.entries(file)) {
    all[name] = { abi: c.abi, bytecode: `0x${c.evm.bytecode.object}`, size: c.evm.deployedBytecode.object.length / 2 };
  }
  return all;
}

/** Each contract is compiled from its own file alone, so adding one never moves another's address. */
export const CONTRACTS = readdirSync(join(here, "src")).map((f) => f.slice(0, -4)).filter((n) => n !== "SignedReport").sort();
export const contract = (name) => compile([`src/${name}.sol`])[name];

if (process.argv[1] === fileURLToPath(import.meta.url)) for (const name of CONTRACTS) console.log(name, contract(name).size, "bytes");
