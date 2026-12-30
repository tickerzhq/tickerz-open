/-
Runs lean/Ranges.lean on cases from standard input, one a line, for scripts/lean-differential.ts:
kind slots range number line line ...
`kind` is Polymarket's number for it, 0 to 4, and `number` is "void" for a void question. It answers with one line each:
"refused" for a market that is not taken, else the result, "void" or "none" for a condition that does not exist.
-/
import Ranges
open Ranges

def kindOf : String → Option Kind
  | "0" => some .yesNo
  | "1" => some .oneByOne
  | "2" => some .atOnce
  | "3" => some .ladder
  | "4" => some .ladderOneByOne
  | _ => none

def answer (line : String) : Option String := do
  match (line.splitOn " ") with
  | kind :: slots :: range :: number :: lines =>
    let kind ← kindOf kind
    let slots ← slots.toNat?
    let range ← range.toNat?
    let number ← if number = "void" then some none else number.toInt?.map some
    let lines ← lines.mapM String.toInt?
    if !opens kind slots lines then return "refused"
    return match resultOf kind slots lines range number with
      | .result n => toString n
      | .void => "void"
      | .noSuchRange => "none"
  | _ => none

partial def loop (h : IO.FS.Stream) : IO Unit := do
  let line := (← h.getLine).trimAscii.toString
  if line.isEmpty then return
  IO.println ((answer line).getD "bad line")
  loop h

def main : IO Unit := do loop (← IO.getStdin)
