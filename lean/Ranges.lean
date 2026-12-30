/-
What a market whose outcomes are ranges of a number pays: `initializeReporterModule` and `resultOf` in
evm/src/TickerzReporter.sol, the reporter for Polymarket's Protocol V2.

What the model is given and does not check itself: which signed number the question takes and when, and whether it is
void. That is evm/src/TickerzResolver.sol, whose rule is lean/Settle.lean. Dates, who may call and the hash of the terms
are tested in evm/test/reporter.test.ts.
-/
namespace Ranges

/-- The kinds of market, in the order Polymarket numbers them. -/
inductive Kind where
  | yesNo
  | oneByOne
  | atOnce
  | ladder
  | ladderOneByOne
deriving DecidableEq, Repr

/-- What `report` does: sends a result, or refuses. -/
inductive Answer where
  | result (n : Nat)
  | void
  | noSuchRange
deriving DecidableEq, Repr

/-- All of the stake, in millionths. -/
def whole : Nat := 1000000

/-- The lines run upward, each above the one before. -/
def ascending : List Int → Bool
  | a :: b :: rest => a < b && ascending (b :: rest)
  | _ => true

/-- Whether a market with these lines and this many slots is taken. A yes or no market's id says 0 slots. -/
def opens (kind : Kind) (slots : Nat) (lines : List Int) : Bool :=
  ascending lines && lines ≠ [] && match kind with
    | .yesNo => lines.length = 1
    | .oneByOne | .atOnce => lines.length + 1 ≤ slots
    | .ladder | .ladderOneByOne => lines.length + 1 = slots

/-- How many lines, from the lowest, the number is above. -/
def winner : List Int → Int → Nat
  | [], _ => 0
  | l :: rest, v => if l < v then winner rest v + 1 else 0

/-- `resultOf` for one condition of a market. `number` is none when the question is void. -/
def resultOf (kind : Kind) (slots : Nat) (lines : List Int) (range : Nat) (number : Option Int) : Answer :=
  if lines.length < range && slots ≤ range then .noSuchRange
  else match number, kind with
    | none, .yesNo => .result (whole / 2)
    | none, _ => .void
    | some v, .yesNo => .result (if winner lines v = 1 then whole else 0)
    | some v, .oneByOne | some v, .ladderOneByOne => .result (if winner lines v = range then whole else 0)
    | some v, .atOnce | some v, .ladder => .result (winner lines v)

/-! ### The lines -/

theorem whole_is : whole = 1000000 := rfl

theorem ascending_iff (lines : List Int) : ascending lines = true ↔ lines.Pairwise (· < ·) := by
  induction lines with
  | nil => simp [ascending]
  | cons a rest ih =>
    cases rest with
    | nil => simp [ascending]
    | cons b more =>
      simp only [ascending, Bool.and_eq_true, decide_eq_true_eq, ih, List.pairwise_cons]
      constructor
      · rintro ⟨hab, hb, hm⟩
        refine ⟨fun x hx => ?_, hb, hm⟩
        rcases List.mem_cons.mp hx with rfl | hx
        · exact hab
        · exact Int.lt_trans hab (hb x hx)
      · rintro ⟨ha, hb, hm⟩
        exact ⟨ha b (List.mem_cons_self ..), hb, hm⟩

/-- A market is taken if and only if its lines run upward and its slots fit its ranges: one line for yes or no, a slot
for every range otherwise, and on a ladder none to spare. -/
theorem opens_iff (kind : Kind) (slots : Nat) (lines : List Int) : opens kind slots lines = true ↔
    lines.Pairwise (· < ·) ∧ lines ≠ [] ∧ match kind with
      | .yesNo => lines.length = 1
      | .oneByOne | .atOnce => lines.length + 1 ≤ slots
      | .ladder | .ladderOneByOne => lines.length + 1 = slots := by
  cases kind <;> simp [opens, ascending_iff, and_assoc]

/-! ### Which range wins -/

theorem winner_le (lines : List Int) (v : Int) : winner lines v ≤ lines.length := by
  induction lines with
  | nil => simp [winner]
  | cons l rest ih => simp only [winner]; split <;> simp <;> omega

/-- The number is above exactly the lines below the winning range. So it is in that range: above every line under it and
at or below every line over it. -/
theorem the_number_is_in_the_winner {lines : List Int} (h : lines.Pairwise (· < ·)) (v : Int) (k : Nat) (hk : k < lines.length) :
    lines[k] < v ↔ k < winner lines v := by
  induction lines generalizing k with
  | nil => simp at hk
  | cons l rest ih =>
    obtain ⟨hl, hr⟩ := List.pairwise_cons.mp h
    simp only [winner]
    split
    · rename_i hv
      cases k with
      | zero => simpa using hv
      | succ k => simpa using ih hr k (by simpa using hk)
    · rename_i hv
      cases k with
      | zero => simpa using hv
      | succ k =>
        have hk' : k < rest.length := by simpa using hk
        have := hl rest[k] (List.getElem_mem hk')
        simp only [List.getElem_cons_succ, Nat.not_lt_zero, iff_false]
        omega

/-! ### What it pays -/

/-- A market whose ranges resolve one by one: the winner is one of its slots, it pays all of the stake, and every other
slot, a spare one too, pays nothing. None of them is refused. -/
theorem exactly_one_range_wins {kind : Kind} (hkind : kind = .oneByOne ∨ kind = .ladderOneByOne) {slots : Nat} {lines : List Int}
    (h : opens kind slots lines = true) (v : Int) :
    winner lines v < slots ∧ ∀ range, range < slots →
      resultOf kind slots lines range (some v) = .result (if range = winner lines v then whole else 0) := by
  have hw := winner_le lines v
  have hs := ((opens_iff kind slots lines).mp h).2.2
  have hroom : lines.length + 1 ≤ slots := by rcases hkind with rfl | rfl <;> simp at hs <;> omega
  refine ⟨by omega, fun range hr => ?_⟩
  have hn : ¬ slots ≤ range := by omega
  rcases hkind with rfl | rfl <;> simp [resultOf, hn, eq_comm]

/-- A market whose ranges resolve at once is told the same winner, and it is one of its slots. -/
theorem at_once_names_the_winner {kind : Kind} (hkind : kind = .atOnce ∨ kind = .ladder) {slots : Nat} {lines : List Int}
    (h : opens kind slots lines = true) (v : Int) :
    resultOf kind slots lines 0 (some v) = .result (winner lines v) ∧ winner lines v < slots := by
  have hw := winner_le lines v
  have hs := ((opens_iff kind slots lines).mp h).2.2
  rcases hkind with rfl | rfl <;> simp at hs <;> exact ⟨by simp [resultOf], by omega⟩

/-- Yes or no: all of it when the number is above the line, nothing when it is not. -/
theorem yes_above_the_line (slots : Nat) (line v : Int) :
    resultOf .yesNo slots [line] 0 (some v) = .result (if line < v then whole else 0) := by
  by_cases h : line < v <;> simp [resultOf, winner, h]

/-- A void number names no winner: a yes or no market pays both sides half, and one with ranges is refused. -/
theorem void_names_no_winner (kind : Kind) (slots : Nat) (lines : List Int) (range : Nat) (h : range ≤ lines.length ∨ range < slots) :
    resultOf kind slots lines range none = if kind = .yesNo then .result 500000 else .void := by
  have hn : ¬ (lines.length < range ∧ slots ≤ range) := by omega
  cases kind <;> simp [resultOf, hn, whole]

/-- A condition past both the ranges and the slots is refused, whatever the number. -/
theorem past_the_slots_is_refused (kind : Kind) (slots : Nat) (lines : List Int) (range : Nat) (number : Option Int) :
    resultOf kind slots lines range number = .noSuchRange ↔ lines.length < range ∧ slots ≤ range := by
  unfold resultOf
  split
  · simp_all
  · rename_i h
    cases number <;> cases kind <;> simp_all

end Ranges
