/**
 * What changed between two copies of openapi.json, as one line per difference: the version, each operation added,
 * removed or changed (by method and path), and each shared schema or response added, removed or changed. Order of
 * keys and whitespace do not count. Used by `gen.mjs --drift` to say why the committed copy is behind tickerz.com.
 */
import { isDeepStrictEqual } from "node:util";

const METHODS = ["get", "put", "post", "delete", "patch", "head", "options"];

function operations(spec) {
  const out = new Map();
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    for (const m of METHODS) if (item?.[m]) out.set(`${m.toUpperCase()} ${path}`, { ...item[m], parameters: [...(item.parameters ?? []), ...(item[m].parameters ?? [])] });
  }
  return out;
}

function compare(kind, a, b, lines) {
  for (const k of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    if (!a.has(k)) lines.push(`added ${kind}: ${k}`);
    else if (!b.has(k)) lines.push(`removed ${kind}: ${k}`);
    else if (!isDeepStrictEqual(a.get(k), b.get(k))) lines.push(`changed ${kind}: ${k}`);
  }
}

export function diffSpecs(committed, live) {
  const lines = [];
  if (committed.info?.version !== live.info?.version) lines.push(`version: ${committed.info?.version} -> ${live.info?.version}`);
  compare("operation", operations(committed), operations(live), lines);
  for (const part of ["schemas", "responses", "parameters"]) {
    compare(part.replace(/s$/, ""), new Map(Object.entries(committed.components?.[part] ?? {})), new Map(Object.entries(live.components?.[part] ?? {})), lines);
  }
  if (!lines.length && !isDeepStrictEqual(committed, live)) lines.push("changed: text outside the operations and components (info, servers or tags)");
  return lines;
}
