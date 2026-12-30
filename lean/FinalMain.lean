import Final
open Final

/-
The final-signature model as a program. scripts/lean-differential.ts runs it beside `signFinals`, `cosignFinal` and
`turn` on the same reports.

Input, one case a line, one of:
  run <tab> runs joined with ;   each run: now=reports joined with |   each report: period,report,facts,signedAt,firstAt
      facts: eleven digits, 1 or 0, in the order of `Facts` without its two times
      prints what each report was judged at its run, then the signatures given
  turn <tab> tick,newest,within <tab> each report's own number, joined with ,    prints the places asked for
-/

def parseAsked (s : String) : Option Asked :=
  match s.splitOn "," with
  | [p, r, fs, at', first] =>
    match fs.toList.map (· == '1') with
    | [a, b, c, d, e, g, w, h, i, j, k] => do
      return ⟨← p.toNat?, ← r.toNat?, ⟨a, b, c, d, e, g, w, ← at'.toNat?, ← first.toNat?, h, i, j, k⟩⟩
    | _ => none
  | _ => none

def parseRun (s : String) : Option (Nat × List Asked) :=
  match s.splitOn "=" with
  | [now, rs] => do return (← now.toNat?, ← (if rs.isEmpty then some [] else (rs.splitOn "|").mapM parseAsked))
  | _ => none

def said : Verdict → String
  | .signed => "signed"
  | .not r => r

def runLine (line : String) : String :=
  match line.splitOn "\t" with
  | ["run", rs] =>
    match (rs.splitOn ";").mapM parseRun with
    | some rs =>
      let judged := rs.flatMap fun (now, asked) => asked.map fun a => said (judge a.facts now)
      s!"{" ".intercalate judged} / {" ".intercalate ((runs rs []).map fun g => s!"{g.period}:{g.report}")}"
    | none => "bad_input"
  | ["turn", t, l] =>
    match (t.splitOn ",").mapM String.toNat?, (if l.isEmpty then some [] else (l.splitOn ",").mapM String.toNat?) with
    | some [tick, newest, within], some own => " ".intercalate ((turn own.zipIdx tick newest within (·.1)).map (toString ·.2))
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
