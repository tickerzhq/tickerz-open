/-
What a yes or no question on a signed number pays, stated and proved in Lean 4 (core only, no Mathlib).

The code this models:
  evm/settle.ts                  check (when a recount counts), file (which reports are kept, and under which number)
                                 and settle (the answer)
  src/keysetSettle.ts            the same with a longer wait (Keys.lean)
  evm/src/TickerzNumbers.sol     check and carry, the same rules on a chain
  evm/src/TickerzResolver.sol    answer, the same rule on a chain

The model starts after `read`: each report has the shape of a report and good signatures. Ed25519, SHA-256 and the
reading of the text are not modelled. Where the code compares two hashes to see that a report is already here, the model
compares the reports. The model gives the answer and the report behind a yes or a no, not the reason, the refusals or
the moment. Times are UTC seconds.

scripts/lean-differential.ts checks that this and settle.ts give the same answer on questions made at random, and
evm/test/settle.test.ts checks settle.ts against the contracts.
-/

namespace Settle

inductive Status where
  | provisional | final | corrected
  deriving Repr, DecidableEq

/-- A signed report: which number, rule and period it is about, what it says, and the hash of the one it follows. -/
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
  replaces : Option Nat
  deriving Repr, DecidableEq

/-- What came: a report under the publisher's signature, and whether the public recount's signature on it came too. -/
structure Signed where
  report : Report
  recounted : Bool
  time : Nat
  deriving Repr, DecidableEq

/-- A report that passed `check`. -/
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

/-- A report is refused when it says it was signed later than it came, or before its own period began. The recount signs
provisional reports with the same words, so a report that comes with its signature and is not final is refused too. -/
def check (s : Signed) : Option Event :=
  if s.time < s.report.signedAt || s.report.signedAt < s.report.period then none
  else if s.recounted && s.report.status != .final then none
  else some ⟨s.report, s.recounted, s.time⟩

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

/-- No number here has its recount. -/
def open' (l : List Kept) : Bool := l.all fun k => k.recountedAt.isNone

/-- This entry is that report, here without its recount. -/
def waits (p : Place) (r : Report) (k : Kept) : Bool := k.place = p && k.report = r && k.recountedAt.isNone

/-- A place takes one recounted final report, and takes it whatever came before it. -/
def step (store : List Kept) (e : Event) : List Kept :=
  let p := placeOf store e.report
  if e.recounted && e.report.status != .final then store
  else if (held store p).any fun k => k.report = e.report then
    if e.recounted && open' (held store p) then
      store.map fun k => if waits p e.report k then { k with recountedAt := some e.time } else k
    else store
  else if (e.recounted && open' (held store p)) || follows (held store p).getLast? e.report then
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

/-- When a number recounted at `at'` can decide something, as the contracts have it: a day later. Keys.lean has another. The
theorems hold for any such rule `w`. -/
def aDay (at' : Nat) : Nat := at' + 86400

/-- The first number the recount signed, when it did, and the report that came after it. -/
def first : List Kept → Option (Kept × Nat × Option Kept)
  | [] => none
  | k :: rest => match k.recountedAt with
    | some at' => some (k, at', rest.head?)
    | none => first rest

/-- The first recounted number can decide the question, once its wait is over. -/
def good (w : Nat → Nat) (q : Question) (n : Kept) (at' : Nat) (next : Option Kept) : Bool :=
  at' < q.deadline && (match next with | some x => decide (w at' ≤ x.time) | none => true) &&
    n.report.settleable && n.report.decimals = q.decimals && q.periodEnd ≤ n.report.signedAt

/-- The answer at `now`, and the report that decided it. -/
def decide' (w : Nat → Nat) (q : Question) (l : List Kept) (now : Nat) : Answer × Option Report :=
  match first l with
  | some (n, at', next) =>
    if good w q n at' next then
      if now < w at' then (.open, none)
      else if q.above < n.report.value then (.yes, some n.report) else (.no, some n.report)
    else if now < q.deadline then (.open, none) else (.void, none)
  | none => if now < q.deadline then (.open, none) else (.void, none)

/-- What is kept of everything that came. -/
def keep (seen : List Signed) : List Kept := (seen.filterMap check).foldl step []

/-- What the question pays at `now`, from the reports that came by then, in the order they came. -/
def settleWith (w : Nat → Nat) (q : Question) (seen : List Signed) (now : Nat) : Answer × Option Report :=
  decide' w q (held (keep seen) q.place) now

/-- What it pays on the contracts, where a number always waits a day from its recount. -/
def settle (q : Question) (seen : List Signed) (now : Nat) : Answer × Option Report := settleWith aDay q seen now

variable {w : Nat → Nat}

/-! ### What one place can hold -/

/-- Only a final report has a recount, and only corrections follow one that has. While none has, only corrections follow
anything but a provisional report. -/
def Shape : List Kept → Prop
  | [] => True
  | k :: rest => (k.recountedAt.isSome → k.report.status = .final ∧ ∀ j ∈ rest, j.report.status = .corrected) ∧
      (open' (k :: rest) = true → k.report.status = .provisional ∨ ∀ j ∈ rest, j.report.status = .corrected) ∧ Shape rest

theorem open_cons {k : Kept} {l : List Kept} : open' (k :: l) = true ↔ k.recountedAt = none ∧ open' l = true := by
  simp [open', Option.isNone_iff_eq_none]

theorem open_first {l : List Kept} : open' l = true ↔ first l = none := by
  induction l with
  | nil => simp [open', first]
  | cons k rest ih =>
    rw [open_cons, ih]
    cases hk : k.recountedAt <;> simp [first, hk]

theorem shape_append {l : List Kept} {x : Kept} (h : Shape l) (hx : x.recountedAt.isSome → x.report.status = .final)
    (hf : (x.recountedAt.isSome ∧ open' l = true) ∨ follows l.getLast? x.report = true) : Shape (l ++ [x]) := by
  induction l with
  | nil => exact ⟨fun h => ⟨hx h, by simp⟩, fun _ => Or.inr (by simp), trivial⟩
  | cons k rest ih =>
    obtain ⟨h1, h2, h3⟩ := h
    have hrest : Shape (rest ++ [x]) := by
      cases rest with
      | nil => exact ⟨fun h => ⟨hx h, by simp⟩, fun _ => Or.inr (by simp), trivial⟩
      | cons r rs =>
        refine ih h3 ?_
        rcases hf with ⟨a, b⟩ | hf
        · exact Or.inl ⟨a, (open_cons.mp b).2⟩
        · exact Or.inr (by simpa [List.getLast?_cons_cons] using hf)
    -- When only corrections follow k, and k is not provisional, a report that follows the last one here is a correction.
    have last : k.report.status ≠ .provisional → (∀ j ∈ rest, j.report.status = .corrected) →
        follows (k :: rest).getLast? x.report = true → ∀ j ∈ rest ++ [x], j.report.status = .corrected := by
      intro hk hc hf j hj
      rcases List.mem_append.mp hj with hj | hj
      · exact hc j hj
      · simp at hj
        subst hj
        have hl : ((k :: rest).getLast (by simp)).report.status ≠ .provisional := by
          cases rest with
          | nil => simpa using hk
          | cons r rs =>
            rw [List.getLast_cons_cons, hc _ (List.getLast_mem _)]
            simp
        rw [List.getLast?_eq_some_getLast (by simp)] at hf
        cases hs : j.report.status <;> simp_all [follows]
    refine ⟨fun hk => ?_, fun ho => ?_, hrest⟩
    · obtain ⟨a, b⟩ := h1 hk
      refine ⟨a, ?_⟩
      rcases hf with ⟨_, hf⟩ | hf
      · simp [(open_cons.mp hf).1] at hk
      · exact last (by simp [a]) b hf
    · have ho' : open' (k :: rest) = true ∧ x.recountedAt = none := by
        obtain ⟨a, b⟩ := open_cons.mp ho
        have b : open' rest = true ∧ open' [x] = true := by simpa [open'] using b
        exact ⟨open_cons.mpr ⟨a, b.1⟩, (open_cons.mp b.2).1⟩
      rcases hf with ⟨hf, _⟩ | hf
      · simp [ho'.2] at hf
      · by_cases hp : k.report.status = .provisional
        · exact Or.inl hp
        · rcases h2 ho'.1 with h | h
          · exact absurd h hp
          · exact Or.inr (last hp h hf)

/-- When none has its recount, one final report can gain it. -/
theorem shape_map {l : List Kept} {s : Nat} (h : Shape l) (ho : open' l = true) (w : Kept → Bool) (hw : ∀ k, w k → k.report.status = .final) :
    Shape (l.map fun k => if w k then { k with recountedAt := some s } else k) := by
  induction l with
  | nil => trivial
  | cons k rest ih =>
    obtain ⟨_, h2, h3⟩ := h
    obtain ⟨hk, ho'⟩ := open_cons.mp ho
    have keeps : (∀ j ∈ rest, j.report.status = .corrected) →
        ∀ j ∈ rest.map (fun k => if w k then { k with recountedAt := some s } else k), j.report.status = .corrected := by
      intro hc j hj
      obtain ⟨i, hi, rfl⟩ := List.mem_map.mp hj
      have := hc i hi
      split <;> exact this
    refine ⟨?_, ?_, ih h3 ho'⟩
    · intro hs
      by_cases hc : w k
      · have hf := hw k hc
        rcases h2 ho with h | h
        · simp [hf] at h
        · exact ⟨by simp [hc, hf], keeps h⟩
      · simp [hc, hk] at hs
    · intro _
      rcases h2 ho with h | h
      · refine Or.inl ?_
        by_cases hc : w k <;> simp [hc, h]
      · exact Or.inr (keeps h)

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

theorem later_map {t s : Nat} {l : List Kept} (ho : open' l = true) (w : Kept → Bool) (hs : t ≤ s) :
    Later t l (l.map fun k => if w k then { k with recountedAt := some s } else k) := by
  have hf := open_first.mp ho
  simp only [Later, hf]
  induction l with
  | nil => intro n r nx he; simp [first] at he
  | cons k rest ih =>
    obtain ⟨hk, ho'⟩ := open_cons.mp ho
    intro n r nx he
    by_cases hc : w k
    · simp [first, hc] at he
      exact he.2.1 ▸ hs
    · have hc' : w k = false := by simpa using hc
      simp only [List.map_cons, hc', first, hk, Bool.false_eq_true, ite_false] at he
      exact ih ho' (open_first.mp ho') n r nx he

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
    have final : e.recounted = true → e.report.status = .final := by
      intro hr
      cases hs : e.report.status <;> simp_all
    split
    · split
      · rename_i hrec
        simp only [Bool.and_eq_true] at hrec
        have hw : ∀ k, waits (placeOf store e.report) e.report k = true → k.report.status = .final := by
          intro k hk
          simp only [waits, Bool.and_eq_true, decide_eq_true_eq] at hk
          exact hk.1.2 ▸ final hrec.1
        rw [held_map _ _ _ (by intro k; split <;> rfl)]
        by_cases hp : placeOf store e.report = p
        · rw [hp] at hrec
          exact ⟨shape_map h hrec.2 _ hw, fun t ht => later_map hrec.2 _ ht⟩
        · have same : ((held store p).map fun k => if waits (placeOf store e.report) e.report k then { k with recountedAt := some e.time } else k) = held store p := by
            rw [List.map_congr_left (g := id)]
            · simp
            · intro k hk
              have : k.place = p := by simpa [held] using (List.mem_filter.mp hk).2
              have : ¬ k.place = placeOf store e.report := fun hh => hp (hh ▸ this)
              simp [waits, this]
          rw [same]
          exact ⟨h, fun t _ => later_refl t _⟩
      · exact ⟨h, fun t _ => later_refl t _⟩
    · split
      · rename_i hfol
        rw [held_append]
        by_cases hp : placeOf store e.report = p
        · rw [hp] at hfol
          simp only [hp, ite_true]
          refine ⟨shape_append h ?_ ?_, fun t ht => later_append ht ?_⟩
          · intro hx
            cases hr : e.recounted
            · simp [hr] at hx
            · exact final hr
          · simp only [Bool.or_eq_true, Bool.and_eq_true] at hfol
            rcases hfol with ⟨a, b⟩ | hfol
            · exact Or.inl ⟨by simp [a], b⟩
            · exact Or.inr hfol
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

theorem shape_after {a l : List Kept} (h : Shape (a ++ l)) : Shape l := by
  induction a with
  | nil => exact h
  | cons x xs ih => exact ih h.2.2

/-- A number, rule and period takes one recounted final report. After it come only corrections, and none has a recount. -/
theorem one_recounted (seen : List Signed) (p : Place) {a b : List Kept} {k : Kept} (h : held (keep seen) p = a ++ k :: b)
    (hk : k.recountedAt.isSome) : k.report.status = .final ∧ ∀ j ∈ b, j.report.status = .corrected ∧ j.recountedAt = none := by
  have hs := shape_after (h ▸ shape_keep seen p)
  obtain ⟨hf, hc⟩ := hs.1 hk
  refine ⟨hf, fun j hj => ⟨hc j hj, ?_⟩⟩
  obtain ⟨c, d, rfl⟩ := List.append_of_mem hj
  have hj' := shape_after (a := k :: c) hs
  cases hr : j.recountedAt with
  | none => rfl
  | some t =>
    have := (hj'.1 (by simp [hr])).1
    simp [hc j (by simp)] at this

theorem check_same {s : Signed} {e : Event} (h : check s = some e) : e = ⟨s.report, s.recounted, s.time⟩ := by
  unfold check at h
  split at h
  · simp at h
  · split at h <;> simp at h; exact h.symm

/-- What is kept was signed by the time it came, once its period had begun. -/
theorem check_when {s : Signed} {e : Event} (h : check s = some e) : s.report.signedAt ≤ s.time ∧ s.report.period ≤ s.report.signedAt := by
  unfold check at h
  split at h
  · simp at h
  · rename_i hc
    simp only [Bool.or_eq_true, decide_eq_true_eq, not_or, Nat.not_lt] at hc
    exact hc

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
    (hm : ∀ s ∈ more, now ≤ s.time) (hp : (settleWith w q seen now).1 ≠ .open) :
    settleWith w q (seen ++ more) later = settleWith w q seen now := by
  unfold settleWith at *
  rw [keep_append]
  have hm' : ∀ e ∈ more.filterMap check, now ≤ e.time := by
    intro e he
    obtain ⟨s, hs, hc⟩ := List.mem_filterMap.mp he
    rw [check_same hc]; exact hm s hs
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
      have hg : good w q n r nx = false := by
        have : ¬ r < q.deadline := by omega
        simp [good, this]
      simp [hg]
  | some v =>
    obtain ⟨n, r, nx⟩ := v
    -- The first recounted number is the same later, and it is good later when, and only when, it is good now.
    have key : ∃ nx', first b = some (n, r, nx') ∧
        ((good w q n r nx = true ∧ ¬ now < w r → good w q n r nx' = true) ∧ (good w q n r nx = false → good w q n r nx' = false)) := by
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
            have : w r ≤ x.time := by omega
            simp only [good] at hg ⊢
            simpa [this] using hg
        · intro hg
          cases nx' with
          | none => exact hg
          | some x =>
            simp only [good] at hg ⊢
            cases h1 : decide (w r ≤ x.time) <;> simp_all
    obtain ⟨nx', hb, hyes, hno⟩ := key
    simp only [decide', ha, hb] at hp ⊢
    cases hg : good w q n r nx with
    | true =>
      simp only [hg, ite_true] at hp ⊢
      have hw : ¬ now < w r := by intro h; simp [h] at hp
      have hw' : ¬ later < w r := by omega
      simp [hyes ⟨hg, hw⟩, hw, hw']
    | false =>
      simp only [hg] at hp ⊢
      have hd : ¬ now < q.deadline := by intro h; simp [h] at hp
      have hd' : ¬ later < q.deadline := by omega
      simp [hno hg, hd, hd']

/-- Every question is answered: once its deadline has passed, and the wait of any number that came before it, it is never
open. -/
theorem always_answered (q : Question) (seen : List Signed) (now : Nat) (hd' : q.deadline ≤ now)
    (h : ∀ r, r < q.deadline → w r ≤ now) :
    (settleWith w q seen now).1 ≠ .open := by
  unfold settleWith decide'
  have hd : ¬ now < q.deadline := by omega
  cases hf : first (held (keep seen) q.place) with
  | none => simp [hd]
  | some v =>
    obtain ⟨n, r, nx⟩ := v
    cases hg : good w q n r nx with
    | false => simp [hg, hd]
    | true =>
      have : r < q.deadline := by simp [good] at hg; omega
      have hw : ¬ now < w r := Nat.not_lt.mpr (h r this)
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
              simp only [Bool.and_eq_true] at hrec
              exact ⟨e, by simp, hw.1.2.symm, hrec.1, by simpa using hr⟩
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

/-- A yes or a no comes from one final report about the question's own number, rule and period, which came with the
recount's signature on it before the deadline. It may settle a market, was signed once the period was over and has had
its wait. Yes is above the line; no is not. -/
theorem paid_means (q : Question) (seen : List Signed) (now : Nat) (a : Answer) (r : Report)
    (h : settleWith w q seen now = (a, some r)) :
    ∃ s ∈ seen, s.report = r ∧ s.recounted = true ∧ r.status = .final ∧
      (r.number = q.place.number ∧ r.rule = q.place.rule ∧ r.period = q.place.period) ∧
      s.time < q.deadline ∧ w s.time ≤ now ∧
      r.settleable = true ∧ r.decimals = q.decimals ∧ q.periodEnd ≤ r.signedAt ∧
      ((a = .yes ∧ q.above < r.value) ∨ (a = .no ∧ r.value ≤ q.above)) := by
  unfold settleWith decide' at h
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
        obtain rfl := check_same hc
        simp only at h1 h2 h3
        obtain ⟨a', b', hl⟩ := List.append_of_mem hmem
        have hfin : n.report.status = .final := (one_recounted seen q.place hl (by simp [hrec])).1
        obtain ⟨w1, w2, w3⟩ := kept_where (seen.filterMap check) [] (by simp) n hstore
        have w3 := w3 (by simp [hfin])
        simp only [good, Bool.and_eq_true, decide_eq_true_eq] at hg
        obtain ⟨⟨⟨⟨g1, _⟩, g3⟩, g4⟩, g5⟩ := hg
        have hr : n.report = r ∧ ((a = .yes ∧ q.above < n.report.value) ∨ (a = .no ∧ n.report.value ≤ q.above)) := by
          split at h
          · rename_i hv; simp at h; exact ⟨h.2, Or.inl ⟨h.1.symm, hv⟩⟩
          · rename_i hv; simp at h; exact ⟨h.2, Or.inr ⟨h.1.symm, by omega⟩⟩
        obtain ⟨rfl, hv⟩ := hr
        exact ⟨s, hs, h1, h2, hfin, ⟨by rw [← w1, hplace], by rw [← w3, hplace], by rw [← w2, hplace]⟩,
          by omega, by have := congrArg w h3; omega, g3, g4, g5, hv⟩
    · split at h <;> simp at h

/-- This report is about the question's own number, rule and period. -/
def About (q : Question) (r : Report) : Prop := r.number = q.place.number ∧ r.rule = q.place.rule ∧ r.period = q.place.period

/-- With the publisher's key alone nobody makes a question pay another number. `seen` is anything at all under that key.
When `r` is the only report about the question's number, rule and period the recount signed, no other decides it. -/
theorem only_the_number_the_recount_signed_pays (q : Question) (seen : List Signed) (now : Nat) (a : Answer) (r x : Report)
    (hone : ∀ s ∈ seen, s.recounted = true → About q s.report → s.report = r) (h : settleWith w q seen now = (a, some x)) : x = r := by
  obtain ⟨s, hs, hx, hc, _, ha, _⟩ := paid_means q seen now a x h
  exact hx ▸ hone s hs hc (hx ▸ ha)

/-- A place never holds the same report twice. -/
def Once (l : List Kept) : Prop := l.Pairwise fun a b => a.report ≠ b.report

theorem once_step {store : List Kept} {e : Event} {p : Place} (h : Once (held store p)) : Once (held (step store e) p) := by
  unfold step
  simp only
  split
  · exact h
  · split
    · split
      · rw [held_map _ _ _ (by intro k; split <;> rfl)]
        refine List.pairwise_map.mpr (h.imp ?_)
        intro a b hab
        split <;> split <;> exact hab
      · exact h
    · rename_i hany
      split
      · rw [held_append]
        by_cases hp : placeOf store e.report = p
        · simp only [hp, ite_true]
          refine List.pairwise_append.mpr ⟨h, by simp, fun a ha b hb => ?_⟩
          simp at hb
          subst hb
          intro heq
          exact hany (List.any_eq_true.mpr ⟨a, hp ▸ ha, by simpa using heq⟩)
        · simpa only [hp, ite_false] using h
      · exact h

theorem once_fold (p : Place) (events : List Event) (store : List Kept) (h : Once (held store p)) :
    Once (held (events.foldl step store) p) := by
  induction events generalizing store with
  | nil => exact h
  | cons e es ih => exact ih _ (once_step h)

/-- The number `rep`, and right behind it a report that came at `t`, before the number had had its wait. -/
def Corrected (w : Nat → Nat) (t : Nat) (rep : Report) (l : List Kept) : Prop :=
  ∃ pre n c rest, l = pre ++ n :: c :: rest ∧ n.report = rep ∧ (∀ k ∈ pre ++ c :: rest, k.report ≠ rep) ∧
    c.time = t ∧ ∀ r, n.recountedAt = some r → t < w r

theorem corrected_step (hlt : ∀ t, t < w t) {store : List Kept} {e : Event} {p : Place} {t : Nat} {rep : Report} (h : Corrected w t rep (held store p)) (ht : t ≤ e.time) :
    Corrected w t rep (held (step store e) p) := by
  obtain ⟨pre, n, c, rest, hl, h1, h2, h3, h4⟩ := h
  unfold step
  simp only
  split
  · exact ⟨pre, n, c, rest, hl, h1, h2, h3, h4⟩
  · split
    · split
      · rw [held_map _ _ _ (by intro k; split <;> rfl), hl]
        refine ⟨_, _, _, _, by rw [List.map_append, List.map_cons, List.map_cons], ?_, ?_, ?_, ?_⟩
        · split <;> exact h1
        · intro k hk
          rcases List.mem_append.mp hk with hk | hk
          · obtain ⟨i, hi, rfl⟩ := List.mem_map.mp hk
            have := h2 i (List.mem_append_left _ hi)
            split <;> exact this
          · rcases List.mem_cons.mp hk with rfl | hk
            · have := h2 c (by simp)
              split <;> exact this
            · obtain ⟨i, hi, rfl⟩ := List.mem_map.mp hk
              have := h2 i (List.mem_append_right _ (List.mem_cons_of_mem _ hi))
              split <;> exact this
        · split <;> exact h3
        · intro r hr
          split at hr
          · simp at hr; have := hlt r
            omega
          · exact h4 r hr
      · exact ⟨pre, n, c, rest, hl, h1, h2, h3, h4⟩
    · rename_i hany
      split
      · rw [held_append]
        by_cases hp : placeOf store e.report = p
        · simp only [hp, ite_true]
          refine ⟨pre, n, c, rest ++ [_], by rw [hl]; simp only [List.append_assoc, List.cons_append]; rfl, h1, ?_, h3, h4⟩
          intro k hk
          rw [← List.cons_append, ← List.append_assoc] at hk
          rcases List.mem_append.mp hk with hk | hk
          · exact h2 k hk
          · simp at hk
            subst hk
            intro heq
            exact hany (List.any_eq_true.mpr ⟨n, by rw [hp, hl]; simp, by simpa using h1.trans heq.symm⟩)
        · simp only [hp, ite_false]
          exact ⟨pre, n, c, rest, hl, h1, h2, h3, h4⟩
      · exact ⟨pre, n, c, rest, hl, h1, h2, h3, h4⟩

theorem corrected_fold (hlt : ∀ t, t < w t) {t : Nat} {p : Place} {rep : Report} (more : List Event) (hm : ∀ e ∈ more, t ≤ e.time) (store : List Kept)
    (h : Corrected w t rep (held store p)) : Corrected w t rep (held (more.foldl step store) p) := by
  induction more generalizing store with
  | nil => exact h
  | cons e es ih =>
    exact ih (fun x hx => hm x (List.mem_cons_of_mem _ hx)) _ (corrected_step hlt h (hm e (List.mem_cons_self ..)))

theorem first_split {a b : List Kept} {k : Kept} {r : Nat} {nx : Option Kept} (h : first (a ++ b) = some (k, r, nx)) :
    k ∈ a ∨ first b = some (k, r, nx) := by
  induction a with
  | nil => exact Or.inr h
  | cons x xs ih =>
    cases hx : x.recountedAt with
    | some s => simp [first, hx] at h; exact Or.inl (h.1 ▸ List.mem_cons_self ..)
    | none =>
      simp only [List.cons_append, first, hx] at h
      rcases ih h with h | h
      · exact Or.inl (List.mem_cons_of_mem _ h)
      · exact Or.inr h

theorem corrected_pays_nothing {q : Question} {l : List Kept} {t : Nat} {rep : Report} (h : Corrected w t rep l) (now : Nat) :
    (decide' w q l now).2 ≠ some rep := by
  obtain ⟨pre, n, c, rest, rfl, h1, h2, h3, h4⟩ := h
  intro hd
  unfold decide' at hd
  cases hf : first (pre ++ n :: c :: rest) with
  | none => simp only [hf] at hd; split at hd <;> simp at hd
  | some v =>
    obtain ⟨k, r, nx⟩ := v
    simp only [hf] at hd
    split at hd
    · rename_i hg
      have hk : k.report = rep := by
        split at hd
        · simp at hd
        · split at hd <;> simpa using hd
      rcases first_split hf with hm | hf
      · exact h2 k (List.mem_append_left _ hm) hk
      · cases hr : n.recountedAt with
        | none =>
          simp only [first, hr] at hf
          exact h2 k (List.mem_append_right _ (first_mem (l := c :: rest) (by simpa [first] using hf)).1) hk
        | some s =>
          simp [first, hr] at hf
          obtain ⟨_, rfl, rfl⟩ := hf
          have := h4 s hr
          simp only [good, Bool.and_eq_true, decide_eq_true_eq] at hg
          omega
    · split at hd <;> simp at hd

theorem corrected_now (hlt : ∀ t, t < w t) (q : Question) (seen more : List Signed) (c : Signed) (n : Kept)
    (hn : (held (keep seen) q.place).getLast? = some n) (hf : n.report.status = .final)
    (hh : ∀ k ∈ keep seen, k.report.hash = n.report.hash → k = n)
    (hp : c.recounted = false) (hc : c.report.status = .corrected) (hr : c.report.replaces = some n.report.hash)
    (hw : c.report.number = q.place.number ∧ c.report.period = q.place.period)
    (ho : c.report.period ≤ c.report.signedAt ∧ c.report.signedAt ≤ c.time)
    (hnew : ∀ k ∈ held (keep seen) q.place, k.report ≠ c.report)
    (hin : ∀ t, n.recountedAt = some t → c.time < w t) (hm : ∀ s ∈ more, c.time ≤ s.time) :
    Corrected w c.time n.report (held (keep (seen ++ c :: more)) q.place) := by
  have honce : Once (held (keep seen) q.place) := once_fold q.place _ [] List.Pairwise.nil
  obtain ⟨hstore, hplace⟩ := List.mem_filter.mp (List.mem_of_getLast? hn)
  simp only [decide_eq_true_eq] at hplace
  obtain ⟨pre, hl⟩ := List.getLast?_eq_some_iff.mp hn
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
  have hnew' : (held (keep seen) q.place).any (fun k => decide (k.report = c.report)) = false := by
    simp only [List.any_eq_false, decide_eq_true_eq]
    exact hnew
  have hstep : step (keep seen) ⟨c.report, false, c.time⟩ = keep seen ++ [⟨c.report, q.place, c.time, none⟩] := by
    simp [step, hpl, hnew', hn, follows, hc, hr]
  have hkeep : keep (seen ++ c :: more) =
      (more.filterMap check).foldl step (keep seen ++ [⟨c.report, q.place, c.time, none⟩]) := by
    rw [keep_append]
    have : check c = some ⟨c.report, false, c.time⟩ := by
      have a : ¬ c.time < c.report.signedAt := by omega
      have b : ¬ c.report.signedAt < c.report.period := by omega
      simp [check, hp, a, b]
    simp [this, hstep]
  rw [hkeep]
  refine corrected_fold hlt _ ?_ _ ⟨pre, n, ⟨c.report, q.place, c.time, none⟩, [], ?_, rfl, ?_, rfl, hin⟩
  · intro e he
    obtain ⟨s, hs, hc⟩ := List.mem_filterMap.mp he
    rw [check_same hc]; exact hm s hs
  · rw [held_append, hl]; simp
  · intro k hk
    rcases List.mem_append.mp hk with hk | hk
    · rw [hl] at honce
      exact (List.pairwise_append.mp honce).2.2 k hk n (by simp)
    · simp at hk
      subst hk
      intro heq
      simp [← heq, hc] at hf

/-- A correction in time stops the number. When the final report `n` is the last one filed for the question, and a
correction of it comes before its recount, or before its wait is over, `n` never decides the question, whatever comes
after. `hh` says no other report kept has the same hash, and `hnew` that the correction was not here before. -/
theorem corrected_in_time_never_pays (hlt : ∀ t, t < w t) (q : Question) (seen more : List Signed) (c : Signed) (n : Kept)
    (hn : (held (keep seen) q.place).getLast? = some n) (hf : n.report.status = .final)
    (hh : ∀ k ∈ keep seen, k.report.hash = n.report.hash → k = n)
    (hp : c.recounted = false) (hc : c.report.status = .corrected) (hr : c.report.replaces = some n.report.hash)
    (hw : c.report.number = q.place.number ∧ c.report.period = q.place.period)
    (ho : c.report.period ≤ c.report.signedAt ∧ c.report.signedAt ≤ c.time)
    (hnew : ∀ k ∈ held (keep seen) q.place, k.report ≠ c.report)
    (hin : ∀ t, n.recountedAt = some t → c.time < w t) (hm : ∀ s ∈ more, c.time ≤ s.time) (now : Nat) :
    (settleWith w q (seen ++ c :: more) now).2 ≠ some n.report :=
  corrected_pays_nothing (corrected_now hlt q seen more c n hn hf hh hp hc hr hw ho hnew hin hm) now

/-- A recounted final report at the end is the first recounted one. -/
theorem first_last {l : List Kept} (h : Shape l) {n : Kept} {t : Nat} (hl : l.getLast? = some n) (hf : n.report.status = .final)
    (hr : n.recountedAt = some t) : first l = some (n, t, none) := by
  induction l with
  | nil => simp at hl
  | cons k rest ih =>
    cases rest with
    | nil => simp at hl; subst hl; simp [first, hr]
    | cons x xs =>
      rw [List.getLast?_cons_cons] at hl
      cases hk : k.recountedAt with
      | none => simp only [first, hk]; simpa only [first] using ih h.2.2 hl
      | some s =>
        have := (h.1 (by simp [hk])).2 n (List.mem_of_getLast? hl)
        simp [hf] at this

/-- When the corrected number had its recount, the question then pays neither a yes nor a no, whatever comes after. -/
theorem a_recounted_number_corrected_in_time_is_void (hlt : ∀ t, t < w t) (q : Question) (seen more : List Signed) (c : Signed) (n : Kept) (t : Nat)
    (hn : (held (keep seen) q.place).getLast? = some n) (hf : n.report.status = .final)
    (hh : ∀ k ∈ keep seen, k.report.hash = n.report.hash → k = n)
    (hp : c.recounted = false) (hc : c.report.status = .corrected) (hr : c.report.replaces = some n.report.hash)
    (hw : c.report.number = q.place.number ∧ c.report.period = q.place.period)
    (ho : c.report.period ≤ c.report.signedAt ∧ c.report.signedAt ≤ c.time)
    (hnew : ∀ k ∈ held (keep seen) q.place, k.report ≠ c.report)
    (ht : n.recountedAt = some t) (hin : c.time < w t) (hm : ∀ s ∈ more, c.time ≤ s.time) (now : Nat) :
    (settleWith w q (seen ++ c :: more) now).2 = none := by
  have h := corrected_in_time_never_pays hlt q seen more c n hn hf hh hp hc hr hw ho hnew (by simp [ht]; exact hin) hm now
  have hL := (fold_ok q.place 0 ((c :: more).filterMap check) (by simp) _ (shape_keep seen q.place)).2
  rw [← keep_append] at hL
  simp only [Later, first_last (shape_keep seen q.place) hn hf ht] at hL
  obtain ⟨nx, hb, _⟩ := hL
  unfold settleWith decide' at h ⊢
  simp only [hb] at h ⊢
  split
  · rename_i hg
    simp only [hg, ite_true] at h
    split
    · rfl
    · rename_i hlt
      simp only [hlt, ite_false] at h
      split at h <;> simp at h
  · split <;> rfl

/-- While nothing has its recount, `r` here is the last one here. -/
def LastR (r : Report) (l : List Kept) : Prop := open' l = true → ∀ a k b, l = a ++ k :: b → k.report = r → b = []

theorem open_append {a b : List Kept} : open' (a ++ b) = true ↔ open' a = true ∧ open' b = true := by simp [open']

theorem follows_final {l : Kept} {x r : Report} (hl : l.report = r) (hf : r.status = .final)
    (h : follows (some l) x = true) : x.status = .corrected ∧ x.replaces = some r.hash := by
  subst hl
  cases hs : x.status <;> simp_all [follows]

theorem lastR_step {store : List Kept} {e : Event} {p : Place} {r : Report} (hf : r.status = .final)
    (hc : ¬ (e.report.status = .corrected ∧ e.report.replaces = some r.hash)) (h : LastR r (held store p)) :
    LastR r (held (step store e) p) := by
  unfold step
  simp only
  split
  · exact h
  · split
    · rename_i hany
      split
      · rename_i hrec
        simp only [Bool.and_eq_true] at hrec
        rw [held_map _ _ _ (by intro k; split <;> rfl)]
        by_cases hp : placeOf store e.report = p
        · intro ho
          obtain ⟨k, hk, hkr⟩ := List.any_eq_true.mp hany
          have hkn : k.recountedAt = none := by
            have := hrec.2; simp only [open', List.all_eq_true, Option.isNone_iff_eq_none] at this; exact this k hk
          have hkp : k.place = placeOf store e.report := by simpa [held] using (List.mem_filter.mp hk).2
          have hw : waits (placeOf store e.report) e.report k = true := by
            simp only [decide_eq_true_eq] at hkr
            simp [waits, hkp, hkr, hkn]
          simp only [open', List.all_eq_true] at ho
          have := ho _ (List.mem_map.mpr ⟨k, hp ▸ hk, rfl⟩)
          simp [hw] at this
        · have same : ((held store p).map fun k => if waits (placeOf store e.report) e.report k then { k with recountedAt := some e.time } else k) = held store p := by
            rw [List.map_congr_left (g := id)]
            · simp
            · intro k hk
              have : k.place = p := by simpa [held] using (List.mem_filter.mp hk).2
              have : ¬ k.place = placeOf store e.report := fun hh => hp (hh ▸ this)
              simp [waits, this]
          rw [same]; exact h
      · exact h
    · split
      · rename_i hfol
        rw [held_append]
        by_cases hp : placeOf store e.report = p
        · simp only [hp, ite_true]
          rw [hp] at hfol
          intro ho a k b hl hk
          obtain ⟨ho1, ho2⟩ := open_append.mp ho
          have hnr : e.recounted = false := by
            cases hr : e.recounted
            · rfl
            · simp [open', hr] at ho2
          simp only [hnr, Bool.false_and, Bool.false_or] at hfol
          rcases List.eq_nil_or_concat b with rfl | ⟨b', y, rfl⟩
          · rfl
          · exfalso
            rw [List.concat_eq_append] at hl
            have hl' : held store p ++ [(⟨e.report, p, e.time, if e.recounted then some e.time else none⟩ : Kept)] = (a ++ k :: b') ++ [y] := by
              simpa using hl
            obtain ⟨h1, _⟩ := List.append_inj' hl' rfl
            have hb := h ho1 a k b' h1 hk
            subst hb
            rw [h1, List.getLast?_append] at hfol
            simp at hfol
            exact hc (follows_final hk hf hfol)
        · simp only [hp, ite_false]; exact h
      · exact h

theorem lastR_fold {p : Place} {r : Report} (hf : r.status = .final) (es : List Event)
    (hc : ∀ e ∈ es, ¬ (e.report.status = .corrected ∧ e.report.replaces = some r.hash)) (store : List Kept)
    (h : LastR r (held store p)) : LastR r (held (es.foldl step store) p) := by
  induction es generalizing store with
  | nil => exact h
  | cons e es ih => exact ih (fun x hx => hc x (List.mem_cons_of_mem _ hx)) _ (lastR_step hf (hc e (List.mem_cons_self ..)) h)

/-- `r` has its recount from `t`, nothing before it has one, and what follows came once its wait was over. -/
def Stands (w : Nat → Nat) (r : Report) (t : Nat) (l : List Kept) : Prop :=
  ∃ a k b, l = a ++ k :: b ∧ open' a = true ∧ k.report = r ∧ k.recountedAt = some t ∧ ∀ x, b.head? = some x → w t ≤ x.time

theorem stands_step {store : List Kept} {e : Event} {p : Place} {r : Report} {t : Nat} (hf : r.status = .final)
    (hc : e.report.status = .corrected → e.report.replaces = some r.hash → w t ≤ e.time) (h : Stands w r t (held store p)) :
    Stands w r t (held (step store e) p) := by
  obtain ⟨a, k, b, hl, ha, hk, hr, hb⟩ := h
  have hno : open' (held store p) = false := by rw [hl]; simp [open', hr]
  unfold step
  simp only
  split
  · exact ⟨a, k, b, hl, ha, hk, hr, hb⟩
  · split
    · split
      · rename_i hrec
        simp only [Bool.and_eq_true] at hrec
        have hp : ¬ placeOf store e.report = p := by intro hp; rw [hp, hno] at hrec; simp at hrec
        rw [held_map _ _ _ (by intro k; split <;> rfl)]
        rw [List.map_congr_left (g := id)]
        · simpa using ⟨a, k, b, hl, ha, hk, hr, hb⟩
        · intro j hj
          have : j.place = p := by simpa [held] using (List.mem_filter.mp hj).2
          have : ¬ j.place = placeOf store e.report := fun hh => hp (hh ▸ this)
          simp [waits, this]
      · exact ⟨a, k, b, hl, ha, hk, hr, hb⟩
    · split
      · rename_i hfol
        rw [held_append]
        by_cases hp : placeOf store e.report = p
        · simp only [hp, ite_true]
          rw [hp, hno] at hfol
          simp only [Bool.and_false, Bool.false_or] at hfol
          refine ⟨a, k, b ++ [_], by rw [hl]; simp only [List.append_assoc, List.cons_append]; rfl, ha, hk, hr, ?_⟩
          intro x hx
          cases b with
          | cons y ys => exact hb x (by simpa using hx)
          | nil =>
            simp at hx; subst hx
            rw [hl, List.getLast?_append] at hfol
            simp at hfol
            obtain ⟨h1, h2⟩ := follows_final hk hf hfol
            exact hc h1 h2
        · simp only [hp, ite_false]; exact ⟨a, k, b, hl, ha, hk, hr, hb⟩
      · exact ⟨a, k, b, hl, ha, hk, hr, hb⟩

theorem stands_fold {p : Place} {r : Report} {t : Nat} (hf : r.status = .final) (es : List Event)
    (hc : ∀ e ∈ es, e.report.status = .corrected → e.report.replaces = some r.hash → w t ≤ e.time) (store : List Kept)
    (h : Stands w r t (held store p)) : Stands w r t (held (es.foldl step store) p) := by
  induction es generalizing store with
  | nil => exact h
  | cons e es ih => exact ih (fun x hx => hc x (List.mem_cons_of_mem _ hx)) _ (stands_step hf (hc e (List.mem_cons_self ..)) h)

theorem first_stands {r : Report} {t : Nat} {l : List Kept} (h : Stands w r t l) :
    ∃ k nx, first l = some (k, t, nx) ∧ k.report = r ∧ ∀ x, nx = some x → w t ≤ x.time := by
  obtain ⟨a, k, b, rfl, ha, hk, hr, hb⟩ := h
  refine ⟨k, b.head?, ?_, hk, hb⟩
  clear hb
  induction a with
  | nil => simp [first, hr]
  | cons x xs ih => obtain ⟨hx, hxs⟩ := open_cons.mp ha; simpa [first, hx] using ih hxs

/-- Nothing but a correction of it keeps the recount's number from paying. `seen` and `more` are anything at all that
came before and after: false numbers under the publisher's key, finals the recount never signed, corrections of them.
When the recount signed no other report about the question's number, rule and period before, and no correction of this one
comes until its wait is over, it pays yes above the line and no at or below it from then on. -/
theorem only_a_correction_of_it_stops_it (q : Question) (seen more : List Signed) (r : Report) (t now : Nat)
    (hone : ∀ s ∈ seen, s.recounted = true → ¬ About q s.report)
    (hcs : ∀ s ∈ seen, ¬ (s.report.status = .corrected ∧ s.report.replaces = some r.hash))
    (hcm : ∀ s ∈ more, s.report.status = .corrected → s.report.replaces = some r.hash → w t ≤ s.time)
    (hq : About q r) (hst : r.status = .final)
    (hs : r.settleable = true) (hd : r.decimals = q.decimals) (he : q.periodEnd ≤ r.signedAt)
    (h1 : r.period ≤ r.signedAt) (h2 : r.signedAt ≤ t) (ht : t < q.deadline) (hn : w t ≤ now) :
    settleWith w q (seen ++ ⟨r, true, t⟩ :: more) now = (if q.above < r.value then .yes else .no, some r) := by
  have hc : check ⟨r, true, t⟩ = some ⟨r, true, t⟩ := by
    have a : ¬ t < r.signedAt := by omega
    have b : ¬ r.signedAt < r.period := by omega
    simp [check, hst, a, b]
  have hfree : ∀ k ∈ held (keep seen) q.place, k.recountedAt = none := by
    intro k hk
    cases hr : k.recountedAt with
    | none => rfl
    | some u =>
      exfalso
      obtain ⟨hstore, hplace⟩ := List.mem_filter.mp hk
      simp only [decide_eq_true_eq] at hplace
      obtain ⟨e, he, h1, h2, _⟩ := kept_came (seen.filterMap check) [] [] (by simp) k hstore u hr
      obtain ⟨s, hs, hc⟩ := List.mem_filterMap.mp (by simpa using he)
      obtain rfl := check_same hc
      simp only at h1 h2
      obtain ⟨a, b, hl⟩ := List.append_of_mem hk
      have hfin := (one_recounted seen q.place hl (by simp [hr])).1
      obtain ⟨w1, w2, w3⟩ := kept_where (seen.filterMap check) [] (by simp) k hstore
      have w3 := w3 (by simp [hfin])
      exact hone s hs h2 (h1 ▸ ⟨by rw [← w1, hplace], by rw [← w3, hplace], by rw [← w2, hplace]⟩)
  have hpl : placeOf (keep seen) r = q.place := by simp [placeOf, hst, hq.1, hq.2.1, hq.2.2]
  have ho : open' (held (keep seen) q.place) = true := by
    simp only [open', List.all_eq_true, Option.isNone_iff_eq_none]; exact hfree
  have hlast : LastR r (held (keep seen) q.place) := by
    refine lastR_fold hst _ ?_ [] ?_
    · intro e he
      obtain ⟨s, hs, hc⟩ := List.mem_filterMap.mp he
      rw [check_same hc]; exact hcs s hs
    · intro _ a k b hl; simp [held] at hl
  have h0 : Stands w r t (held (step (keep seen) ⟨r, true, t⟩) q.place) := by
    by_cases hany : (held (keep seen) q.place).any (fun k => decide (k.report = r)) = true
    · have e : step (keep seen) ⟨r, true, t⟩ = (keep seen).map fun k => if waits q.place r k then { k with recountedAt := some t } else k := by
        simp only [step, hst, hpl, hany, ho]; simp
      rw [e, held_map _ _ _ (by intro k; split <;> rfl)]
      obtain ⟨k, hk, hkr⟩ := List.any_eq_true.mp hany
      simp only [decide_eq_true_eq] at hkr
      obtain ⟨a, b, hl⟩ := List.append_of_mem hk
      have hb := hlast ho a k b hl hkr
      subst hb
      have hkp : k.place = q.place := by simpa [held] using (List.mem_filter.mp hk).2
      have hkw : waits q.place r k = true := by simp [waits, hkp, hkr, hfree k hk]
      have hno : ∀ j ∈ a, waits q.place r j = false := by
        intro j hj
        obtain ⟨c, d, rfl⟩ := List.append_of_mem hj
        by_cases hjr : j.report = r
        · have := hlast ho c j (d ++ [k]) (by rw [hl]; simp) hjr
          simp at this
        · simp [waits, hjr]
      rw [hl]
      refine ⟨a, { k with recountedAt := some t }, [], ?_, ?_, hkr, rfl, by simp⟩
      · rw [List.map_append, List.map_congr_left (g := id) (l := a)]
        · simp [hkw]
        · intro j hj; simp [hno j hj]
      · rw [hl] at ho; exact (open_append.mp ho).1
    · have hany' : (held (keep seen) q.place).any (fun k => decide (k.report = r)) = false := by simpa using hany
      have e : step (keep seen) ⟨r, true, t⟩ = keep seen ++ [⟨r, q.place, t, some t⟩] := by
        simp only [step, hst, hpl, hany', ho]; simp
      rw [e, held_append]
      exact ⟨_, _, [], by simp only [ite_true]; rfl, ho, rfl, rfl, by simp⟩
  have h3 : Stands w r t (held (keep (seen ++ ⟨r, true, t⟩ :: more)) q.place) := by
    rw [keep_append]
    simp only [List.filterMap_cons, hc, List.foldl_cons]
    refine stands_fold hst _ ?_ _ h0
    intro e he
    obtain ⟨s, hs, hc⟩ := List.mem_filterMap.mp he
    rw [check_same hc]; exact hcm s hs
  obtain ⟨k, nx, hf, rfl, hx⟩ := first_stands h3
  have hg : good w q k t nx = true := by
    cases nx with
    | none => simp [good, ht, hs, hd, he]
    | some x => simp [good, ht, hs, hd, he, hx x rfl]
  have hw' : ¬ now < w t := by omega
  simp only [settleWith, decide', hf, hg, hw', ite_true, ite_false]
  split <;> rfl

/-! ### Worked cases

The theorems above also hold for a program that keeps no report at all. These say what ordinary questions pay. -/

namespace Cases

/-- Is the number above 4? The period ends at 50 and the deadline is 90000. -/
local notation "aboveFour" => Question.mk (Place.mk 1 7 0) 50 4 0 90000
local notation "aProvisional" => Report.mk 1 1 7 0 5 0 100 Status.provisional true none
local notation "aFinal" => Report.mk 2 1 7 0 5 0 86500 Status.final true (some 1)
/-- It corrects the final report, under a new rule. -/
local notation "aCorrection" => Report.mk 3 1 8 0 3 0 90100 Status.corrected true (some 2)
/-- Another number's report, under another rule. -/
local notation "another" => Report.mk 4 2 9 0 5 0 87000 Status.provisional true none
local notation "itsRecount" => Signed.mk aFinal true 86500

theorem yes_once_the_day_is_over : settle aboveFour [⟨aProvisional, false, 100⟩, itsRecount] (86500 + 86400) = (.yes, some aFinal) := by decide
theorem no_at_the_line : settle { aboveFour with above := 5 } [itsRecount] 172900 = (.no, some aFinal) := by decide
theorem open_until_then : settle aboveFour [⟨aProvisional, false, 100⟩, itsRecount] (86500 + 86399) = (.open, none) := by decide
theorem a_final_report_can_come_first : settle aboveFour [itsRecount] 172900 = (.yes, some aFinal) := by decide
theorem its_recount_can_come_later :
    settle aboveFour [⟨aProvisional, false, 100⟩, ⟨aFinal, false, 86500⟩, ⟨aFinal, true, 86510⟩] 172910 = (.yes, some aFinal) := by decide
theorem no_recount_is_void : settle aboveFour [⟨aProvisional, false, 100⟩, ⟨aFinal, false, 86500⟩] 90000 = (.void, none) := by decide
theorem sent_again_does_not_restart_the_day : settle aboveFour [itsRecount, ⟨aFinal, true, 170000⟩] 172900 = (.yes, some aFinal) := by decide
theorem a_correction_in_time_is_void :
    settle aboveFour [itsRecount, ⟨another, false, 87000⟩, ⟨aCorrection, false, 90100⟩] 172900 = (.void, none) := by decide
theorem a_correction_before_the_recount_is_void :
    settle aboveFour [⟨aFinal, false, 86500⟩, ⟨{ aCorrection with signedAt := 87000 }, false, 87000⟩, ⟨aFinal, true, 88000⟩] 175000 = (.void, none) := by decide
theorem a_correction_a_day_later_changes_nothing : settle aboveFour [itsRecount, ⟨aCorrection, false, 172900⟩] 172900 = (.yes, some aFinal) := by decide
theorem a_correction_of_another_report_changes_nothing :
    settle aboveFour [itsRecount, ⟨{ aCorrection with replaces := some 1 }, false, 90100⟩] 172900 = (.yes, some aFinal) := by decide
theorem a_correction_of_nothing_is_not_kept :
    settle aboveFour [⟨{ aCorrection with rule := 7, signedAt := 90 }, false, 90⟩, itsRecount] 172900 = (.yes, some aFinal) := by decide
/-- It is not kept, so it counts when it comes again behind the report it corrects. -/
theorem a_correction_that_came_first_counts_when_it_comes_again :
    settle aboveFour [⟨{ aCorrection with rule := 7, signedAt := 86500 }, false, 86500⟩, itsRecount, ⟨{ aCorrection with rule := 7, signedAt := 86500 }, false, 86600⟩] 172900 = (.void, none) := by decide
/-- A final report signed at the same second as the last provisional one is not newer. Without its recount it is not
kept, nor is the correction that names it, and the recount brings it in later. -/
theorem a_final_report_of_the_same_second_is_not_newer :
    settle aboveFour [⟨{ aProvisional with hash := 5, signedAt := 86500 }, false, 86500⟩, ⟨aFinal, false, 86500⟩, ⟨{ aCorrection with signedAt := 86500 }, false, 86500⟩, itsRecount] 172900 = (.yes, some aFinal) := by decide
/-- What the publisher's key alone signs does not keep the recounted number out: not a correction of the provisional
report, not a final report the recount never signed, not a provisional one signed at the same second. -/
theorem a_correction_of_the_provisional_number_keeps_nothing_out :
    settle aboveFour [⟨aProvisional, false, 100⟩, ⟨{ aCorrection with replaces := some 1, signedAt := 150 }, false, 150⟩, itsRecount] 172900 = (.yes, some aFinal) := by decide
theorem a_false_final_report_keeps_nothing_out :
    settle aboveFour [⟨{ aFinal with hash := 5, value := 1, signedAt := 200 }, false, 200⟩, itsRecount] 172900 = (.yes, some aFinal) := by decide
theorem a_provisional_report_as_new_keeps_nothing_out :
    settle aboveFour [⟨{ aProvisional with hash := 5, signedAt := 86500 }, false, 86500⟩, itsRecount] 172900 = (.yes, some aFinal) := by decide
theorem a_second_recounted_number_changes_nothing :
    settle aboveFour [itsRecount, ⟨{ aFinal with hash := 6, value := 1, replaces := some 5 }, true, 86600⟩] 172900 =
      (.yes, some aFinal) := by decide
theorem signed_later_than_it_came_is_void : settle aboveFour [⟨aFinal, true, 86499⟩] 172900 = (.void, none) := by decide
theorem a_recount_of_a_report_that_is_not_final_is_void :
    settle aboveFour [⟨{ aProvisional with signedAt := 86500 }, true, 86500⟩, ⟨aProvisional, false, 86500⟩, ⟨{ aCorrection with replaces := some 1, signedAt := 86500 }, true, 86500⟩] 172900 = (.void, none) := by decide
/-- The publisher's key signs a second final report of the number. It neither brings back a number that was corrected nor
keeps the real one, or its correction, out. -/
theorem another_final_report_revives_no_corrected_number :
    settle aboveFour [⟨aFinal, false, 86500⟩, ⟨{ aCorrection with signedAt := 87000 }, false, 87000⟩, ⟨{ aFinal with hash := 6, signedAt := 87100 }, false, 87100⟩, ⟨aFinal, true, 88000⟩] 175000 = (.void, none) := by decide
theorem another_final_report_first_keeps_no_correction_out :
    settle aboveFour [⟨{ aFinal with hash := 6 }, false, 86500⟩, itsRecount, ⟨aCorrection, false, 90100⟩] 172900 = (.void, none) := by decide
theorem another_number_or_period_is_void :
    settle aboveFour [⟨{ aFinal with number := 2 }, true, 86500⟩, ⟨{ aFinal with period := 9 }, true, 86500⟩] 172900 = (.void, none) := by decide

end Cases

end Settle
