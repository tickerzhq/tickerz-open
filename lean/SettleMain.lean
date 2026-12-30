/-
Runs the Lean models of settlement on cases read from stdin, one per line:
  question <tab> now <tab> events                            Settle.settle
  together <tab> question <tab> now <tab> events <tab> files <tab> ...   Together.pays, one list of files for each recount key
  keys <tab> question <tab> came;until;events <tab> ...      Keys.pays, one stretch for each list
  question  number,rule,period,periodEnd,above,decimals,deadline
  events    joined by `|`, each report/recounted/time, with recounted 1 or 0
  files     joined by `|`, each report/time
  report    hash,number,rule,period,value,decimals,signedAt,status,settleable,replaces
            with status p, f or c, settleable 1 or 0, and replaces `_` for none.
Prints the answer, after a yes or a no the hash that decided it, and in the first form how many reports were refused. Used by scripts/lean-differential.ts.
-/
import Keys
import Together
open Settle

def parseReport (s : String) : Option Report :=
  match s.splitOn "," with
  | [h, n, r, p, v, d, a, st, se, re] => do
    let status ← match st with | "p" => some Status.provisional | "f" => some .final | "c" => some .corrected | _ => none
    let replaces ← if re = "_" then some none else re.toNat?.map some
    return ⟨← h.toNat?, ← n.toNat?, ← r.toNat?, ← p.toNat?, ← v.toInt?, ← d.toNat?, ← a.toNat?, status, se == "1", replaces⟩
  | _ => none

def parseSigned (s : String) : Option Signed :=
  match s.splitOn "/" with
  | [r, p, t] => do return ⟨← parseReport r, p == "1", ← t.toNat?⟩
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

def said : Answer × Option Report → String
  | (.yes, some r) => s!"yes {r.hash}"
  | (.no, some r) => s!"no {r.hash}"
  | (.void, _) => "void"
  | (.open, _) => "open"
  | _ => "bad_answer"

def parseEvents (es : String) : Option (List Signed) := if es.isEmpty then some [] else (es.splitOn "|").mapM parseSigned

def parseStretch (s : String) : Option Keys.Stretch :=
  match s.splitOn ";" with
  | [c, u, es] => do return ⟨← c.toNat?, ← u.toNat?, ← parseEvents es⟩
  | _ => none

def parseFile (s : String) : Option Together.OnFile :=
  match s.splitOn "/" with
  | [r, t] => do return ⟨← parseReport r, ← t.toNat?⟩
  | _ => none

def parseFiles (fs : String) : Option (List Together.OnFile) := if fs.isEmpty then some [] else (fs.splitOn "|").mapM parseFile

/-- A yes or a no of several keys can have no one report behind it. -/
def saidTogether : Option Together.Said → String
  | none => "nobody"
  | some (.yes, none) => "yes"
  | some (.no, none) => "no"
  | some s => said s

def runLine (line : String) : String :=
  match line.splitOn "\t" with
  | "keys" :: q :: ls =>
    match parseQuestion q, ls.mapM parseStretch with
    | some q, some ls => said (Keys.pays q ls)
    | _, _ => "bad_input"
  | "together" :: q :: now :: es :: keys =>
    match parseQuestion q, now.toNat?, parseEvents es, keys.mapM parseFiles with
    | some q, some now, some es, some keys => saidTogether (Together.pays aDay q es keys now)
    | _, _, _, _ => "bad_input"
  | [q, now, es] =>
    match parseQuestion q, now.toNat?, parseEvents es with
    | some q, some now, some es => s!"{said (settle q es now)}, {refused es} refused"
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
