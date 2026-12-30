/-
Runs the Lean model of countSolanaDay (Recount.countPaged) on cases read from stdin, one per line:
  k lo hi fuel sig sig ...
where each sig is `time:ok` (time an integer or `_` for no block time, ok 1 or 0), newest first.
Prints one line per case: the count, or `cap` when the page cap was reached. A line that begins with `whole` runs
the whole-day read (Recount.countWhole) and may also print `error start_not_after_day_end` or
`error history_ends_inside_day`. A line that begins with `again` runs the co-sign rule (Recount.judgeAgain):
  again listed,ofIt,mine,good count signed now signedAt firstAt limit
where the first four are 1 or 0 and the count or the limit is `_` for none. It prints the outcome. Used by scripts/lean-differential.ts.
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

def runCase (whole : Bool) : List String → String
  | k :: lo :: hi :: fuel :: rest =>
    match k.toNat?, lo.toInt?, hi.toInt?, fuel.toNat?, rest.mapM parseSig with
    | some k, some lo, some hi, some fuel, some sigs =>
      if whole then
        match countWhole k lo hi fuel sigs with
        | .count n => toString n
        | .cap => "cap"
        | .startNotAfterDayEnd => "error start_not_after_day_end"
        | .historyEndsInsideDay => "error history_ends_inside_day"
      else
        match countPaged k lo hi fuel sigs with
        | some n => toString n
        | none => "cap"
    | _, _, _, _, _ => "bad_input"
  | _ => "bad_input"

def runAgain : List String → String
  | [facts, count, signed, now, signedAt, firstAt, limit] =>
    let bit := fun s => if s = "1" then some true else if s = "0" then some false else none
    match (facts.splitOn ",").mapM bit, now.toInt?, signedAt.toInt?, firstAt.toInt?, limit == "_", limit.toInt? with
    | some [l, o, m, g], some now, some signedAt, some firstAt, noLimit, lim =>
      if !noLimit && lim.isNone then "bad_input" else
      match judgeAgain ⟨l, o, m, g⟩ (if count = "_" then none else some count) signed now signedAt firstAt lim with
      | .cosigned => "cosigned"
      | .dispute => "dispute"
      | .late => "late"
    | _, _, _, _, _, _ => "bad_input"
  | _ => "bad_input"

def runLine (line : String) : String :=
  match (line.splitOn " ").filter (· ≠ "") with
  | "whole" :: rest => runCase true rest
  | "again" :: rest => runAgain rest
  | toks => runCase false toks

partial def loop (h : IO.FS.Stream) (out : IO.FS.Stream) : IO Unit := do
  let line ← h.getLine
  if line.isEmpty then return
  let l := (line.replace "\n" "").replace "\r" ""
  if !l.isEmpty then out.putStrLn (runLine l)
  loop h out

def main : IO Unit := do
  loop (← IO.getStdin) (← IO.getStdout)
