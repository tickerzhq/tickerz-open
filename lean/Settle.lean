/-
What a yes or no question on a signed number pays, stated and proved in Lean 4 (core only, no Mathlib).

The code this models:
  evm/settle.ts                  file (which reports are kept, and under which number) and settle (the answer)
  evm/src/TickerzNumbers.sol     carry, the same rule on a chain
  evm/src/TickerzResolver.sol    answer, the same rule on a chain

The model starts after `check`: each report has the shape of a report and good signatures, and `recounted` says it came
with a good signature of the public recount. Ed25519 and SHA-256 are not modelled. Where the code compares two hashes to
see that a report is already here, the model compares the reports. Times are UTC seconds.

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

/-- A report coming out, with the recount's signature or without it. -/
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

/-- What the question pays at `now`, from the reports that came out by then, in the order they came. -/
def settle (q : Question) (events : List Event) (now : Nat) : Answer × Option Report :=
  decide' q (held (events.foldl step []) q.place) now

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

/-- A place holds one final report at most: with a recounted one here, no other final report waits for its recount. -/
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

/-! ### The theorems -/

/-- Once a question pays, it pays the same at every later moment, from the same report, whatever reports come later:
no correction, no late recount and no new number changes a paid yes, no or void. -/
theorem paid_never_changes (q : Question) (seen more : List Event) (now later : Nat) (hl : now ≤ later)
    (hm : ∀ e ∈ more, now ≤ e.time) (hp : (settle q seen now).1 ≠ .open) :
    settle q (seen ++ more) later = settle q seen now := by
  unfold settle at *
  rw [List.foldl_append]
  have hs : Shape (held (seen.foldl step []) q.place) := (fold_ok q.place 0 seen (by simp) [] trivial).1
  have hL := (fold_ok q.place now more hm _ hs).2
  generalize held (seen.foldl step []) q.place = a at *
  generalize held (more.foldl step (seen.foldl step [])) q.place = b at *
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
theorem always_answered (q : Question) (seen : List Event) (now : Nat) (h : q.deadline + wait ≤ now) :
    (settle q seen now).1 ≠ .open := by
  unfold settle decide'
  have hd : ¬ now < q.deadline := by omega
  cases hf : first (held (seen.foldl step []) q.place) with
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

/-- A yes or a no comes from one report that was seen with the public recount's signature before the deadline, is final,
may settle a market, was signed once the period was over and has stood for a day. Yes is above the line; no is not. -/
theorem paid_means (q : Question) (seen : List Event) (now : Nat) (a : Answer) (r : Report)
    (h : settle q seen now = (a, some r)) :
    ∃ e ∈ seen, e.report = r ∧ e.recounted = true ∧ e.time < q.deadline ∧ e.time + wait ≤ now ∧
      r.status = .final ∧ r.settleable = true ∧ r.decimals = q.decimals ∧ q.periodEnd ≤ r.signedAt ∧
      ((a = .yes ∧ q.above < r.value) ∨ (a = .no ∧ r.value ≤ q.above)) := by
  unfold settle decide' at h
  have hs : Shape (held (seen.foldl step []) q.place) := (fold_ok q.place 0 seen (by simp) [] trivial).1
  cases hf : first (held (seen.foldl step []) q.place) with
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
        obtain ⟨e, he, h1, h2, h3⟩ := kept_came seen [] [] (by simp) n (List.mem_filter.mp hmem).1 t hrec
        have hfin : n.report.status = .final := by
          have : ∀ l : List Kept, Shape l → ∀ k ∈ l, k.recountedAt.isSome → k.report.status = .final := by
            intro l
            induction l with
            | nil => simp
            | cons b bs ih =>
              intro hb k hk hks
              rcases List.mem_cons.mp hk with rfl | hk
              · exact hb.2.1 hks
              · exact ih hb.2.2 k hk hks
          exact this _ hs n hmem (by simp [hrec])
        simp only [good, Bool.and_eq_true, decide_eq_true_eq] at hg
        obtain ⟨⟨⟨⟨g1, _⟩, g3⟩, g4⟩, g5⟩ := hg
        have hr : n.report = r ∧ ((a = .yes ∧ q.above < n.report.value) ∨ (a = .no ∧ n.report.value ≤ q.above)) := by
          split at h
          · rename_i hv; simp at h; exact ⟨h.2, Or.inl ⟨h.1.symm, hv⟩⟩
          · rename_i hv; simp at h; exact ⟨h.2, Or.inr ⟨h.1.symm, by omega⟩⟩
        obtain ⟨rfl, hv⟩ := hr
        exact ⟨e, by simpa using he, h1, h2, by omega, by omega, hfin, g3, g4, g5, hv⟩
    · split at h <;> simp at h

/-! ### Worked cases

The theorems above also hold for a program that keeps no report at all. These say what ordinary questions pay. -/

namespace Cases

/-- Is the number above 4? The period ends at 50, and the deadline is a day after the first report. -/
local notation "aboveFour" => Question.mk (Place.mk 1 7 0) 50 4 0 86500
local notation "aProvisional" => Report.mk 1 1 7 0 5 0 100 Status.provisional true none
local notation "aFinal" => Report.mk 2 1 7 0 5 0 200 Status.final true (some 1)
/-- It corrects the final report, under a new rule. -/
local notation "aCorrection" => Report.mk 3 1 8 0 3 0 300 Status.corrected true (some 2)
/-- Another number's report, under another rule. -/
local notation "another" => Report.mk 4 2 9 0 5 0 250 Status.provisional true none

theorem yes_once_the_day_is_over : settle aboveFour [⟨aProvisional, false, 100⟩, ⟨aFinal, true, 200⟩] (200 + 86400) = (.yes, some aFinal) := by decide
theorem open_until_then : settle aboveFour [⟨aProvisional, false, 100⟩, ⟨aFinal, true, 200⟩] (200 + 86399) = (.open, none) := by decide
theorem a_final_report_can_come_first : settle aboveFour [⟨aFinal, true, 200⟩] 86600 = (.yes, some aFinal) := by decide
theorem its_recount_can_come_later : settle aboveFour [⟨aProvisional, false, 100⟩, ⟨aFinal, false, 200⟩, ⟨aFinal, true, 210⟩] 86610 = (.yes, some aFinal) := by decide
theorem no_recount_is_void : settle aboveFour [⟨aProvisional, false, 100⟩, ⟨aFinal, false, 200⟩] 86500 = (.void, none) := by decide
theorem a_correction_in_time_is_void :
    settle aboveFour [⟨aFinal, true, 200⟩, ⟨another, false, 250⟩, ⟨aCorrection, false, 300⟩] 86600 = (.void, none) := by decide
theorem a_correction_of_another_report_changes_nothing :
    settle aboveFour [⟨aFinal, true, 200⟩, ⟨{ aCorrection with replaces := some 1 }, false, 300⟩] 86600 = (.yes, some aFinal) := by decide
theorem a_correction_of_nothing_is_not_kept :
    settle aboveFour [⟨{ aCorrection with rule := 7 }, false, 90⟩, ⟨aFinal, true, 200⟩] 86600 = (.yes, some aFinal) := by decide
theorem a_corrected_provisional_number_is_void :
    settle aboveFour [⟨aProvisional, false, 100⟩, ⟨{ aCorrection with replaces := some 1 }, false, 150⟩, ⟨aFinal, true, 200⟩] 86600 = (.void, none) := by decide
theorem a_final_report_is_signed_after_the_provisional_one :
    settle aboveFour [⟨aProvisional, false, 100⟩, ⟨{ aFinal with signedAt := 100 }, true, 200⟩] 86600 = (.void, none) := by decide

end Cases

end Settle
