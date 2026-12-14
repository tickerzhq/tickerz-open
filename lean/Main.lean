/-
Runs the Lean model of countSolanaDay (Recount.countPaged) on cases read from stdin, one per line:
  k lo hi fuel sig sig ...
where each sig is `time:ok` (time an integer or `_` for no block time, ok 1 or 0), newest first.
Prints one line per case: the count, or `cap` when the page cap was reached. Used by lean/Differential.ts.
-/
import Recount
open Recount

def parseSig (tok : String) : Option Sig :=
  match tok.splitOn ":" with
  | [t, o] =>
    let time := if t = "_" then some none else (t.toInt?).map some
    match time, o with
    | some tm, "1" => some { time := tm, ok := true }
    | some tm, "0" => some { time := tm, ok := false }
    | _, _ => none
  | _ => none

def runLine (line : String) : String :=
  match (line.splitOn " ").filter (· ≠ "") with
  | k :: lo :: hi :: fuel :: rest =>
    match k.toNat?, lo.toInt?, hi.toInt?, fuel.toNat?, rest.mapM parseSig with
    | some k, some lo, some hi, some fuel, some sigs =>
      match countPaged k lo hi fuel sigs with
      | some n => toString n
      | none => "cap"
    | _, _, _, _, _ => "bad_input"
  | _ => "bad_input"

partial def loop (h : IO.FS.Stream) (out : IO.FS.Stream) : IO Unit := do
  let line ← h.getLine
  if line.isEmpty then return
  let l := (line.replace "\n" "").replace "\r" ""
  if !l.isEmpty then out.putStrLn (runLine l)
  loop h out

def main : IO Unit := do
  loop (← IO.getStdin) (← IO.getStdout)
