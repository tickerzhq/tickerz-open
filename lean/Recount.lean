/-
The Solana day count behind $MINTS, and the rule that co-signs it, stated and proved in Lean 4 (core only, no Mathlib).

The code this models:
  oracle/src/lib/oracle/recount.ts      countSolanaDay: pages newest first, a page of `k` signatures at a time
  oracle/src/lib/indices/fetchers.ts    tallySigs: counts err == null signatures, stops at the first one older than the day
  oracle/src/lib/oracle/cosign.ts       recountAndCosign: co-signs only when the recount equals the signed value

lean/Differential.ts runs the TypeScript and this model on the same generated chains and checks they agree.
-/

namespace Recount

/-- One signature as getSignaturesForAddress returns it: its block time in seconds, if any, and whether err is null. -/
structure Sig where
  time : Option Int
  ok : Bool
  deriving Repr, DecidableEq

/-- The rule: a signature counts for the day [lo, hi) when err is null and its block time falls in the day. -/
def inDay (lo hi : Int) (s : Sig) : Bool :=
  s.ok && match s.time with
    | some t => decide (lo ≤ t) && decide (t < hi)
    | none => false

/-- What the day's number should be: how many signatures on the whole chain count. -/
def spec (lo hi : Int) (sigs : List Sig) : Nat := (sigs.filter (inDay lo hi)).length

/-- The page filter in countSolanaDay: signatures newer than the day are passed over. -/
def notAfter (hi : Int) (s : Sig) : Bool :=
  match s.time with
    | some t => decide (t < hi)
    | none => true

/-- tallySigs on one page: the count it adds, and whether it reached a signature older than the day. -/
def tally (lo : Int) : List Sig → Nat × Bool
  | [] => (0, false)
  | s :: rest =>
    match s.time with
    | some t => if t < lo then (0, true) else
        let r := tally lo rest
        (if s.ok then r.1 + 1 else r.1, r.2)
    | none => tally lo rest

/-- countSolanaDay: `fuel` pages at most (maxPages), `k` signatures a page (SIGS_PAGE). `none` is the page_cap error. -/
def countPaged (k : Nat) (lo hi : Int) : Nat → List Sig → Option Nat
  | 0, _ => none
  | fuel + 1, sigs =>
    let pg := sigs.take k
    let r := tally lo (pg.filter (notAfter hi))
    if r.2 || decide (pg.length < k) then some r.1
    else (countPaged k lo hi fuel (sigs.drop k)).map (· + r.1)

/-- The chain answers newest first: a timed signature is never older than a timed one after it. -/
def NewestFirst (sigs : List Sig) : Prop :=
  sigs.Pairwise (fun a b => ∀ x y, a.time = some x → b.time = some y → y ≤ x)

/-! ### Lemmas -/

theorem spec_append (lo hi : Int) (a b : List Sig) : spec lo hi (a ++ b) = spec lo hi a + spec lo hi b := by
  simp [spec, List.filter_append]

theorem spec_nil (lo hi : Int) : spec lo hi [] = 0 := rfl

theorem spec_cons (lo hi : Int) (s : Sig) (l : List Sig) :
    spec lo hi (s :: l) = (if inDay lo hi s then 1 else 0) + spec lo hi l := by
  unfold spec
  cases h : inDay lo hi s <;> simp [h] <;> omega

/-- A list whose timed signatures are all older than lo counts nothing. -/
theorem spec_zero_of_old (lo hi : Int) (l : List Sig) (h : ∀ s ∈ l, ∀ y, s.time = some y → y < lo) :
    spec lo hi l = 0 := by
  induction l with
  | nil => rfl
  | cons s rest ih =>
    rw [spec_cons, ih (fun x hx => h x (List.mem_cons_of_mem _ hx))]
    have : inDay lo hi s = false := by
      unfold inDay
      cases ht : s.time with
      | none => simp
      | some t =>
        have := h s List.mem_cons_self t ht
        simp; omega
    simp [this]

/-- Passing over the signatures newer than the day changes no count. -/
theorem spec_filter_notAfter (lo hi : Int) (l : List Sig) : spec lo hi (l.filter (notAfter hi)) = spec lo hi l := by
  induction l with
  | nil => rfl
  | cons s rest ih =>
    rw [spec_cons, ← ih]
    cases hn : notAfter hi s
    · have : inDay lo hi s = false := by
        unfold notAfter at hn; unfold inDay
        cases ht : s.time with
        | none => simp
        | some t => simp [ht] at hn; simp; omega
      simp [hn, this]
    · simp [hn, spec_cons]

/-- On one page with nothing newer than the day, tallySigs counts exactly what the rule counts, if the page is newest first. -/
theorem tally_count (lo hi : Int) (l : List Sig) (hs : NewestFirst l) (hb : ∀ s ∈ l, notAfter hi s = true) :
    (tally lo l).1 = spec lo hi l := by
  induction l with
  | nil => rfl
  | cons s rest ih =>
    unfold NewestFirst at hs
    rw [List.pairwise_cons] at hs
    have ihr := ih hs.2 (fun x hx => hb x (List.mem_cons_of_mem _ hx))
    have hbs := hb s List.mem_cons_self
    unfold tally
    rw [spec_cons]
    cases ht : s.time with
    | none =>
      have : inDay lo hi s = false := by unfold inDay; simp [ht]
      simp [this, ihr]
    | some t =>
      by_cases hlt : t < lo
      · simp only [hlt, ite_true]
        have hold : ∀ x ∈ rest, ∀ y, x.time = some y → y < lo := fun x hx y hy => by
          have := hs.1 x hx t y ht hy; omega
        rw [spec_zero_of_old lo hi rest hold]
        have : inDay lo hi s = false := by unfold inDay; simp [ht]; omega
        simp [this]
      · simp only [hlt, ite_false]
        have hthi : t < hi := by unfold notAfter at hbs; simp [ht] at hbs; exact hbs
        cases hok : s.ok
        · have : inDay lo hi s = false := by unfold inDay; simp [hok]
          simp [this, ihr]
        · have : inDay lo hi s = true := by unfold inDay; simp [hok, ht]; omega
          simp [this, ihr]; omega

/-- When tallySigs reaches a signature older than the day, that signature is on the page. -/
theorem tally_reached (lo : Int) (l : List Sig) (h : (tally lo l).2 = true) :
    ∃ s ∈ l, ∃ t, s.time = some t ∧ t < lo := by
  induction l with
  | nil => simp [tally] at h
  | cons s rest ih =>
    unfold tally at h
    cases ht : s.time with
    | none =>
      simp [ht] at h
      obtain ⟨x, hx, t, h1, h2⟩ := ih h
      exact ⟨x, List.mem_cons_of_mem _ hx, t, h1, h2⟩
    | some t =>
      by_cases hlt : t < lo
      · exact ⟨s, List.mem_cons_self, t, ht, hlt⟩
      · simp [ht, hlt] at h
        obtain ⟨x, hx, t', h1, h2⟩ := ih h
        exact ⟨x, List.mem_cons_of_mem _ hx, t', h1, h2⟩

theorem newestFirst_take (k : Nat) (l : List Sig) (h : NewestFirst l) : NewestFirst (l.take k) :=
  List.Pairwise.sublist (List.take_sublist k l) h

theorem newestFirst_drop (k : Nat) (l : List Sig) (h : NewestFirst l) : NewestFirst (l.drop k) :=
  List.Pairwise.sublist (List.drop_sublist k l) h

theorem newestFirst_filter (p : Sig → Bool) (l : List Sig) (h : NewestFirst l) : NewestFirst (l.filter p) :=
  List.Pairwise.sublist (List.filter_sublist) h

/-- The page's count is the rule's count over the page. -/
theorem page_count (k : Nat) (lo hi : Int) (sigs : List Sig) (hs : NewestFirst sigs) :
    (tally lo ((sigs.take k).filter (notAfter hi))).1 = spec lo hi (sigs.take k) := by
  rw [tally_count lo hi _ (newestFirst_filter _ _ (newestFirst_take k sigs hs))
      (fun x hx => (List.mem_filter.mp hx).2), spec_filter_notAfter]

/-- Once a page reaches a signature older than the day, the rest of the chain counts nothing. -/
theorem rest_zero (k : Nat) (lo hi : Int) (sigs : List Sig) (hs : NewestFirst sigs)
    (hr : (tally lo ((sigs.take k).filter (notAfter hi))).2 = true) : spec lo hi (sigs.drop k) = 0 := by
  obtain ⟨s, hsm, t, ht, hlt⟩ := tally_reached lo _ hr
  have hsTake : s ∈ sigs.take k := (List.mem_filter.mp hsm).1
  have hp : NewestFirst (sigs.take k ++ sigs.drop k) := by rw [List.take_append_drop]; exact hs
  unfold NewestFirst at hp
  rw [List.pairwise_append] at hp
  apply spec_zero_of_old
  intro x hx y hy
  have := hp.2.2 s hsTake x hx t y ht hy
  omega

/-! ### The theorems -/

/-- Soundness: whatever page size and page cap, the count either fails (page_cap) or equals the rule's count of the
whole chain. The recount never returns a wrong number for a chain that answers newest first. -/
theorem countPaged_sound (k : Nat) (lo hi : Int) (fuel : Nat) (sigs : List Sig) (hs : NewestFirst sigs) (n : Nat)
    (h : countPaged k lo hi fuel sigs = some n) : n = spec lo hi sigs := by
  induction fuel generalizing sigs n with
  | zero => simp [countPaged] at h
  | succ fuel ih =>
    unfold countPaged at h
    have hsplit : spec lo hi sigs = spec lo hi (sigs.take k) + spec lo hi (sigs.drop k) := by
      rw [← spec_append, List.take_append_drop]
    have hpage := page_count k lo hi sigs hs
    by_cases hstop : ((tally lo ((sigs.take k).filter (notAfter hi))).2 || decide ((sigs.take k).length < k)) = true
    · simp only [hstop, ite_true, Option.some.injEq] at h
      rw [hsplit, ← h, hpage]
      simp only [Bool.or_eq_true, decide_eq_true_eq] at hstop
      cases hstop with
      | inl hr => rw [rest_zero k lo hi sigs hs hr]; rfl
      | inr hl =>
        have : sigs.drop k = [] := by
          apply List.drop_eq_nil_of_le
          rw [List.length_take] at hl
          omega
        rw [this]; rfl
    · simp only [hstop, Bool.false_eq_true, ite_false] at h
      cases hrec : countPaged k lo hi fuel (sigs.drop k) with
      | none => simp [hrec] at h
      | some m =>
        simp [hrec] at h
        have := ih (sigs.drop k) (newestFirst_drop k sigs hs) m hrec
        rw [hsplit, ← h, this, hpage]; omega

/-- Completeness: with a page size of at least one and more pages allowed than there are signatures, the count does not
fail. -/
theorem countPaged_complete (k : Nat) (hk : 0 < k) (lo hi : Int) (fuel : Nat) (sigs : List Sig)
    (hf : sigs.length < fuel) : (countPaged k lo hi fuel sigs).isSome := by
  induction fuel generalizing sigs with
  | zero => omega
  | succ fuel ih =>
    unfold countPaged
    by_cases hstop : ((tally lo ((sigs.take k).filter (notAfter hi))).2 || decide ((sigs.take k).length < k)) = true
    · simp only [hstop, ite_true, Option.isSome_some]
    · simp only [hstop, Bool.false_eq_true, ite_false]
      simp only [Bool.or_eq_true, decide_eq_true_eq, not_or] at hstop
      have hlen : k ≤ sigs.length := by rw [List.length_take] at hstop; omega
      have := ih (sigs.drop k) (by rw [List.length_drop]; omega)
      cases hrec : countPaged k lo hi fuel (sigs.drop k) with
      | none => simp [hrec] at this
      | some m => simp

/-- So: the recount of a day is the rule's count of the chain, given a page cap large enough. -/
theorem countPaged_correct (k : Nat) (hk : 0 < k) (lo hi : Int) (fuel : Nat) (sigs : List Sig)
    (hs : NewestFirst sigs) (hf : sigs.length < fuel) : countPaged k lo hi fuel sigs = some (spec lo hi sigs) := by
  have hsome := countPaged_complete k hk lo hi fuel sigs hf
  cases h : countPaged k lo hi fuel sigs with
  | none => simp [h] at hsome
  | some n => rw [countPaged_sound k lo hi fuel sigs hs n h]

/-! ### The co-sign rule (recountAndCosign) -/

inductive Outcome where
  | cosigned
  | dispute
  deriving Repr, DecidableEq

/-- After the envelope verifies: co-sign when the recount is a value equal to the signed one, else a dispute. -/
def decideCosign (recounted : Option String) (signed : String) : Outcome :=
  match recounted with
  | some v => if v = signed then .cosigned else .dispute
  | none => .dispute

/-- The recount co-signs a report if and only if it counted exactly the signed value. -/
theorem cosign_iff (recounted : Option String) (signed : String) :
    decideCosign recounted signed = .cosigned ↔ recounted = some signed := by
  cases recounted with
  | none => simp [decideCosign]
  | some v => by_cases h : v = signed <;> simp [decideCosign, h]

/-- End to end for $MINTS: on a newest-first chain, a co-signed day's signed value is the rule's count of the chain. -/
theorem cosigned_value_is_count (k : Nat) (lo hi : Int) (fuel : Nat) (sigs : List Sig) (hs : NewestFirst sigs)
    (signed : String)
    (h : decideCosign ((countPaged k lo hi fuel sigs).map toString) signed = .cosigned) :
    signed = toString (spec lo hi sigs) := by
  rw [cosign_iff] at h
  cases hc : countPaged k lo hi fuel sigs with
  | none => simp [hc] at h
  | some n =>
    simp [hc] at h
    rw [← h, countPaged_sound k lo hi fuel sigs hs n hc]; rfl

end Recount
