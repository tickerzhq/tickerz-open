/-
Runs the Lean model of settlement (Settle.settle) on cases read from stdin, one per line:
  question <tab> now <tab> events
  question  number,rule,period,periodEnd,above,decimals,deadline
  events    joined by `|`, each hash,number,rule,period,value,decimals,signedAt,status,settleable,replaces,recounted,time
            with status p, f or c, settleable and recounted 1 or 0, and replaces `_` for none.
Prints the answer, and after a yes or a no the hash that decided it. Used by scripts/lean-differential.ts.
-/
import Settle
open Settle

def parseEvent (s : String) : Option Event :=
  match s.splitOn "," with
  | [h, n, r, p, v, d, a, st, se, re, rc, t] => do
    let status ← match st with | "p" => some Status.provisional | "f" => some .final | "c" => some .corrected | _ => none
    let replaces ← if re = "_" then some none else re.toNat?.map some
    return ⟨⟨← h.toNat?, ← n.toNat?, ← r.toNat?, ← p.toNat?, ← v.toInt?, ← d.toNat?, ← a.toNat?, status, se == "1", replaces⟩, rc == "1", ← t.toNat?⟩
  | _ => none

def parseQuestion (s : String) : Option Question :=
  match s.splitOn "," with
  | [n, r, p, e, a, d, l] => do return ⟨⟨← n.toNat?, ← r.toNat?, ← p.toNat?⟩, ← e.toNat?, ← a.toInt?, ← d.toNat?, ← l.toNat?⟩
  | _ => none

def runLine (line : String) : String :=
  match line.splitOn "\t" with
  | [q, now, es] =>
    match parseQuestion q, now.toNat?, (if es.isEmpty then some [] else (es.splitOn "|").mapM parseEvent) with
    | some q, some now, some es =>
      match settle q es now with
      | (.yes, some r) => s!"yes {r.hash}"
      | (.no, some r) => s!"no {r.hash}"
      | (.void, _) => "void"
      | (.open, _) => "open"
      | _ => "bad_answer"
    | _, _, _ => "bad_input"
  | _ => "bad_input"

partial def loop (h : IO.FS.Stream) (out : IO.FS.Stream) : IO Unit := do
  let line ← h.getLine
  if line.isEmpty then return
  let l := line.replace "\n" ""
  if !l.isEmpty then out.putStrLn (runLine l)
  loop h out

def main : IO Unit := do
  loop (← IO.getStdin) (← IO.getStdout)
