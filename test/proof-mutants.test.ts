/**
 * scripts/proof-mutants.mjs: where it looks, what it changes and how it reads Lean's answer. No Lean needed; CI runs
 * the real thing (lean.yml). Run: node --import tsx test/proof-mutants.test.ts
 */
import assert from "node:assert/strict";
// @ts-expect-error plain JavaScript, no types
import { blank, definitions, exitCode, judge, mutants } from "../scripts/proof-mutants.mjs";

let passed = 0;
const check = (name: string, f: () => void) => { f(); passed++; };

const src = `/- a < b in a comment -/
def small (a b : Nat) : Bool := a < b -- not a < b
def quoted : String := "a < b"
def Sorted (l : List Nat) : Prop :=
  l.length < 3
def pick : Nat → Bool
  | 0 => true
  | _ => false
theorem t (a b : Nat) (h : a < b) : small a b = true := by simp [small, h]
`;

check("comments, strings and characters are blanked and nothing moves", () => {
  const b: string = blank(src);
  assert.equal(b.length, src.length);
  assert.equal(b.split("a < b").length - 1, 2); // the definition and the theorem
  assert.equal(blank("x '\\n' '<' y").trim().replace(/ +/g, " "), "x y");
});
check("definitions are found and propositions are left alone", () => {
  assert.deepEqual(definitions(src).map((d: { name: string }) => d.name), ["small", "quoted", "pick"]);
});
check("each mutant is one change inside a definition, never in a theorem", () => {
  const all = mutants(src) as { name: string; line: number; now: string; src: string }[];
  assert.deepEqual(all.map((m) => `${m.line} ${m.now}`), [
    "2 def small (a b : Nat) : Bool := a ≤ b -- not a < b",
    "7 | 0 => false",
    "8 | _ => true",
    "7 | 1 => true",
  ]);
  for (const m of all) assert.ok(m.src.endsWith(src.slice(src.indexOf("theorem"))));
});
check("an error inside the changed definition is not valid Lean, one after it is a proof that noticed", () => {
  assert.equal(judge(0, "", [2, 4]), "survives");
  assert.equal(judge(1, "m.lean:3:7: error: type mismatch", [2, 4]), "invalid");
  assert.equal(judge(1, "m.lean:9:2: error: unsolved goals", [2, 4]), "noticed");
  assert.equal(judge(124, "", [2, 4]), "noticed");
});
check("an empty known list still fails on a survivor; no list only reports", () => {
  assert.equal(exitCode({}, 1, 0), 1);
  assert.equal(exitCode({}, 0, 0), 0);
  assert.equal(exitCode({ "a": "why" }, 0, 1), 1);
  assert.equal(exitCode(null, 1, 0), 0);
});
console.log(`${passed} passed`);
