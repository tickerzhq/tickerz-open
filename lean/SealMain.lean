/-
Runs the Lean model of the seal (Seal.firstPrint and Seal.verdict) on cases read from stdin, one per line.
  F <tab> key <tab> seals      seals joined by `|`, each `day;digest;rows`, rows `-` when unreadable, else joined by
                               `~`, each `ticker,period,value` with value `_` when null or not a number.
                               Prints `none` or `value,day,digest`.
  V <tab> day <tab> fields     textDigest|published|kindOk|parsedDay|proofDay|text|rebuilt|otsDigest|otsSame, `_` for
                               none, kindOk 1 or 0, otsSame 1, 0 or `_`. Prints `pass` or `fail`.
Used by scripts/lean-differential.ts.
-/
import Seal
open Seal

def opt (s : String) : Option String := if s = "_" then none else some s

def parseRow (s : String) : Option Row :=
  match s.splitOn "," with
  | [t, p, v] => some { ticker := t, period := p, value := if v = "_" then none else v.toInt? }
  | _ => none

def parseSeal (s : String) : Option Seal :=
  match s.splitOn ";" with
  | [d, g, "-"] => some { day := d, digest := g, rows := none }
  | [d, g, ""] => some { day := d, digest := g, rows := some [] }
  | [d, g, rs] => ((rs.splitOn "~").mapM parseRow).map fun rows => { day := d, digest := g, rows := some rows }
  | _ => none

def runLine (line : String) : String :=
  match line.splitOn "\t" with
  | ["F", k, ss] =>
    match (if ss.isEmpty then some [] else (ss.splitOn "|").mapM parseSeal) with
    | some seals =>
      match firstPrint seals k with
      | some fp => s!"{fp.value},{fp.day},{fp.digest}"
      | none => "none"
    | none => "bad_input"
  | ["V", day, fs] =>
    match fs.splitOn "|" with
    | [td, pub, kind, pd, prd, tx, rb, od, same] =>
      let otsSame : Option Bool := if same = "_" then none else some (same == "1")
      let r : Reading := ⟨opt td, pub, kind == "1", opt pd, prd, opt tx, opt rb, opt od, otsSame⟩
      if verdict r day then "pass" else "fail"
    | _ => "bad_input"
  | _ => "bad_input"

partial def loop (h : IO.FS.Stream) (out : IO.FS.Stream) : IO Unit := do
  let line ← h.getLine
  if line.isEmpty then return
  let l := line.replace "\n" ""
  if !l.isEmpty then out.putStrLn (runLine l)
  loop h out

def main : IO Unit := do
  loop (← IO.getStdin) (← IO.getStdout)
