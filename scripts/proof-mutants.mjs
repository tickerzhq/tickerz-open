#!/usr/bin/env node
/**
 * Do the proofs notice when the program is wrong?
 *
 * A checked proof says a theorem follows from its definitions. It does not say the theorem pins the program down. This
 * makes one small mistake at a time in a Lean file's definitions (< for ≤, && for ||, a constant off by one), and
 * checks the file again with its theorems untouched.
 *
 *   SURVIVES  Lean accepts every theorem about the wrong program. So those theorems cannot tell it from the right one.
 *             Either the change makes no difference, or no theorem states what broke. A person reads each one.
 *   noticed   Some proof no longer checks. Weaker: the theorem may be false now, or its proof may only be brittle.
 *   invalid   The changed definition is not valid Lean. Not counted.
 *
 *   node scripts/proof-mutants.mjs lean/Seal.lean [more.lean]      list what survives
 *   node scripts/proof-mutants.mjs --known lean/mutants.json FILES exit 1 on a survivor that file does not explain
 *
 * Only files that import nothing but Lean's core library. No dependencies; needs `lean` on PATH.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The source with comments and strings blanked out, every other character in place. */
export function blank(src) {
  const out = [...src];
  let i = 0;
  const wipe = (to) => { for (; i < to; i++) if (out[i] !== "\n") out[i] = " "; };
  while (i < out.length) {
    if (out[i] === "/" && out[i + 1] === "-") {
      let depth = 0, j = i;
      do {
        if (out[j] === "/" && out[j + 1] === "-") { depth++; j += 2; }
        else if (out[j] === "-" && out[j + 1] === "/") { depth--; j += 2; }
        else j++;
      } while (depth > 0 && j < out.length);
      wipe(j);
    } else if (out[i] === "-" && out[i + 1] === "-") {
      let j = i;
      while (j < out.length && out[j] !== "\n") j++;
      wipe(j);
    } else if (out[i] === '"') {
      let j = i + 1;
      while (j < out.length && out[j] !== '"') j += out[j] === "\\" ? 2 : 1;
      wipe(j + 1);
    } else if (out[i] === "'" && (out[i + 2] === "'" || (out[i + 1] === "\\" && out[i + 3] === "'"))) {
      wipe(i + (out[i + 1] === "\\" ? 4 : 3));
    } else i++;
  }
  return out.join("");
}

const SWAPS = [
  [/ < /g, " ≤ "], [/ ≤ /g, " < "], [/ > /g, " ≥ "], [/ ≥ /g, " > "],
  [/ = /g, " ≠ "], [/ ≠ /g, " = "], [/ == /g, " != "], [/ != /g, " == "],
  [/ && /g, " || "], [/ \|\| /g, " && "], [/ ∧ /g, " ∨ "], [/ ∨ /g, " ∧ "],
  [/ \+ /g, " - "], [/ - /g, " + "], [/\btrue\b/g, "false"], [/\bfalse\b/g, "true"],
  [/\.all\b/g, ".any"], [/\.any\b/g, ".all"], [/(?<![\w!])!(?=[\w(])/g, ""],
  [/(?<![\w.])\d+(?![\w.])/g, (n) => String(Number(n) + 1)],
];

/** Every definition body: [start, end) offsets and the name. Propositions are left alone: they are statements. */
export function definitions(src) {
  const code = [...blank(src)].join("");
  const found = [];
  const head = /^(?:@\[[^\]]*\]\s*)?(?:private |protected |partial )*(?:def|abbrev)\s+(\S+)/gm;
  for (let m; (m = head.exec(code)); ) {
    const after = code.slice(m.index + m[0].length);
    const stop = after.search(/^\S/m);
    const end = stop < 0 ? code.length : m.index + m[0].length + stop;
    const text = code.slice(m.index, end);
    const body = text.search(/:=|^\s+\|/m);
    if (body < 0 || /:\s*Prop\s*$/.test(text.slice(0, body))) continue;
    const skip = text.startsWith(":=", body) ? 2 : 0;
    found.push({ name: m[1], start: m.index + body + skip, end });
  }
  return found;
}

/** Every one-place change to a definition, as { name, line, was, now, src }. */
export function mutants(src) {
  // Offsets are in UTF-16 units for both strings; blank() keeps characters outside the BMP out of the way of that.
  const code = blank(src);
  if (code.length !== src.length) throw new Error("offsets moved");
  const out = [];
  for (const d of definitions(src)) {
    const text = code.slice(d.start, d.end);
    for (const [from, to] of SWAPS) {
      for (const m of text.matchAll(from)) {
        const at = d.start + m.index;
        const next = typeof to === "string" ? to : to(m[0]);
        const line = src.slice(0, at).split("\n").length;
        const changed = src.slice(0, at) + next + src.slice(at + m[0].length);
        out.push({ name: d.name, line, was: src.split("\n")[line - 1].trim(), now: changed.split("\n")[line - 1].trim(), src: changed,
          lines: [src.slice(0, d.start).split("\n").length, src.slice(0, d.end).trimEnd().split("\n").length] });
      }
    }
  }
  return out;
}

/** survives, noticed or invalid, from Lean's exit code and messages. */
export function judge(code, output, lines) {
  if (code === 0) return "survives";
  const first = output.match(/:(\d+):\d+: error/);
  if (first && Number(first[1]) <= lines[1]) return "invalid";
  return "noticed";
}

/** The exit code: with a known list, even an empty one, a survivor it does not explain or an entry that is stale fails. */
export function exitCode(known, unexplained, stale) {
  return known && (unexplained || stale) ? 1 : 0;
}

function lean(file, cwd, limit) {
  return new Promise((resolve, reject) => {
    // A proof can import another one here, once `lake build` has built it.
    const p = spawn("lean", [file], { cwd, env: { ...process.env, LEAN_PATH: path.join(cwd, ".lake", "build", "lib", "lean") } });
    let output = "";
    const timer = setTimeout(() => p.kill("SIGKILL"), limit);
    p.stdout.on("data", (d) => (output += d));
    p.stderr.on("data", (d) => (output += d));
    p.on("error", reject);
    p.on("close", (code) => { clearTimeout(timer); resolve({ code: code ?? 124, output }); });
  });
}

async function main(argv) {
  const files = [];
  let known = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--known") known = JSON.parse(readFileSync(argv[++i], "utf8"));
    else files.push(argv[i]);
  }
  if (!files.length) throw new Error("name at least one .lean file");
  const dir = mkdtempSync(path.join(tmpdir(), "proof-mutants-"));
  let unexplained = 0;
  const used = new Set();
  try {
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      const cwd = path.dirname(path.resolve(file)); // so elan picks this folder's toolchain
      const base = await lean(path.resolve(file), cwd, 300_000);
      if (base.code !== 0 || /declaration uses .?sorry/.test(base.output)) throw new Error(`${file} does not check as it is:\n${base.output.slice(0, 800)}`);
      const all = mutants(src);
      let next = 0;
      const work = async () => {
        while (next < all.length) {
          const n = next++;
          const target = path.join(dir, `m${n}.lean`);
          writeFileSync(target, all[n].src);
          const r = await lean(target, cwd, 120_000);
          all[n].verdict = judge(r.code, r.output, all[n].lines);
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, work));
      const count = (v) => all.filter((m) => m.verdict === v).length;
      console.log(`${file}: ${count("survives") + count("noticed")} wrong programs, ${count("noticed")} noticed, ${count("survives")} survive (${count("invalid")} not valid Lean)`);
      for (const m of all.filter((x) => x.verdict === "survives")) {
        const key = `${path.basename(file)} ${m.name}: ${m.now}`;
        used.add(key);
        if (!known?.[key]) unexplained++;
        console.log(`  SURVIVES line ${m.line}, ${m.name}\n    was ${m.was}\n    now ${m.now}${known?.[key] ? `\n    why ${known[key]}` : ""}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (!known) return exitCode(known, unexplained, 0);
  const stale = Object.keys(known).filter((k) => !used.has(k) && files.some((f) => k.startsWith(path.basename(f) + " ")));
  for (const k of stale) console.log(`stale: ${k} no longer survives, take it out`);
  if (unexplained) console.log(`${unexplained} survivors are not explained`);
  return exitCode(known, unexplained, stale.length);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
