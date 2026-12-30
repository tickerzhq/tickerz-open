/-
The Solana day count behind $MINTS, and the rule that co-signs it, stated and proved in Lean 4 (core only, no Mathlib).

The code this models:
  oracle/src/lib/oracle/recount.ts      countSolanaDay: pages newest first, a page of `k` signatures at a time;
                                        with `whole`, the public recount's read, which refuses part of a day
  oracle/src/lib/indices/fetchers.ts    tallySigs: counts err == null signatures, stops at the first one older than the day
  oracle/src/lib/oracle/cosign.ts       recountAndCosign: co-signs only when the recount equals the signed value; another count is a dispute in time and a late recount past the limit (late.ts)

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

/-! ### The whole-day read (countSolanaDay with `whole`, the public recount)

The public recount takes a count only from rows that show the entire day was read: the first page opens at or after
the day's end, and the read passes a signature older than the day's start. A read that begins inside the day
(a node that is behind) or whose history ends inside it is no count. -/

/-- What the whole-day read answers: a count, or one of the three ways it gives none. -/
inductive Whole where
  | count (n : Nat)
  | cap
  | startNotAfterDayEnd
  | historyEndsInsideDay
  deriving Repr, DecidableEq

/-- The block time of the first timed signature. -/
def firstTime : List Sig → Option Int
  | [] => none
  | s :: rest => match s.time with
    | some t => some t
    | none => firstTime rest

/-- The first page opens at or after the day's end. A page with no timed signature does not. -/
def startsAfter (hi : Int) (pg : List Sig) : Bool :=
  match firstTime pg with
  | some t => decide (hi ≤ t)
  | none => false

/-- The pages of a whole-day read: a short page that has not passed the day's start is no count. -/
def wholePages (k : Nat) (lo hi : Int) : Nat → List Sig → Whole
  | 0, _ => .cap
  | fuel + 1, sigs =>
    let pg := sigs.take k
    let r := tally lo (pg.filter (notAfter hi))
    if r.2 then .count r.1
    else if pg.length < k then .historyEndsInsideDay
    else match wholePages k lo hi fuel (sigs.drop k) with
      | .count m => .count (m + r.1)
      | e => e

/-- countSolanaDay with `whole`: the check of the first page, then the pages. -/
def countWhole (k : Nat) (lo hi : Int) (fuel : Nat) (sigs : List Sig) : Whole :=
  match fuel with
  | 0 => .cap
  | _ + 1 => if startsAfter hi (sigs.take k) then wholePages k lo hi fuel sigs else .startNotAfterDayEnd

/-- A count from the whole-day pages is the count the plain reader gives. -/
theorem wholePages_refines (k : Nat) (lo hi : Int) (fuel : Nat) (sigs : List Sig) (n : Nat)
    (h : wholePages k lo hi fuel sigs = .count n) : countPaged k lo hi fuel sigs = some n := by
  induction fuel generalizing sigs n with
  | zero => simp [wholePages] at h
  | succ fuel ih =>
    unfold wholePages at h
    unfold countPaged
    dsimp only at h ⊢
    by_cases hr : (tally lo ((sigs.take k).filter (notAfter hi))).2 = true
    · simp only [hr, ↓reduceIte] at h
      cases h
      rw [hr]
      simp only [Bool.true_or, ite_true]
    · simp only [hr] at h
      have hr' : (tally lo ((sigs.take k).filter (notAfter hi))).2 = false := by
        cases hx : (tally lo ((sigs.take k).filter (notAfter hi))).2
        · rfl
        · exact absurd hx hr
      by_cases hl : (sigs.take k).length < k
      · simp only [hl, ↓reduceIte] at h; cases h
      · simp only [hl, ↓reduceIte] at h
        cases hw : wholePages k lo hi fuel (sigs.drop k) with
        | count m =>
          rw [hw] at h
          cases h
          rw [hr', ih (sigs.drop k) m hw]
          simp only [Bool.false_or, decide_eq_true_eq, hl, ↓reduceIte, Option.map_some]
        | cap => rw [hw] at h; cases h
        | startNotAfterDayEnd => rw [hw] at h; cases h
        | historyEndsInsideDay => rw [hw] at h; cases h

/-- A count from the whole-day pages passed a signature older than the day's start: the history did not end inside it. -/
theorem wholePages_passed_start (k : Nat) (lo hi : Int) (fuel : Nat) (sigs : List Sig) (n : Nat)
    (h : wholePages k lo hi fuel sigs = .count n) : ∃ s ∈ sigs, ∃ t, s.time = some t ∧ t < lo := by
  induction fuel generalizing sigs n with
  | zero => simp [wholePages] at h
  | succ fuel ih =>
    unfold wholePages at h
    dsimp only at h
    by_cases hr : (tally lo ((sigs.take k).filter (notAfter hi))).2 = true
    · obtain ⟨s, hsm, t, ht, hlt⟩ := tally_reached lo _ hr
      exact ⟨s, List.mem_of_mem_take (List.mem_filter.mp hsm).1, t, ht, hlt⟩
    · simp only [hr] at h
      by_cases hl : (sigs.take k).length < k
      · simp only [hl, ↓reduceIte] at h; cases h
      · simp only [hl, ↓reduceIte] at h
        cases hw : wholePages k lo hi fuel (sigs.drop k) with
        | count m =>
          obtain ⟨s, hsm, t, ht, hlt⟩ := ih (sigs.drop k) m hw
          exact ⟨s, List.mem_of_mem_drop hsm, t, ht, hlt⟩
        | cap => rw [hw] at h; cases h
        | startNotAfterDayEnd => rw [hw] at h; cases h
        | historyEndsInsideDay => rw [hw] at h; cases h

/-- The first timed signature of a list is in it. -/
theorem firstTime_mem (l : List Sig) (t : Int) (h : firstTime l = some t) : ∃ s ∈ l, s.time = some t := by
  induction l with
  | nil => simp [firstTime] at h
  | cons s rest ih =>
    unfold firstTime at h
    cases hs : s.time with
    | some x =>
      simp [hs] at h
      exact ⟨s, List.mem_cons_self, by rw [hs, h]⟩
    | none =>
      simp [hs] at h
      obtain ⟨x, hx, hxt⟩ := ih h
      exact ⟨x, List.mem_cons_of_mem _ hx, hxt⟩

/-- Soundness of the whole-day read: a count is the rule's count of the whole chain, the read began at a signature at
or after the day's end, and it passed one older than the day's start. So a read that holds only part of the day is
never a count. -/
theorem countWhole_sound (k : Nat) (lo hi : Int) (fuel : Nat) (sigs : List Sig) (hs : NewestFirst sigs) (n : Nat)
    (h : countWhole k lo hi fuel sigs = .count n) :
    n = spec lo hi sigs ∧ (∃ s ∈ sigs, ∃ t, s.time = some t ∧ hi ≤ t) ∧ (∃ s ∈ sigs, ∃ t, s.time = some t ∧ t < lo) := by
  cases fuel with
  | zero => simp [countWhole] at h
  | succ fuel =>
    unfold countWhole at h
    by_cases hst : startsAfter hi (sigs.take k) = true
    · simp only [hst, ite_true] at h
      refine ⟨countPaged_sound k lo hi (fuel + 1) sigs hs n (wholePages_refines k lo hi (fuel + 1) sigs n h), ?_,
        wholePages_passed_start k lo hi (fuel + 1) sigs n h⟩
      unfold startsAfter at hst
      cases hf : firstTime (sigs.take k) with
      | none => simp [hf] at hst
      | some t =>
        simp [hf] at hst
        obtain ⟨s, hsm, hts⟩ := firstTime_mem _ t hf
        exact ⟨s, List.mem_of_mem_take hsm, t, hts, hst⟩
    · simp [hst] at h

/-- tallySigs reaches a signature older than the day whenever the page holds one. -/
theorem tally_reaches (lo : Int) (l : List Sig) (s : Sig) (hs : s ∈ l) (t : Int) (ht : s.time = some t) (hlt : t < lo) :
    (tally lo l).2 = true := by
  induction l with
  | nil => simp at hs
  | cons x rest ih =>
    unfold tally
    rcases List.mem_cons.mp hs with rfl | hr
    · simp [ht, hlt]
    · have := ih hr
      cases x.time with
      | none => exact this
      | some y => by_cases hy : y < lo <;> simp [hy, this]

/-- The whole-day pages give a count when the chain holds a signature older than the day and the cap allows it. -/
theorem wholePages_complete (k : Nat) (hk : 0 < k) (lo hi : Int) (hd : lo ≤ hi) (fuel : Nat) (sigs : List Sig)
    (hf : sigs.length < fuel) (ho : ∃ s ∈ sigs, ∃ t, s.time = some t ∧ t < lo) :
    ∃ n, wholePages k lo hi fuel sigs = .count n := by
  induction fuel generalizing sigs with
  | zero => omega
  | succ fuel ih =>
    unfold wholePages
    dsimp only
    by_cases hr : (tally lo ((sigs.take k).filter (notAfter hi))).2 = true
    · exact ⟨_, by simp only [hr, ite_true]; rfl⟩
    · obtain ⟨s, hs, t, ht, hlt⟩ := ho
      have hnot : s ∉ sigs.take k := fun hm => hr (tally_reaches lo _ s
        (List.mem_filter.mpr ⟨hm, by simp [notAfter, ht]; omega⟩) t ht hlt)
      have hdrop : s ∈ sigs.drop k := by
        have : s ∈ sigs.take k ++ sigs.drop k := by rw [List.take_append_drop]; exact hs
        exact (List.mem_append.mp this).resolve_left hnot
      have hlen : k < sigs.length := by
        have := List.length_pos_of_mem hdrop
        rw [List.length_drop] at this; omega
      have hshort : ¬ (sigs.take k).length < k := by rw [List.length_take]; omega
      obtain ⟨m, hm⟩ := ih (sigs.drop k) (by rw [List.length_drop]; omega) ⟨s, hdrop, t, ht, hlt⟩
      exact ⟨_, by simp only [hr, hshort, hm, ite_false, Bool.false_eq_true]; rfl⟩

/-- The whole-day read does answer: when it begins at or after the day's end and the chain goes back past the day's
start, it gives the rule's count. A counter that always refuses passes `countWhole_sound` and fails this. -/
theorem countWhole_complete (k : Nat) (hk : 0 < k) (lo hi : Int) (hd : lo ≤ hi) (fuel : Nat) (sigs : List Sig)
    (hs : NewestFirst sigs) (hf : sigs.length < fuel) (hst : startsAfter hi (sigs.take k) = true)
    (ho : ∃ s ∈ sigs, ∃ t, s.time = some t ∧ t < lo) : countWhole k lo hi fuel sigs = .count (spec lo hi sigs) := by
  obtain ⟨n, hn⟩ := wholePages_complete k hk lo hi hd fuel sigs hf ho
  have hc : countWhole k lo hi fuel sigs = .count n := by
    cases fuel with
    | zero => omega
    | succ fuel => simp only [countWhole, hst, ite_true, hn]
  rw [hc, (countWhole_sound k lo hi fuel sigs hs n hc).1]

/-! ### The co-sign rule (recountAndCosign) -/

inductive Outcome where
  | cosigned
  | dispute
  | late
  deriving Repr, DecidableEq

/-- After the envelope verifies (late.ts `decideRecount`): co-sign when the recount is a value equal to the signed
one. Another value is a dispute when the recount ran in time, and a late recount when it ran past its limit on a
source that moves (`late`). No count at all is a dispute here, and the job writes nothing for it. -/
def decideCosign (recounted : Option String) (signed : String) (late : Bool) : Outcome :=
  match recounted with
  | some v => if v = signed then .cosigned else if late then .late else .dispute
  | none => .dispute

/-- The recount co-signs a report if and only if it counted exactly the signed value, in time or late. -/
theorem cosign_iff (recounted : Option String) (signed : String) (late : Bool) :
    decideCosign recounted signed late = .cosigned ↔ recounted = some signed := by
  cases recounted with
  | none => simp [decideCosign]
  | some v => by_cases h : v = signed <;> cases late <;> simp [decideCosign, h]

/-- A recount past its limit never files a dispute about a number it counted. -/
theorem late_never_disputes (v signed : String) : decideCosign (some v) signed true ≠ .dispute := by
  by_cases h : v = signed <;> simp [decideCosign, h]

/-- In time, the rule is the one it always was: any other count is a dispute. -/
theorem in_time_other_count_disputes (v signed : String) (h : v ≠ signed) :
    decideCosign (some v) signed false = .dispute := by
  simp [decideCosign, h]

/-- A late recount is written only past the limit, and only for a count that differs from the signed value. -/
theorem late_iff (recounted : Option String) (signed : String) (late : Bool) :
    decideCosign recounted signed late = .late ↔ late = true ∧ ∃ v, recounted = some v ∧ v ≠ signed := by
  cases recounted with
  | none => simp [decideCosign]
  | some v => by_cases h : v = signed <;> cases late <;> simp [decideCosign, h]

/-! ### A number signed again under a new publisher's key (renew.ts, recountAndCosign) -/

/-- What `recountAndCosign` finds out before it counts. The hashes and signatures behind each are tested in oracle/. -/
structure Earlier where
  /-- The report is one on the reviewed list with only its key and its time changed (`renewalOf`). -/
  listed : Bool
  /-- This recount has a file for the listed report. -/
  ofIt : Bool
  /-- That file is signed by this recount's own key. -/
  mine : Bool
  /-- The signature in it checks out. -/
  good : Bool

/-- `recountAndCosign` after the envelope verifies. Times are UTC milliseconds. `limit` is how long a recount is in time,
none for a source that does not change. -/
def judgeAgain (e : Earlier) (recounted : Option String) (signed : String) (now signedAt firstAt : Int)
    (limit : Option Int) : Outcome :=
  if e.listed && e.ofIt && e.mine && e.good then .cosigned
  else decideCosign recounted signed
    (match limit with | some l => decide (l < now - (if e.listed then firstAt else signedAt)) | none => false)

/-- The recount signs if and only if it counted exactly the signed value, or the report is a listed one signed again and
the recount's own good signature on the old one is on file. -/
theorem judgeAgain_iff (e : Earlier) (recounted : Option String) (signed : String) (now signedAt firstAt : Int)
    (limit : Option Int) : judgeAgain e recounted signed now signedAt firstAt limit = .cosigned ↔
      (e.listed = true ∧ e.ofIt = true ∧ e.mine = true ∧ e.good = true) ∨ recounted = some signed := by
  unfold judgeAgain
  split
  · next h => simp only [Bool.and_eq_true] at h; simp [h]
  · next h =>
    rw [cosign_iff]
    simp only [Bool.and_eq_true, and_assoc] at h
    simp [h]

/-- Off the list, the rule is the one above, from the time the report gives. -/
theorem judgeAgain_unlisted (e : Earlier) (h : e.listed = false) (recounted : Option String) (signed : String)
    (now signedAt firstAt l : Int) : judgeAgain e recounted signed now signedAt firstAt (some l) =
      decideCosign recounted signed (decide (l < now - signedAt)) := by
  simp [judgeAgain, h]

/-- A listed number that is counted after all is judged from the time it was first signed. A new date never makes an old
number look freshly read, so a source that has moved on since is no dispute. -/
theorem listed_keeps_its_age (e : Earlier) (h : e.listed = true) (v signed : String) (now signedAt firstAt l : Int)
    (hl : l < now - firstAt) : judgeAgain e (some v) signed now signedAt firstAt (some l) ≠ .dispute := by
  unfold judgeAgain
  split
  · simp
  · simp only [hl, decide_true]; exact late_never_disputes v signed

/-- A source that does not change, a finished day on a chain, is never read late. -/
theorem no_limit_is_never_late (e : Earlier) (recounted : Option String) (signed : String) (now signedAt firstAt : Int) :
    judgeAgain e recounted signed now signedAt firstAt none ≠ .late := by
  unfold judgeAgain
  split
  · simp
  · intro h; exact absurd ((late_iff _ _ _).mp h).1 (by simp)

/-! ### The report has to be the published rule's before it is counted (offRule, recountAndCosign) -/

/-- What `recountAndCosign` finds out about a report whose envelope verifies. What the published rule says is a lookup, tested in oracle/. -/
structure OnRule where
  provisional : Bool
  startsRight : Bool
  ruleIsOurs : Bool
  saysWhatTheRuleSays : Bool

inductive Answer where
  | refused (reason : String)
  | judged (outcome : Outcome)
  deriving Repr, DecidableEq

/-- `recountAndCosign` after the envelope verifies, with its reasons in its order. -/
def judgeReport (r : OnRule) (e : Earlier) (recounted : Option String) (signed : String) (now signedAt firstAt : Int)
    (limit : Option Int) : Answer :=
  if !r.provisional then .refused "not_provisional"
  else if !r.startsRight then .refused "not_the_start_of_the_period"
  else if !r.ruleIsOurs then .refused "not_the_rule_published_here"
  else if !r.saysWhatTheRuleSays then .refused "not_what_the_rule_says"
  else .judged (judgeAgain e recounted signed now signedAt firstAt limit)

/-- An equal count is not enough: the recount signs if and only if the report is provisional and the published rule's,
and it counted exactly the signed value or already had for the report this one signs again. -/
theorem report_signed_iff (r : OnRule) (e : Earlier) (recounted : Option String) (signed : String)
    (now signedAt firstAt : Int) (limit : Option Int) :
    judgeReport r e recounted signed now signedAt firstAt limit = .judged .cosigned ↔
      r.provisional = true ∧ r.startsRight = true ∧ r.ruleIsOurs = true ∧ r.saysWhatTheRuleSays = true ∧
      ((e.listed = true ∧ e.ofIt = true ∧ e.mine = true ∧ e.good = true) ∨ recounted = some signed) := by
  unfold judgeReport
  repeat' split
  all_goals simp_all [judgeAgain_iff]

/-- A refusal is about the report alone. No count, no earlier file and no waiting changes it, so the source need not be read. -/
theorem refused_whatever_the_count (r : OnRule) (e e' : Earlier) (c c' : Option String) (signed : String)
    (now now' signedAt firstAt : Int) (limit : Option Int) (reason : String)
    (h : judgeReport r e c signed now signedAt firstAt limit = .refused reason) :
    judgeReport r e' c' signed now' signedAt firstAt limit = .refused reason := by
  unfold judgeReport at *
  repeat' split at h
  all_goals simp_all

/-- A report, as far as signing it again goes: which number it is of, and what may change. -/
structure Signable where
  number : String
  value : String
  publisher : String
  signedAt : Int

/-- `new` is `old` with only the key and the time changed. The code compares hashes, so this takes SHA-256 to have no
two reports with one hash. -/
def Renews (new old : Signable) : Prop := new.number = old.number ∧ new.value = old.value ∧ new.publisher ≠ old.publisher

/-- The reports this recount has signed. `read t n` is what its source gives for the number `n` at time `t`. -/
inductive SignedHere (read : Int → String → Option String) : Signable → Prop where
  | counted (r : Signable) (t : Int) (late : Bool) (h : decideCosign (read t r.number) r.value late = .cosigned) :
      SignedHere read r
  | again (new old : Signable) (h : SignedHere read old) (hr : Renews new old) : SignedHere read new

/-- However many times the publisher's key is replaced, a number this recount has signed is one it once counted, and got
exactly the signed value. -/
theorem signed_was_counted (read : Int → String → Option String) (r : Signable) (h : SignedHere read r) :
    ∃ t, read t r.number = some r.value := by
  induction h with
  | counted r t late h => exact ⟨t, (cosign_iff _ _ _).mp h⟩
  | again new old _ hr ih => obtain ⟨t, ht⟩ := ih; exact ⟨t, by rw [hr.1, hr.2.1]; exact ht⟩

/-- End to end for $MINTS: on a newest-first chain, a co-signed day's signed value is the rule's count of the chain. -/
theorem cosigned_value_is_count (k : Nat) (lo hi : Int) (fuel : Nat) (sigs : List Sig) (hs : NewestFirst sigs)
    (signed : String) (late : Bool)
    (h : decideCosign ((countPaged k lo hi fuel sigs).map toString) signed late = .cosigned) :
    signed = toString (spec lo hi sigs) := by
  rw [cosign_iff] at h
  cases hc : countPaged k lo hi fuel sigs with
  | none => simp [hc] at h
  | some n =>
    simp [hc] at h
    rw [← h, countPaged_sound k lo hi fuel sigs hs n hc]; rfl

/-- End to end for the public recount: a co-signed day's signed value is the rule's count of the chain. -/
theorem cosigned_whole_value_is_count (k : Nat) (lo hi : Int) (fuel : Nat) (sigs : List Sig) (hs : NewestFirst sigs)
    (signed : String) (n : Nat) (hc : countWhole k lo hi fuel sigs = .count n)
    (late : Bool) (h : decideCosign (some (toString n)) signed late = .cosigned) : signed = toString (spec lo hi sigs) := by
  rw [cosign_iff] at h
  simp at h
  rw [← h, (countWhole_sound k lo hi fuel sigs hs n hc).1]
  rfl

end Recount
