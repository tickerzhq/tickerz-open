/-
Runs the Lean model of settlement (Settle.settle) on cases read from stdin, one per line:
  question <tab> now <tab> events
  question  number,rule,period,periodEnd,above,decimals,deadline
  events    joined by `|`, each report/provisional/time, with provisional `_` for none
  report    hash,number,rule,period,value,decimals,signedAt,status,settleable,hourly,other,replaces
            with status p, f or c, settleable and hourly 1 or 0, and replaces `_` for none.
Prints the answer, after a yes or a no the hash that decided it, and how many reports were refused. Used by scripts/lean-differential.ts.
-/
import Settle
open Settle

def parseReport (s : String) : Option Report :=
  match s.splitOn "," with
  | [h, n, r, p, v, d, a, st, se, hr, o, re] => do
    let status ← match st with | "p" => some Status.provisional | "f" => some .final | "c" => some .corrected | _ => none
    let replaces ← if re = "_" then some none else re.toNat?.map some
    return ⟨← h.toNat?, ← n.toNat?, ← r.toNat?, ← p.toNat?, ← v.toInt?, ← d.toNat?, ← a.toNat?, status, se == "1", hr == "1", ← o.toNat?, replaces⟩
  | _ => none

def parseSigned (s : String) : Option Signed :=
  match s.splitOn "/" with
  | [r, p, t] => do return ⟨← parseReport r, ← if p = "_" then some none else (parseReport p).map some, ← t.toNat?⟩
  | _ => none

def parseQuestion (s : String) : Option Question :=
  match s.splitOn "," with
  | [n, r, p, e, a, d, l] => do return ⟨⟨← n.toNat?, ← r.toNat?, ← p.toNat?⟩, ← e.toNat?, ← a.toInt?, ← d.toNat?, ← l.toNat?⟩
  | _ => none

/-- How many reports changed nothing: `check` refused them, or what was kept stayed as it was. -/
def refused (seen : List Signed) : Nat :=
  (seen.foldl (fun (store, n) s => match check s with
    | none => (store, n + 1)
    | some e => let next := step store e; (next, if next = store then n + 1 else n)) (([] : List Kept), 0)).2

def runLine (line : String) : String :=
  match line.splitOn "\t" with
  | [q, now, es] =>
    match parseQuestion q, now.toNat?, (if es.isEmpty then some [] else (es.splitOn "|").mapM parseSigned) with
    | some q, some now, some es =>
      let said := match settle q es now with
        | (.yes, some r) => s!"yes {r.hash}"
        | (.no, some r) => s!"no {r.hash}"
        | (.void, _) => "void"
        | (.open, _) => "open"
        | _ => "bad_answer"
      s!"{said}, {refused es} refused"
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
