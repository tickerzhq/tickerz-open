/-
Runs the Lean model of the mirror (Mirror.plan) on cases read from stdin, one per line: OLD, a tab, NEW.
OLD is `-` when the file is not here yet. Each side is rows joined by `;`, each row `period,value,settlement,revised`
with revised 1 or 0. Prints `skip`, `fail`, or the rows it would write in the same form. Used by scripts/lean-differential.ts.
-/
import Mirror
open Mirror

def parseRow (s : String) : Option Row :=
  match s.splitOn "," with
  | [p, v, st, "1"] => some { period := p, value := v, settlement := st, revised := true }
  | [p, v, st, "0"] => some { period := p, value := v, settlement := st, revised := false }
  | _ => none

def parseRows (s : String) : Option (List Row) :=
  if s.isEmpty then some [] else (s.splitOn ";").mapM parseRow

def showRow (r : Row) : String := s!"{r.period},{r.value},{r.settlement},{if r.revised then 1 else 0}"

def runLine (line : String) : String :=
  match line.splitOn "\t" with
  | [o, n] =>
    let old := if o = "-" then some none else (parseRows o).map some
    match old, parseRows n with
    | some old, some newRows =>
      match plan old newRows with
      | .skip => "skip"
      | .fail => "fail"
      | .write rows => ";".intercalate (rows.map showRow)
    | _, _ => "bad_input"
  | _ => "bad_input"

partial def loop (h : IO.FS.Stream) (out : IO.FS.Stream) : IO Unit := do
  let line ← h.getLine
  if line.isEmpty then return
  let l := line.replace "\n" ""
  if !l.isEmpty then out.putStrLn (runLine l)
  loop h out

def main : IO Unit := do
  loop (← IO.getStdin) (← IO.getStdout)
