/-
What a question pays when the signing keys can change (KEYS.md), stated and proved in Lean 4 (core only, no Mathlib).

The code this models:
  src/keysetSettle.ts    settleUnder: the key lists one after the other, and what each one decides

The model starts after `under`: each stretch has the reports as its list leaves them, from the moment each one counts.
Which signatures of a closed key count, what the log holds, Bitcoin and whether the log is fresh are not modelled.
Settle.lean decides inside a stretch, with a longer wait. Times are UTC seconds.

scripts/lean-differential.ts checks that this and keysetSettle.ts give the same answer on lists, logs and reports made at
random.
-/
import Settle

namespace Keys
open Settle

/-- When a number recounted at `at'` can decide something: three days later, or three days after the list in force came,
whichever is later. -/
def threeDays (came : Nat) (at' : Nat) : Nat := max at' came + 3 * 86400

/-- The time one list is in force: since when, until when anything can be decided under it, and the reports that count
then, in order. The first list has always been there: `came` is 0. -/
structure Stretch where
  came : Nat
  until' : Nat
  seen : List Signed
  deriving Repr, DecidableEq

/-- What one list decides by its end. -/
def under (q : Question) (s : Stretch) : Answer × Option Report := settleWith (threeDays s.came) q s.seen s.until'

/-- The first list that decides the question decides it. -/
def pays (q : Question) : List Stretch → Answer × Option Report
  | [] => (.open, none)
  | s :: rest => if (under q s).1 = .open then pays q rest else under q s

/-- A number always waits for a while, so a correction can come. The theorems on corrections in Settle.lean ask for this. -/
theorem always_waits (came t : Nat) : t < threeDays came t := by unfold threeDays; omega

/-- A later list never changes what a question already pays. -/
theorem a_later_list_changes_nothing (q : Question) (ls more : List Stretch) (h : (pays q ls).1 ≠ .open) :
    pays q (ls ++ more) = pays q ls := by
  induction ls with
  | nil => simp [pays] at h
  | cons s rest ih =>
    simp only [List.cons_append, pays] at h ⊢
    split
    · rename_i ho; simp only [ho, ite_true] at h; exact ih h
    · rfl

/-- Nor does anything that comes later under the same list, nor the lists after that. -/
theorem later_reports_change_nothing (q : Question) (ls rest : List Stretch) (came now later : Nat) (seen more : List Signed)
    (hl : now ≤ later) (hm : ∀ s ∈ more, now ≤ s.time) (h : (pays q (ls ++ [⟨came, now, seen⟩])).1 ≠ .open) :
    pays q (ls ++ ⟨came, later, seen ++ more⟩ :: rest) = pays q (ls ++ [⟨came, now, seen⟩]) := by
  induction ls with
  | nil =>
    simp only [List.nil_append, pays] at h ⊢
    by_cases ho : (under q ⟨came, now, seen⟩).1 = .open
    · simp [ho] at h
    · have e : under q ⟨came, later, seen ++ more⟩ = under q ⟨came, now, seen⟩ := paid_never_changes q seen more now later hl hm ho
      simp [e, ho]
  | cons s ls ih =>
    simp only [List.cons_append, pays] at h ⊢
    split
    · rename_i ho; simp only [ho, ite_true] at h; exact ih h
    · rfl

/-- A yes or a no comes from one list and one final report that counts under it. The recount signed it before the deadline.
It had three days, and three days since that list came, before the list ended. -/
theorem paid_means (q : Question) (ls : List Stretch) (a : Answer) (r : Report) (h : pays q ls = (a, some r)) :
    ∃ l ∈ ls, ∃ s ∈ l.seen, s.report = r ∧ s.recounted = true ∧ r.status = .final ∧ About q r ∧ s.time < q.deadline ∧
      s.time + 3 * 86400 ≤ l.until' ∧ l.came + 3 * 86400 ≤ l.until' ∧
      ((a = .yes ∧ q.above < r.value) ∨ (a = .no ∧ r.value ≤ q.above)) := by
  induction ls with
  | nil => simp [pays] at h
  | cons l rest ih =>
    simp only [pays] at h
    split at h
    · obtain ⟨m, hm, x⟩ := ih h; exact ⟨m, List.mem_cons_of_mem _ hm, x⟩
    · obtain ⟨s, hs, h1, h2, h3, h4, h5, h6, _, _, _, h7⟩ := Settle.paid_means q l.seen l.until' a r h
      unfold threeDays at h6
      exact ⟨l, List.mem_cons_self .., s, hs, h1, h2, h3, h4, h5, by omega, by omega, h7⟩

/-- Once its deadline has passed by three days, and three days have passed since the list came, a question is not open. -/
theorem always_answered (q : Question) (ls : List Stretch) (l : Stretch) (hl : l ∈ ls) (h1 : q.deadline + 3 * 86400 ≤ l.until')
    (h2 : l.came + 3 * 86400 ≤ l.until') : (pays q ls).1 ≠ .open := by
  induction ls with
  | nil => simp at hl
  | cons s rest ih =>
    simp only [pays]
    split
    · rename_i ho
      rcases List.mem_cons.mp hl with rfl | hl
      · exact absurd ho (Settle.always_answered q l.seen l.until' (by omega) (by intro r hr; unfold threeDays; omega))
      · exact ih hl
    · assumption

/-! ### Worked cases -/

namespace Cases

/-- Is the number above 4? The period ends at 50 and the deadline is 400000. -/
local notation "aboveFour" => Question.mk (Place.mk 1 7 0) 50 4 0 400000
local notation "aFinal" => Report.mk 2 1 7 0 5 0 86500 Status.final true (some 1)
local notation "aCorrection" => Report.mk 3 1 7 0 3 0 90100 Status.corrected true (some 2)
local notation "itsRecount" => Signed.mk aFinal true 86500

theorem yes_after_three_days : pays aboveFour [⟨0, 345700, [itsRecount]⟩] = (.yes, some aFinal) := by decide
theorem open_until_then : pays aboveFour [⟨0, 345699, [itsRecount]⟩] = (.open, none) := by decide
theorem a_correction_on_the_third_day_is_void :
    pays aboveFour [⟨0, 400000, [itsRecount, ⟨aCorrection, false, 345699⟩]⟩] = (.void, none) := by decide
theorem a_new_list_starts_the_wait_again :
    pays aboveFour [⟨0, 200000, [itsRecount]⟩, ⟨200000, 459199, [itsRecount]⟩] = (.open, none) := by decide
theorem and_then_it_pays_past_the_deadline :
    pays aboveFour [⟨0, 200000, [itsRecount]⟩, ⟨200000, 459200, [itsRecount]⟩] = (.yes, some aFinal) := by decide
/-- The number's key was stolen before the log held it. The next list leaves it out. -/
theorem a_number_a_list_takes_away_is_void :
    pays aboveFour [⟨0, 200000, [itsRecount]⟩, ⟨200000, 459200, []⟩] = (.void, none) := by decide
theorem one_that_was_paid_stays_paid :
    pays aboveFour [⟨0, 345700, [itsRecount]⟩, ⟨345700, 700000, []⟩] = (.yes, some aFinal) := by decide

end Cases
end Keys
