/-
What a yes or no question on a signed number pays, stated and proved in Lean 4 (core only, no Mathlib).

The code this models:
  evm/settle.ts                  check (when a recount counts), file (which reports are kept, and under which number)
                                 and settle (the answer)
  evm/src/TickerzNumbers.sol     check and carry, the same rules on a chain
  evm/src/TickerzResolver.sol    answer, the same rule on a chain

The model starts after `read`: each report has the shape of a report and good signatures. Ed25519, SHA-256 and the
reading of the text are not modelled. Where the code compares two hashes to see that a report is already here, the model
compares the reports. The code files a correction of a number whose rule hash is all zeros under the correction's own
rule; the model does not have that case. The model gives the answer and the report behind a yes or a no, not the reason,
the refusals or the moment. Times are UTC seconds.

scripts/lean-differential.ts checks that this and settle.ts give the same answer on questions made at random, and
evm/test/settle.test.ts checks settle.ts against the contracts.
-/

namespace Settle

inductive Status where
  | provisional | final | corrected
  deriving Repr, DecidableEq

/-- A signed report: which number, rule and period it is about, what it says, and the hash of the one it follows. `other`
stands for the rest of what it says: the rule's version, the cadence, the unit and the publisher. -/
structure Report where
  hash : Nat
  number : Nat
  rule : Nat
  period : Nat
  value : Int
  decimals : Nat
  signedAt : Nat
  status : Status
  settleable : Bool
  hourly : Bool
  other : Nat
  replaces : Option Nat
  deriving Repr, DecidableEq

/-- What came: a report, and with it, when there is one, the provisional report the public recount signed. -/
structure Signed where
  report : Report
  provisional : Option Report
  time : Nat
  deriving Repr, DecidableEq

/-- A report that passed `check`, with a recount that counts or without one. -/
structure Event where
  report : Report
  recounted : Bool
  time : Nat
  deriving Repr, DecidableEq

/-- Where reports are filed: a number under a rule, for a period. -/
structure Place where
  number : Nat
  rule : Nat
  period : Nat
  deriving Repr, DecidableEq

structure Kept where
  report : Report
  place : Place
  time : Nat
  recountedAt : Option Nat
  deriving Repr, DecidableEq

/-! ### When a recount counts -/

/-- How long a provisional number can be disputed before a final report may follow it: a day, or two hours. -/
def window (r : Report) : Nat := if r.hourly then 7200 else 86400

/-- Both reports say the same about the same number. -/
def agrees (p r : Report) : Bool :=
  p.number = r.number && p.rule = r.rule && p.period = r.period && p.value = r.value && p.decimals = r.decimals &&
    p.settleable = r.settleable && p.hourly = r.hourly && p.other = r.other

/-- The recount signs the provisional report. It counts for the final report that names that one, says the same and was
signed once the time to dispute it was over. A report that comes with any other recount is refused. -/
def check (s : Signed) : Option Event :=
  match s.provisional with
  | none => some ⟨s.report, false, s.time⟩
  | some p =>
    if s.report.status = .final && p.status = .provisional && s.report.replaces = some p.hash &&
        decide (p.signedAt + window s.report ≤ s.report.signedAt) && agrees p s.report then some ⟨s.report, true, s.time⟩
    else none

/-! ### Which reports are kept -/

/-- Everything filed in one place, in the order it came. -/
def held (store : List Kept) (p : Place) : List Kept := store.filter fun k => k.place = p

/-- A correction is filed with the number it corrects, which can be under an earlier rule. -/
def placeOf (store : List Kept) (r : Report) : Place :=
  let rule := match r.status, r.replaces with
    | .corrected, some h => ((store.reverse.find? fun k => k.report.hash = h).map fun k => k.place.rule).getD r.rule
    | _, _ => r.rule
  ⟨r.number, rule, r.period⟩

/-- A correction follows the report it corrects. Any other report follows nothing, or an older provisional one. -/
def follows (last : Option Kept) (r : Report) : Bool :=
  match r.status, last with
  | .corrected, some l => r.replaces = some l.report.hash
  | .corrected, none => false
  | _, some l => l.report.status = .provisional && l.report.signedAt < r.signedAt
  | _, none => true

/-- This entry is that report, here without its recount. -/
def waits (p : Place) (r : Report) (k : Kept) : Bool := k.place = p && k.report = r && k.recountedAt.isNone

def step (store : List Kept) (e : Event) : List Kept :=
  let p := placeOf store e.report
  if e.recounted && e.report.status != .final then store
  else if (held store p).any fun k => k.report = e.report then
    if e.recounted then store.map fun k => if waits p e.report k then { k with recountedAt := some e.time } else k
    else store
  else if follows (held store p).getLast? e.report then
    store ++ [⟨e.report, p, e.time, if e.recounted then some e.time else none⟩]
  else store

/-! ### The answer -/

structure Question where
  place : Place
  periodEnd : Nat
  above : Int
  decimals : Nat
  deadline : Nat
  deriving Repr, DecidableEq

inductive Answer where
  | yes | no | void | open
  deriving Repr, DecidableEq

/-- How long a recounted number stands before it decides anything. -/
def wait : Nat := 86400

/-- The first number the recount signed, when it did, and the report that came after it. -/
def first : List Kept → Option (Kept × Nat × Option Kept)
  | [] => none
  | k :: rest => match k.recountedAt with
    | some at' => some (k, at', rest.head?)
    | none => first rest

/-- The first recounted number can decide the question, once its wait is over. -/
def good (q : Question) (n : Kept) (at' : Nat) (next : Option Kept) : Bool :=
  at' < q.deadline && (match next with | some x => decide (at' + wait ≤ x.time) | none => true) &&
    n.report.settleable && n.report.decimals = q.decimals && q.periodEnd ≤ n.report.signedAt

/-- The answer at `now`, and the report that decided it. -/
def decide' (q : Question) (l : List Kept) (now : Nat) : Answer × Option Report :=
  match first l with
  | some (n, at', next) =>
    if good q n at' next then
      if now < at' + wait then (.open, none)
      else if q.above < n.report.value then (.yes, some n.report) else (.no, some n.report)
    else if now < q.deadline then (.open, none) else (.void, none)
  | none => if now < q.deadline then (.open, none) else (.void, none)

/-- What is kept of everything that came. -/
def keep (seen : List Signed) : List Kept := (seen.filterMap check).foldl step []

/-- What the question pays at `now`, from the reports that came by then, in the order they came. -/
def settle (q : Question) (seen : List Signed) (now : Nat) : Answer × Option Report :=
  decide' q (held (keep seen) q.place) now

/-! ### What one place can hold -/

/-- After anything but a provisional report only corrections come, and only a final report has a recount. -/
def Shape : List Kept → Prop
  | [] => True
  | k :: rest => (k.report.status = .provisional ∨ ∀ j ∈ rest, j.report.status = .corrected) ∧
      (k.recountedAt.isSome → k.report.status = .final) ∧ Shape rest

theorem shape_append {l : List Kept} {x : Kept} (h : Shape l) (hf : follows l.getLast? x.report = true)
    (hx : x.recountedAt.isSome → x.report.status = .final) : Shape (l ++ [x]) := by
  induction l with
  | nil => exact ⟨Or.inr (by simp), hx, trivial⟩
  | cons k rest ih =>
    obtain ⟨h1, h2, h3⟩ := h
    have hrest : Shape (rest ++ [x]) := by
      cases rest with
      | nil => exact ⟨Or.inr (by simp), hx, trivial⟩
      | cons r rs => exact ih h3 (by simpa [List.getLast?_cons_cons] using hf)
    refine ⟨?_, h2, hrest⟩
    rcases h1 with h1 | h1
    · exact Or.inl h1
    · by_cases hc : x.report.status = .corrected
      · refine Or.inr fun j hj => ?_
        rcases List.mem_append.mp hj with hj | hj
        · exact h1 j hj
        · simp at hj; exact hj ▸ hc
      · -- x is not a correction, so the last one here is provisional; every one after k is a correction, so it is k.
        left
        cases rest with
        | nil =>
          cases hs : x.report.status <;> simp_all [follows]
        | cons r rs =>
          exfalso
          have hl : ((r :: rs).getLast (by simp)).report.status = .corrected := h1 _ (List.getLast_mem _)
          rw [List.getLast?_cons_cons, List.getLast?_eq_some_getLast (by simp)] at hf
          cases hs : x.report.status <;> simp_all [follows]

/-- Entries that gain a recount keep the shape, when they are final. -/
theorem shape_map {l : List Kept} {f : Kept → Kept} (h : Shape l) (hr : ∀ k, (f k).report = k.report)
    (hs : ∀ k ∈ l, (f k).recountedAt.isSome → k.recountedAt.isSome ∨ k.report.status = .final) : Shape (l.map f) := by
  induction l with
  | nil => trivial
  | cons k rest ih =>
    obtain ⟨h1, h2, h3⟩ := h
    refine ⟨?_, ?_, ih h3 fun j hj => hs j (List.mem_cons_of_mem _ hj)⟩
    · rw [hr]
      rcases h1 with h1 | h1
      · exact Or.inl h1
      · refine Or.inr fun j hj => ?_
        obtain ⟨i, hi, rfl⟩ := List.mem_map.mp hj
        rw [hr]; exact h1 i hi
    · intro hsome
      rw [hr]
      rcases hs k (List.mem_cons_self ..) hsome with h | h
      · exact h2 h
      · exact h

/-- With a recounted report here, no final report here still waits for its recount. -/
theorem one_final {l : List Kept} (h : Shape l) {n : Kept} {t : Nat} {nx : Option Kept} (hn : first l = some (n, t, nx)) :
    ∀ k ∈ l, k.report.status = .final → k.recountedAt.isSome := by
  induction l with
  | nil => simp [first] at hn
  | cons k rest ih =>
    obtain ⟨h1, h2, h3⟩ := h
    intro j hj hjf
    cases hk : k.recountedAt with
    | some a =>
      rcases List.mem_cons.mp hj with rfl | hj
      · simp [hk]
      · have := h2 (by simp [hk])
        rcases h1 with h1 | h1
        · simp [h1] at this
        · simp [h1 j hj] at hjf
    | none =>
      simp only [first, hk] at hn
      rcases List.mem_cons.mp hj with rfl | hj
      · -- j is final, so all after it are corrections, and a recounted one is final.
        exfalso
        rcases h1 with h1 | h1
        · simp [h1] at hjf
        · exact absurd hn (by
            have : ∀ (m : List Kept), Shape m → (∀ i ∈ m, i.report.status = .corrected) → first m = none := by
              intro m
              induction m with
              | nil => intros; rfl
              | cons a as iha =>
                intro hm hc
                have ha : a.recountedAt = none := by
                  cases hr : a.recountedAt with
                  | none => rfl
                  | some b => have := hm.2.1 (by simp [hr]); simp [hc a (List.mem_cons_self ..)] at this
                simp only [first, ha]
                exact iha hm.2.2 fun i hi => hc i (List.mem_cons_of_mem _ hi)
            simp [this rest h3 h1])
      · exact ih h3 hn j hj hjf

/-! ### What a later report can change -/

/-- From `a` to `b` by reports that came at `t` or after: the first recounted number stays, and so does the report after
it, and a new one of either came at `t` or after. -/
def Later (t : Nat) (a b : List Kept) : Prop :=
  match first a with
  | some (n, r, some x) => first b = some (n, r, some x)
  | some (n, r, none) => ∃ nx, first b = some (n, r, nx) ∧ ∀ x, nx = some x → t ≤ x.time
  | none => ∀ n r nx, first b = some (n, r, nx) → t ≤ r

theorem later_refl (t : Nat) (a : List Kept) : Later t a a := by
  unfold Later
  split <;> simp_all

theorem later_trans {t : Nat} {a b c : List Kept} (h1 : Later t a b) (h2 : Later t b c) : Later t a c := by
  unfold Later at *
  cases ha : first a with
  | none =>
    simp only [ha] at h1 ⊢
    intro n r nx hc
    cases hb : first b with
    | none => simp only [hb] at h2; exact h2 n r nx hc
    | some v =>
      obtain ⟨m, s, nb⟩ := v
      have hs := h1 m s nb hb
      cases nb with
      | none => simp only [hb] at h2; obtain ⟨_, h, _⟩ := h2; simp_all
      | some x => simp only [hb] at h2; simp_all
  | some v =>
    obtain ⟨n, r, nx⟩ := v
    cases nx with
    | some x => simp only [ha] at h1 ⊢; simp only [h1] at h2; exact h2
    | none =>
      simp only [ha] at h1 ⊢
      obtain ⟨nb, hb, ht⟩ := h1
      cases nb with
      | none => simp only [hb] at h2; exact h2
      | some x => simp only [hb] at h2; exact ⟨some x, h2, ht⟩

theorem first_append (l : List Kept) (x : Kept) : first (l ++ [x]) =
    match first l with
    | some (n, r, nx) => some (n, r, nx.or (some x))
    | none => x.recountedAt.map fun r => (x, r, none) := by
  induction l with
  | nil => cases h : x.recountedAt <;> simp [first, h]
  | cons k rest ih =>
    cases hk : k.recountedAt with
    | some a => cases rest <;> simp [first, hk]
    | none => simp only [List.cons_append, first, hk, ih]

theorem later_append {t : Nat} {l : List Kept} {x : Kept} (ht : t ≤ x.time) (hr : ∀ r, x.recountedAt = some r → t ≤ r) :
    Later t l (l ++ [x]) := by
  unfold Later
  rw [first_append]
  cases h : first l with
  | none =>
    intro n r nx he
    cases hx : x.recountedAt with
    | none => simp [hx] at he
    | some a => simp [hx] at he; exact he.2.1 ▸ hr a hx
  | some v =>
    obtain ⟨n, r, nx⟩ := v
    cases nx with
    | none => exact ⟨some x, by simp, by simp; exact ht⟩
    | some y => simp

theorem later_map {t s : Nat} {l : List Kept} (h : Shape l) (w : Kept → Bool) (hw : ∀ k, w k → k.recountedAt = none ∧ k.report.status = .final)
    (hs : t ≤ s) : Later t l (l.map fun k => if w k then { k with recountedAt := some s } else k) := by
  cases hf : first l with
  | some v =>
    obtain ⟨n, r, nx⟩ := v
    have : (l.map fun k => if w k then { k with recountedAt := some s } else k) = l := by
      rw [List.map_congr_left (g := id)]
      · simp
      · intro k hk
        by_cases hc : w k
        · have := one_final h hf k hk (hw k hc).2
          simp [(hw k hc).1] at this
        · simp [hc]
    rw [this]; exact later_refl t l
  | none =>
    simp only [Later, hf]
    clear h
    induction l with
    | nil => intro n r nx he; simp [first] at he
    | cons k rest ih =>
      have hk : k.recountedAt = none := by
        cases hk : k.recountedAt with
        | none => rfl
        | some a => simp [first, hk] at hf
      intro n r nx he
      by_cases hc : w k
      · simp [first, hc] at he
        exact he.2.1 ▸ hs
      · have hc' : w k = false := by simpa using hc
        simp only [List.map_cons, hc', first, hk, Bool.false_eq_true, ite_false] at he
        exact ih (by simpa [first, hk] using hf) n r nx he

/-! ### One report at a time -/

theorem held_append (s : List Kept) (x : Kept) (p : Place) :
    held (s ++ [x]) p = if x.place = p then held s p ++ [x] else held s p := by
  unfold held
  by_cases h : x.place = p <;> simp [List.filter_append, h]

theorem held_map (s : List Kept) (f : Kept → Kept) (p : Place) (hf : ∀ k, (f k).place = k.place) :
    held (s.map f) p = (held s p).map f := by
  unfold held
  rw [List.filter_map]
  congr 1
  apply List.filter_congr
  intro k _
  simp [hf]

/-- Every place keeps its shape, and what a report at `t` or after changes there is only what `Later` allows. -/
theorem step_ok (store : List Kept) (e : Event) (p : Place) (h : Shape (held store p)) :
    Shape (held (step store e) p) ∧ ∀ t, t ≤ e.time → Later t (held store p) (held (step store e) p) := by
  unfold step
  simp only
  split
  · exact ⟨h, fun t _ => later_refl t _⟩
  · rename_i hfin
    split
    · split
      · rename_i hrec
        have hfinal : e.report.status = .final := by
          cases hs : e.report.status <;> simp_all
        have hw : ∀ k, waits (placeOf store e.report) e.report k = true → k.recountedAt = none ∧ k.report.status = .final := by
          intro k hk
          simp only [waits, Bool.and_eq_true, decide_eq_true_eq, Option.isNone_iff_eq_none] at hk
          exact ⟨hk.2, hk.1.2 ▸ hfinal⟩
        rw [held_map _ _ _ (by intro k; split <;> rfl)]
        refine ⟨shape_map h (by intro k; split <;> rfl) ?_, fun t ht => later_map h _ hw ht⟩
        intro k _ hk
        by_cases hc : waits (placeOf store e.report) e.report k
        · exact Or.inr (hw k hc).2
        · simp [hc] at hk; exact Or.inl hk
      · exact ⟨h, fun t _ => later_refl t _⟩
    · split
      · rename_i hfol
        rw [held_append]
        by_cases hp : placeOf store e.report = p
        · rw [hp] at hfol
          simp only [hp, ite_true]
          refine ⟨shape_append h hfol ?_, fun t ht => later_append ht ?_⟩
          · intro hx
            cases hs : e.report.status <;> cases hr : e.recounted <;> simp_all
          · intro r hr
            cases hb : e.recounted <;> simp [hb] at hr
            exact hr ▸ ht
        · simp only [hp, ite_false]
          exact ⟨h, fun t _ => later_refl t _⟩
      · exact ⟨h, fun t _ => later_refl t _⟩

theorem fold_ok (p : Place) (t : Nat) (more : List Event) (hm : ∀ e ∈ more, t ≤ e.time) (store : List Kept)
    (h : Shape (held store p)) : Shape (held (more.foldl step store) p) ∧ Later t (held store p) (held (more.foldl step store) p) := by
  induction more generalizing store with
  | nil => exact ⟨h, later_refl t _⟩
  | cons e es ih =>
    obtain ⟨h1, h2⟩ := step_ok store e p h
    obtain ⟨h3, h4⟩ := ih (fun x hx => hm x (List.mem_cons_of_mem _ hx)) (step store e) h1
    exact ⟨h3, later_trans (h2 t (hm e (List.mem_cons_self ..))) h4⟩

theorem keep_append (a b : List Signed) : keep (a ++ b) = (b.filterMap check).foldl step (keep a) := by
  simp [keep, List.filterMap_append, List.foldl_append]

theorem shape_keep (seen : List Signed) (p : Place) : Shape (held (keep seen) p) :=
  (fold_ok p 0 _ (by simp) [] trivial).1

theorem check_time {s : Signed} {e : Event} (h : check s = some e) : e.time = s.time := by
  unfold check at h
  split at h
  · simp at h; exact h ▸ rfl
  · split at h <;> simp at h; exact h ▸ rfl

/-- A recount that counts is of a provisional report that says the same, signed long enough before. -/
theorem check_means {s : Signed} {e : Event} (h : check s = some e) (hr : e.recounted = true) :
    ∃ p, s.provisional = some p ∧ e.report = s.report ∧ p.status = .provisional ∧
      p.signedAt + window s.report ≤ s.report.signedAt ∧
      s.report = { p with hash := s.report.hash, signedAt := s.report.signedAt, status := .final, replaces := some p.hash } := by
  unfold check at h
  split at h
  · simp at h; subst h; simp at hr
  · rename_i p hp
    split at h
    · rename_i hc
      simp at h; subst h
      simp only [agrees, Bool.and_eq_true, decide_eq_true_eq] at hc
      obtain ⟨⟨⟨⟨h1, h2⟩, h3⟩, h4⟩, ⟨⟨⟨⟨⟨⟨⟨a1, a2⟩, a3⟩, a4⟩, a5⟩, a6⟩, a7⟩, a8⟩⟩ := hc
      refine ⟨p, hp, rfl, h2, h4, ?_⟩
      cases hs : s.report
      simp_all
    · simp at h

/-- Everything is filed under its own number and period, and under its own rule unless it is a correction. -/
theorem kept_where (events : List Event) (store : List Kept)
    (hs : ∀ k ∈ store, k.place.number = k.report.number ∧ k.place.period = k.report.period ∧
      (k.report.status ≠ .corrected → k.place.rule = k.report.rule)) :
    ∀ k ∈ events.foldl step store, k.place.number = k.report.number ∧ k.place.period = k.report.period ∧
      (k.report.status ≠ .corrected → k.place.rule = k.report.rule) := by
  induction events generalizing store with
  | nil => simpa using hs
  | cons e es ih =>
    refine ih (step store e) fun k hk => ?_
    unfold step at hk
    simp only at hk
    split at hk
    · exact hs k hk
    · split at hk
      · split at hk
        · obtain ⟨j, hj, rfl⟩ := List.mem_map.mp hk
          have := hs j hj
          split <;> exact this
        · exact hs k hk
      · split at hk
        · rcases List.mem_append.mp hk with hk | hk
          · exact hs k hk
          · simp at hk
            subst hk
            refine ⟨rfl, rfl, fun hc => ?_⟩
            cases hst : e.report.status <;> simp_all [placeOf]
        · exact hs k hk

/-! ### The theorems -/

/-- Once a question pays, it pays the same at every later moment, whatever reports come from then on: no correction, no
late recount and no new number changes a paid yes, no or void, nor the report behind a yes or a no. -/
theorem paid_never_changes (q : Question) (seen more : List Signed) (now later : Nat) (hl : now ≤ later)
    (hm : ∀ s ∈ more, now ≤ s.time) (hp : (settle q seen now).1 ≠ .open) :
    settle q (seen ++ more) later = settle q seen now := by
  unfold settle at *
  rw [keep_append]
  have hm' : ∀ e ∈ more.filterMap check, now ≤ e.time := by
    intro e he
    obtain ⟨s, hs, hc⟩ := List.mem_filterMap.mp he
    exact check_time hc ▸ hm s hs
  have hL := (fold_ok q.place now _ hm' _ (shape_keep seen q.place)).2
  generalize held (keep seen) q.place = a at *
  generalize held ((more.filterMap check).foldl step (keep seen)) q.place = b at *
  unfold Later at hL
  cases ha : first a with
  | none =>
    simp only [ha] at hL
    simp only [decide', ha] at hp ⊢
    have hd : ¬ now < q.deadline := by intro h; simp [h] at hp
    have hd' : ¬ later < q.deadline := by omega
    simp only [hd, hd', ite_false]
    cases hb : first b with
    | none => simp
    | some v =>
      obtain ⟨n, r, nx⟩ := v
      have := hL n r nx hb
      have hg : good q n r nx = false := by
        have : ¬ r < q.deadline := by omega
        simp [good, this]
      simp [hg]
  | some v =>
    obtain ⟨n, r, nx⟩ := v
    -- The first recounted number is the same later, and it is good later when, and only when, it is good now.
    have key : ∃ nx', first b = some (n, r, nx') ∧
        ((good q n r nx = true ∧ ¬ now < r + wait → good q n r nx' = true) ∧ (good q n r nx = false → good q n r nx' = false)) := by
      cases nx with
      | some x => simp only [ha] at hL; exact ⟨some x, hL, fun h => h.1, id⟩
      | none =>
        simp only [ha] at hL
        obtain ⟨nx', hb, ht⟩ := hL
        refine ⟨nx', hb, ?_, ?_⟩
        · rintro ⟨hg, hw⟩
          cases nx' with
          | none => exact hg
          | some x =>
            have := ht x rfl
            have : r + wait ≤ x.time := by omega
            simp only [good] at hg ⊢
            simpa [this] using hg
        · intro hg
          cases nx' with
          | none => exact hg
          | some x =>
            simp only [good] at hg ⊢
            cases h1 : decide (r + wait ≤ x.time) <;> simp_all
    obtain ⟨nx', hb, hyes, hno⟩ := key
    simp only [decide', ha, hb] at hp ⊢
    cases hg : good q n r nx with
    | true =>
      simp only [hg, ite_true] at hp ⊢
      have hw : ¬ now < r + wait := by intro h; simp [h] at hp
      have hw' : ¬ later < r + wait := by omega
      simp [hyes ⟨hg, hw⟩, hw, hw']
    | false =>
      simp only [hg] at hp ⊢
      have hd : ¬ now < q.deadline := by intro h; simp [h] at hp
      have hd' : ¬ later < q.deadline := by omega
      simp [hno hg, hd, hd']

/-- Every question is answered: a day after its deadline it is never open. -/
theorem always_answered (q : Question) (seen : List Signed) (now : Nat) (h : q.deadline + wait ≤ now) :
    (settle q seen now).1 ≠ .open := by
  unfold settle decide'
  have hd : ¬ now < q.deadline := by omega
  cases hf : first (held (keep seen) q.place) with
  | none => simp [hd]
  | some v =>
    obtain ⟨n, r, nx⟩ := v
    cases hg : good q n r nx with
    | false => simp [hg, hd]
    | true =>
      have : r < q.deadline := by simp [good] at hg; omega
      have hw : ¬ now < r + wait := by omega
      simp only [hg, hw, ite_true, ite_false]
      split <;> simp

/-- What is kept came out: each entry is a report that was seen, and its recount came with one of the times seen. -/
theorem kept_came (events : List Event) (store : List Kept) (seen : List Event)
    (hs : ∀ k ∈ store, ∀ r, k.recountedAt = some r → ∃ e ∈ seen, e.report = k.report ∧ e.recounted = true ∧ e.time = r) :
    ∀ k ∈ events.foldl step store, ∀ r, k.recountedAt = some r → ∃ e ∈ seen ++ events, e.report = k.report ∧ e.recounted = true ∧ e.time = r := by
  induction events generalizing store seen with
  | nil => simpa using hs
  | cons e es ih =>
    have := ih (step store e) (seen ++ [e]) (by
      intro k hk r hr
      unfold step at hk
      simp only at hk
      have old : k ∈ store → ∃ e' ∈ seen ++ [e], e'.report = k.report ∧ e'.recounted = true ∧ e'.time = r := by
        intro hk
        obtain ⟨e', he, h⟩ := hs k hk r hr
        exact ⟨e', List.mem_append_left _ he, h⟩
      split at hk
      · exact old hk
      · split at hk
        · split at hk
          · rename_i hrec
            obtain ⟨j, hj, rfl⟩ := List.mem_map.mp hk
            by_cases hw : waits (placeOf store e.report) e.report j
            · simp only [hw, ite_true] at hr ⊢
              simp only [waits, Bool.and_eq_true, decide_eq_true_eq] at hw
              exact ⟨e, by simp, hw.1.2.symm, hrec, by simpa using hr⟩
            · simp only [hw] at hr ⊢
              obtain ⟨e', he, h⟩ := hs j hj r hr
              exact ⟨e', List.mem_append_left _ he, h⟩
          · exact old hk
        · split at hk
          · rcases List.mem_append.mp hk with hk | hk
            · exact old hk
            · simp at hk
              subst hk
              cases hb : e.recounted <;> simp [hb] at hr
              exact ⟨e, by simp, rfl, hb, hr⟩
          · exact old hk)
    simpa using this

theorem first_mem {l : List Kept} {n : Kept} {r : Nat} {nx : Option Kept} (h : first l = some (n, r, nx)) :
    n ∈ l ∧ n.recountedAt = some r := by
  induction l with
  | nil => simp [first] at h
  | cons k rest ih =>
    cases hk : k.recountedAt with
    | some a => simp [first, hk] at h; obtain ⟨rfl, rfl, _⟩ := h; exact ⟨by simp, hk⟩
    | none => simp only [first, hk] at h; exact ⟨List.mem_cons_of_mem _ (ih h).1, (ih h).2⟩

/-- A yes or a no comes from one final report about the question's own number, rule and period. It came before the
deadline with a provisional report the public recount signed, which says the same and was open to dispute for its whole
window. It may settle a market, was signed once the period was over and has stood for a day. Yes is above the line; no
is not. -/
theorem paid_means (q : Question) (seen : List Signed) (now : Nat) (a : Answer) (r : Report)
    (h : settle q seen now = (a, some r)) :
    ∃ s ∈ seen, ∃ p, s.report = r ∧ s.provisional = some p ∧
      (r.number = q.place.number ∧ r.rule = q.place.rule ∧ r.period = q.place.period) ∧
      (p.status = .provisional ∧ p.signedAt + window r ≤ r.signedAt ∧
        r = { p with hash := r.hash, signedAt := r.signedAt, status := .final, replaces := some p.hash }) ∧
      s.time < q.deadline ∧ s.time + wait ≤ now ∧
      r.settleable = true ∧ r.decimals = q.decimals ∧ q.periodEnd ≤ r.signedAt ∧
      ((a = .yes ∧ q.above < r.value) ∨ (a = .no ∧ r.value ≤ q.above)) := by
  unfold settle decide' at h
  cases hf : first (held (keep seen) q.place) with
  | none => simp only [hf] at h; split at h <;> simp at h
  | some v =>
    obtain ⟨n, t, nx⟩ := v
    simp only [hf] at h
    split at h
    · rename_i hg
      split at h
      · simp at h
      · rename_i hw
        obtain ⟨hmem, hrec⟩ := first_mem hf
        obtain ⟨hstore, hplace⟩ := List.mem_filter.mp hmem
        simp only [decide_eq_true_eq] at hplace
        obtain ⟨e, he, h1, h2, h3⟩ := kept_came (seen.filterMap check) [] [] (by simp) n hstore t hrec
        obtain ⟨s, hs, hc⟩ := List.mem_filterMap.mp (by simpa using he)
        obtain ⟨p, hp, hsr, p1, p2, p3⟩ := check_means hc h2
        have htime := check_time hc
        obtain ⟨w1, w2, w3⟩ := kept_where (seen.filterMap check) [] (by simp) n hstore
        have hrep : s.report = n.report := hsr ▸ h1
        have hfin : n.report.status = .final := by rw [← hrep, p3]
        have w3 := w3 (by simp [hfin])
        simp only [good, Bool.and_eq_true, decide_eq_true_eq] at hg
        obtain ⟨⟨⟨⟨g1, _⟩, g3⟩, g4⟩, g5⟩ := hg
        have hr : n.report = r ∧ ((a = .yes ∧ q.above < n.report.value) ∨ (a = .no ∧ n.report.value ≤ q.above)) := by
          split at h
          · rename_i hv; simp at h; exact ⟨h.2, Or.inl ⟨h.1.symm, hv⟩⟩
          · rename_i hv; simp at h; exact ⟨h.2, Or.inr ⟨h.1.symm, by omega⟩⟩
        obtain ⟨rfl, hv⟩ := hr
        rw [hrep] at p2 p3
        exact ⟨s, hs, p, hrep, hp, ⟨by rw [← w1, hplace], by rw [← w3, hplace], by rw [← w2, hplace]⟩, ⟨p1, p2, p3⟩,
          by omega, by omega, g3, g4, g5, hv⟩
    · split at h <;> simp at h

/-- A good number does pay. One final report and its recount, about the question's own number, rule and period, that came
before the deadline and fit the question, pay yes above the line and no at or below it once the day is over. -/
theorem a_good_number_pays (q : Question) (p r : Report) (t now : Nat)
    (hq : r.number = q.place.number ∧ r.rule = q.place.rule ∧ r.period = q.place.period)
    (hp : p.status = .provisional) (hw : p.signedAt + window r ≤ r.signedAt)
    (hr : r = { p with hash := r.hash, signedAt := r.signedAt, status := .final, replaces := some p.hash })
    (hs : r.settleable = true) (hd : r.decimals = q.decimals) (he : q.periodEnd ≤ r.signedAt)
    (ht : t < q.deadline) (hn : t + wait ≤ now) :
    settle q [⟨r, some p, t⟩] now = (if q.above < r.value then .yes else .no, some r) := by
  have hst : r.status = .final := by rw [hr]
  have hre : r.replaces = some p.hash := by rw [hr]
  have ha : agrees p r = true := by rw [hr]; simp [agrees]
  have hc : check ⟨r, some p, t⟩ = some ⟨r, true, t⟩ := by simp [check, hst, hp, hre, hw, ha]
  have hpl : placeOf [] r = q.place := by simp [placeOf, hst, hq]
  have hk : held (keep [⟨r, some p, t⟩]) q.place = [⟨r, q.place, t, some t⟩] := by
    simp [keep, hc, step, hst, hpl, held, follows]
  have hw' : ¬ now < t + wait := by omega
  simp only [settle, decide', hk, first, List.head?_nil, good, hs, hd, he, ht, hw', decide_true, Bool.and_self, ite_true, ite_false]
  split <;> rfl

/-- When a final report is the last one filed in its place, everything before it is provisional. -/
theorem before_final {l : List Kept} (h : Shape l) {n : Kept} (hl : l.getLast? = some n) (hf : n.report.status = .final) :
    ∃ pre, l = pre ++ [n] ∧ ∀ k ∈ pre, k.report.status = .provisional := by
  induction l with
  | nil => simp at hl
  | cons k rest ih =>
    cases rest with
    | nil => simp at hl; exact ⟨[], by simp [hl], by simp⟩
    | cons r rs =>
      obtain ⟨h1, _, h3⟩ := h
      rw [List.getLast?_cons_cons] at hl
      obtain ⟨pre, he, hp⟩ := ih h3 hl
      refine ⟨k :: pre, by simp [he], fun j hj => ?_⟩
      rcases List.mem_cons.mp hj with rfl | hj
      · rcases h1 with h1 | h1
        · exact h1
        · have := h1 n (List.mem_of_getLast? hl)
          simp [hf] at this
      · exact hp j hj

/-- A number, and right behind it a correction that came at `t`, before the number had stood for a day. -/
def Corrected (t : Nat) (l : List Kept) : Prop :=
  ∃ pre n c rest, l = pre ++ n :: c :: rest ∧ (∀ k ∈ pre, k.report.status = .provisional) ∧ c.report.status = .corrected ∧
    c.time = t ∧ ∀ r, n.recountedAt = some r → t < r + wait

theorem corrected_step {store : List Kept} {e : Event} {p : Place} {t : Nat} (h : Corrected t (held store p)) (ht : t ≤ e.time) :
    Corrected t (held (step store e) p) := by
  obtain ⟨pre, n, c, rest, hl, h1, h2, h3, h4⟩ := h
  unfold step
  simp only
  split
  · exact ⟨pre, n, c, rest, hl, h1, h2, h3, h4⟩
  · split
    · split
      · rw [held_map _ _ _ (by intro k; split <;> rfl), hl]
        refine ⟨_, _, _, _, by rw [List.map_append, List.map_cons, List.map_cons], ?_, ?_, ?_, ?_⟩
        · intro k hk
          obtain ⟨i, hi, rfl⟩ := List.mem_map.mp hk
          have := h1 i hi
          split <;> exact this
        · split <;> exact h2
        · split <;> exact h3
        · intro r hr
          split at hr
          · simp at hr; have : 0 < wait := by decide
            omega
          · exact h4 r hr
      · exact ⟨pre, n, c, rest, hl, h1, h2, h3, h4⟩
    · split
      · rw [held_append]
        by_cases hp : placeOf store e.report = p
        · simp only [hp, ite_true]
          exact ⟨pre, n, c, rest ++ [_], by rw [hl]; simp only [List.append_assoc, List.cons_append]; rfl, h1, h2, h3, h4⟩
        · simp only [hp, ite_false]
          exact ⟨pre, n, c, rest, hl, h1, h2, h3, h4⟩
      · exact ⟨pre, n, c, rest, hl, h1, h2, h3, h4⟩

theorem corrected_fold {t : Nat} {p : Place} (more : List Event) (hm : ∀ e ∈ more, t ≤ e.time) (store : List Kept)
    (h : Corrected t (held store p)) : Corrected t (held (more.foldl step store) p) := by
  induction more generalizing store with
  | nil => exact h
  | cons e es ih =>
    exact ih (fun x hx => hm x (List.mem_cons_of_mem _ hx)) _ (corrected_step h (hm e (List.mem_cons_self ..)))

theorem first_skip {pre l : List Kept} (h : ∀ k ∈ pre, k.recountedAt = none) : first (pre ++ l) = first l := by
  induction pre with
  | nil => rfl
  | cons k ks ih =>
    simp only [List.cons_append, first, h k (List.mem_cons_self ..)]
    exact ih fun j hj => h j (List.mem_cons_of_mem _ hj)

/-- What follows a correction is a correction, and none of them has a recount. -/
theorem no_first {l : List Kept} (hs : Shape l) (h : ∀ k ∈ l, k.report.status = .corrected) : first l = none := by
  induction l with
  | nil => rfl
  | cons k rest ih =>
    have hk : k.recountedAt = none := by
      cases hr : k.recountedAt with
      | none => rfl
      | some r => have := hs.2.1 (by simp [hr]); simp [h k (List.mem_cons_self ..)] at this
    simp only [first, hk]
    exact ih hs.2.2 fun j hj => h j (List.mem_cons_of_mem _ hj)

theorem corrected_pays_nothing {q : Question} {l : List Kept} {t : Nat} (hs : Shape l) (h : Corrected t l) (now : Nat) :
    (decide' q l now).2 = none := by
  obtain ⟨pre, n, c, rest, rfl, h1, h2, h3, h4⟩ := h
  have tail : ∀ (a b : List Kept), Shape (a ++ b) → Shape b := by
    intro a
    induction a with
    | nil => exact fun _ h => h
    | cons _ _ ih => exact fun b h => ih b h.2.2
  have bare : ∀ k ∈ pre, k.recountedAt = none := by
    have : ∀ (a b : List Kept), Shape (a ++ b) → ∀ k ∈ a, k.recountedAt.isSome → k.report.status = .final := by
      intro a
      induction a with
      | nil => simp
      | cons x xs ih =>
        intro b h k hk hr
        rcases List.mem_cons.mp hk with rfl | hk
        · exact h.2.1 hr
        · exact ih b h.2.2 k hk hr
    intro k hk
    cases hr : k.recountedAt with
    | none => rfl
    | some r => have := this pre _ hs k hk (by simp [hr]); simp [h1 k hk] at this
  have hs' := tail pre _ hs
  have hrest : ∀ k ∈ c :: rest, k.report.status = .corrected := by
    intro k hk
    rcases List.mem_cons.mp hk with rfl | hk
    · exact h2
    · rcases hs'.2.2.1 with h | h
      · simp [h2] at h
      · exact h k hk
  unfold decide'
  rw [first_skip bare]
  cases hr : n.recountedAt with
  | none =>
    simp only [first, hr]
    have := no_first hs'.2.2 hrest
    simp only [first] at this
    rw [this]
    simp only
    split <;> rfl
  | some r =>
    have hg : good q n r (some c) = false := by
      have := h4 r hr
      have : ¬ r + wait ≤ c.time := by omega
      simp [good, this]
    simp only [first, hr, List.head?_cons, hg, Bool.false_eq_true, ite_false]
    split <;> rfl

/-- A correction in time stops the number. When the final report `n` is the last one filed for the question, and a
correction of it comes before its recount, or less than a day after it, the question never pays a yes or a no, whatever
comes after. `hh` says no other report kept has the same hash. -/
theorem corrected_in_time_never_pays (q : Question) (seen more : List Signed) (c : Signed) (n : Kept)
    (hn : (held (keep seen) q.place).getLast? = some n) (hf : n.report.status = .final)
    (hh : ∀ k ∈ keep seen, k.report.hash = n.report.hash → k = n)
    (hp : c.provisional = none) (hc : c.report.status = .corrected) (hr : c.report.replaces = some n.report.hash)
    (hw : c.report.number = q.place.number ∧ c.report.period = q.place.period)
    (hin : ∀ t, n.recountedAt = some t → c.time < t + wait) (hm : ∀ s ∈ more, c.time ≤ s.time) (now : Nat) :
    (settle q (seen ++ c :: more) now).2 = none := by
  have hs := shape_keep seen q.place
  obtain ⟨hstore, hplace⟩ := List.mem_filter.mp (List.mem_of_getLast? hn)
  simp only [decide_eq_true_eq] at hplace
  obtain ⟨pre, hl, hpre⟩ := before_final hs hn hf
  have hpl : placeOf (keep seen) c.report = q.place := by
    have : ((keep seen).reverse.find? fun k => decide (k.report.hash = n.report.hash)) = some n := by
      cases hf : (keep seen).reverse.find? fun k => decide (k.report.hash = n.report.hash) with
      | none =>
        have := List.find?_eq_none.mp hf n (by simpa using hstore)
        simp at this
      | some k =>
        have h1 := List.mem_of_find?_eq_some hf
        have h2 := List.find?_some hf
        simp only [decide_eq_true_eq] at h2
        rw [hh k (by simpa using h1) h2]
    simp only [placeOf, hc, hr, this, Option.map_some, Option.getD_some, hw.1, hw.2, hplace]
  have hnew : (held (keep seen) q.place).any (fun k => decide (k.report = c.report)) = false := by
    simp only [List.any_eq_false, decide_eq_true_eq]
    intro k hk he
    rw [hl] at hk
    rcases List.mem_append.mp hk with hk | hk
    · have := hpre k hk; simp [he, hc] at this
    · simp at hk; subst hk; simp [he, hc] at hf
  have hstep : step (keep seen) ⟨c.report, false, c.time⟩ = keep seen ++ [⟨c.report, q.place, c.time, none⟩] := by
    simp [step, hpl, hnew, hn, follows, hc, hr]
  have hkeep : keep (seen ++ c :: more) =
      (more.filterMap check).foldl step (keep seen ++ [⟨c.report, q.place, c.time, none⟩]) := by
    rw [keep_append]
    have : check c = some ⟨c.report, false, c.time⟩ := by simp [check, hp]
    simp [this, hstep]
  have hcor : Corrected c.time (held (keep seen ++ [⟨c.report, q.place, c.time, none⟩]) q.place) := by
    refine ⟨pre, n, ⟨c.report, q.place, c.time, none⟩, [], ?_, hpre, hc, rfl, hin⟩
    rw [held_append, hl]; simp
  have hm' : ∀ e ∈ more.filterMap check, c.time ≤ e.time := by
    intro e he
    obtain ⟨s, hs, hc⟩ := List.mem_filterMap.mp he
    exact check_time hc ▸ hm s hs
  have := corrected_fold _ hm' _ hcor
  rw [← hkeep] at this
  exact corrected_pays_nothing (shape_keep _ _) this now

/-! ### Worked cases

The theorems above also hold for a program that keeps no report at all. These say what ordinary questions pay. -/

namespace Cases

/-- Is the number above 4? The period ends at 50 and the deadline is 90000. -/
local notation "aboveFour" => Question.mk (Place.mk 1 7 0) 50 4 0 90000
local notation "aProvisional" => Report.mk 1 1 7 0 5 0 100 Status.provisional true false 0 none
/-- Signed a day after the provisional report, to the second. -/
local notation "aFinal" => Report.mk 2 1 7 0 5 0 86500 Status.final true false 0 (some 1)
/-- It corrects the final report, under a new rule. -/
local notation "aCorrection" => Report.mk 3 1 8 0 3 0 90100 Status.corrected true false 0 (some 2)
/-- Another number's report, under another rule. -/
local notation "another" => Report.mk 4 2 9 0 5 0 87000 Status.provisional true false 0 none
local notation "itsRecount" => Signed.mk aFinal (some aProvisional) 86500

theorem yes_once_the_day_is_over : settle aboveFour [⟨aProvisional, none, 100⟩, itsRecount] (86500 + 86400) = (.yes, some aFinal) := by decide
theorem no_at_the_line : settle { aboveFour with above := 5 } [itsRecount] 172900 = (.no, some aFinal) := by decide
theorem open_until_then : settle aboveFour [⟨aProvisional, none, 100⟩, itsRecount] (86500 + 86399) = (.open, none) := by decide
theorem a_final_report_can_come_first : settle aboveFour [itsRecount] 172900 = (.yes, some aFinal) := by decide
theorem its_recount_can_come_later :
    settle aboveFour [⟨aProvisional, none, 100⟩, ⟨aFinal, none, 86500⟩, ⟨aFinal, some aProvisional, 86510⟩] 172910 = (.yes, some aFinal) := by decide
theorem no_recount_is_void : settle aboveFour [⟨aProvisional, none, 100⟩, ⟨aFinal, none, 86500⟩] 90000 = (.void, none) := by decide
theorem sent_again_does_not_restart_the_day : settle aboveFour [itsRecount, ⟨aFinal, some aProvisional, 170000⟩] 172900 = (.yes, some aFinal) := by decide
theorem a_correction_in_time_is_void :
    settle aboveFour [itsRecount, ⟨another, none, 87000⟩, ⟨aCorrection, none, 90100⟩] 172900 = (.void, none) := by decide
theorem a_correction_before_the_recount_is_void :
    settle aboveFour [⟨aFinal, none, 86500⟩, ⟨aCorrection, none, 87000⟩, ⟨aFinal, some aProvisional, 88000⟩] 175000 = (.void, none) := by decide
theorem a_correction_a_day_later_changes_nothing : settle aboveFour [itsRecount, ⟨aCorrection, none, 172900⟩] 172900 = (.yes, some aFinal) := by decide
theorem a_correction_of_another_report_changes_nothing :
    settle aboveFour [itsRecount, ⟨{ aCorrection with replaces := some 1 }, none, 90100⟩] 172900 = (.yes, some aFinal) := by decide
theorem a_correction_of_nothing_is_not_kept :
    settle aboveFour [⟨{ aCorrection with rule := 7 }, none, 90⟩, itsRecount] 172900 = (.yes, some aFinal) := by decide
theorem a_corrected_provisional_number_is_void :
    settle aboveFour [⟨aProvisional, none, 100⟩, ⟨{ aCorrection with replaces := some 1 }, none, 150⟩, itsRecount] 172900 = (.void, none) := by decide
/-- The final report is signed at 86500, so a provisional one signed at that second is not older. -/
theorem a_final_report_is_newer_than_the_provisional_one :
    settle aboveFour [⟨{ aProvisional with hash := 5, signedAt := 86500 }, none, 86500⟩, itsRecount] 172900 = (.void, none) := by decide
theorem a_second_early_is_void :
    settle aboveFour [⟨{ aFinal with signedAt := 86499 }, some aProvisional, 86500⟩] 172900 = (.void, none) := by decide
theorem an_hourly_number_waits_two_hours :
    settle aboveFour [⟨{ aFinal with hourly := true, signedAt := 7300 }, some { aProvisional with hourly := true }, 7300⟩] 93700 =
      (.yes, some { aFinal with hourly := true, signedAt := 7300 }) := by decide
theorem a_recount_of_another_value_is_void :
    settle aboveFour [⟨aFinal, some { aProvisional with value := 6 }, 86500⟩] 172900 = (.void, none) := by decide
theorem another_number_or_period_is_void :
    settle aboveFour [⟨{ aFinal with number := 2 }, some { aProvisional with number := 2 }, 86500⟩,
      ⟨{ aFinal with period := 9 }, some { aProvisional with period := 9 }, 86500⟩] 172900 = (.void, none) := by decide

end Cases

end Settle
