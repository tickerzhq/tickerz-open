/-
The recount's signature on a final report (`cosignFinal` in oracle/src/lib/oracle/cosign.ts), the run that gives them
(`signFinals` in oracle/scripts/cosign.ts) and which of the ones it owes a run asks for (`turn` in
oracle/src/lib/oracle/turn.ts).

What the model is given and does not check itself: that the envelope verifies, that the co-signature on the provisional
report is this number's and this recount's own, that the number is misread or withdrawn, and what the published rule says. Those are
signatures, hashes and lookups, and oracle/ tests them.
-/
namespace Final

/-- What `cosignFinal` finds out about a report and the count behind it. Times are UTC milliseconds. -/
structure Facts where
  verified : Bool
  isFinal : Bool
  ofItsProvisional : Bool
  countedHere : Bool
  disputed : Bool
  misread : Bool
  withdrawn : Bool
  signedAt : Nat
  firstAt : Nat
  hourly : Bool
  startsRight : Bool
  ruleIsOurs : Bool
  saysWhatTheRuleSays : Bool

/-- How long a provisional number can be disputed. -/
def window (hourly : Bool) : Nat := if hourly then 7200000 else 86400000

/-- Two hours for an hourly number, a day for any other. -/
theorem window_is : window true = 2 * 60 * 60 * 1000 ∧ window false = 24 * 60 * 60 * 1000 := by decide

inductive Verdict where
  | signed
  | not (reason : String)
deriving DecidableEq, Repr

/-- `cosignFinal`, with its reasons in its order. -/
def judge (f : Facts) (now : Nat) : Verdict :=
  if !f.verified then .not "invalid"
  else if !f.isFinal then .not "not_final"
  else if !f.ofItsProvisional then .not "not_the_number_it_finalizes"
  else if !f.countedHere then .not "not_counted_here"
  else if f.disputed then .not "disputed"
  else if f.misread then .not "misread"
  else if f.withdrawn then .not "withdrawn"
  else if now < f.signedAt then .not "signed_later_than_now"
  else if f.signedAt < f.firstAt + window f.hourly then .not "dispute_time_not_over"
  else if !f.startsRight then .not "not_the_start_of_the_period"
  else if !f.ruleIsOurs then .not "not_the_rule_published_here"
  else if !f.saysWhatTheRuleSays then .not "not_what_the_rule_says"
  else .signed

/-- The recount signs a final report if and only if every one of these holds. -/
theorem signed_iff (f : Facts) (now : Nat) : judge f now = .signed ↔
    f.verified = true ∧ f.isFinal = true ∧ f.ofItsProvisional = true ∧ f.countedHere = true ∧ f.disputed = false ∧
    f.misread = false ∧ f.withdrawn = false ∧ f.signedAt ≤ now ∧ f.firstAt + window f.hourly ≤ f.signedAt ∧ f.startsRight = true ∧
    f.ruleIsOurs = true ∧ f.saysWhatTheRuleSays = true := by
  unfold judge
  repeat' split
  all_goals simp_all
  all_goals omega

/-- A report the recount would sign now, it would sign at any later moment: waiting for a run loses nothing. -/
theorem signed_later {f : Facts} {now later : Nat} (hl : now ≤ later) (h : judge f now = .signed) : judge f later = .signed := by
  rw [signed_iff] at *
  obtain ⟨a, b, c, d, e, g, w, i, j⟩ := h
  exact ⟨a, b, c, d, e, g, w, by omega, j⟩

/-! ### One a period

A period here is a period under one publisher key. A number signed again after a key change is another one. -/

/-- A final report the run read, and the period it is about. -/
structure Asked where
  period : Nat
  report : Nat
  facts : Facts

/-- A signature the recount gave: on which report, for which period. -/
structure Given where
  period : Nat
  report : Nat
deriving DecidableEq, Repr

/-- One report of a run. A period that has its signature gets no other. -/
def one (now : Nat) (kept : List Given) (a : Asked) : List Given :=
  if kept.any (·.period == a.period) then kept
  else if judge a.facts now = .signed then kept ++ [⟨a.period, a.report⟩]
  else kept

/-- Every run there ever was, in order: when it ran, and what it read. -/
def runs (all : List (Nat × List Asked)) (kept : List Given) : List Given :=
  all.foldl (fun g (now, asked) => asked.foldl (one now) g) kept

def OneEach (kept : List Given) : Prop := ∀ a ∈ kept, ∀ b ∈ kept, a.period = b.period → a = b

theorem one_each_step {now : Nat} {kept : List Given} {a : Asked} (h : OneEach kept) : OneEach (one now kept a) := by
  unfold one
  split
  · exact h
  · rename_i hn
    split
    · intro x hx y hy hp
      have hfree : ∀ g ∈ kept, g.period ≠ a.period := by
        intro g hg he
        exact hn (List.any_eq_true.mpr ⟨g, hg, by simp [he]⟩)
      simp only [List.mem_append, List.mem_singleton] at hx hy
      rcases hx with hx | rfl <;> rcases hy with hy | rfl
      · exact h x hx y hy hp
      · exact absurd hp (hfree x hx)
      · exact absurd hp.symm (hfree y hy)
      · rfl
    · exact h

theorem one_each_run {now : Nat} (asked : List Asked) (kept : List Given) (h : OneEach kept) : OneEach (asked.foldl (one now) kept) := by
  induction asked generalizing kept with
  | nil => exact h
  | cons a as ih => exact ih _ (one_each_step h)

/-- Whatever the runs read, and however many final reports someone signs for a period with one publisher key, the
recount signs at most one of them. -/
theorem one_a_period (all : List (Nat × List Asked)) : OneEach (runs all []) := by
  have : ∀ kept, OneEach kept → OneEach (runs all kept) := by
    induction all with
    | nil => exact fun _ h => h
    | cons r rs ih => exact fun kept h => ih _ (one_each_run r.2 kept h)
  exact this [] (by intro a ha; simp at ha)

theorem kept_step {now : Nat} {kept : List Given} {a : Asked} {g : Given} (h : g ∈ kept) : g ∈ one now kept a := by
  unfold one
  split
  · exact h
  · split
    · exact List.mem_append_left _ h
    · exact h

/-- A signature once given stays. -/
theorem given_stays (all : List (Nat × List Asked)) (kept : List Given) (g : Given) (h : g ∈ kept) : g ∈ runs all kept := by
  have run : ∀ (now : Nat) (asked : List Asked) (l : List Given), g ∈ l → g ∈ asked.foldl (one now) l := by
    intro now asked
    induction asked with
    | nil => exact fun _ h => h
    | cons a as ih => exact fun l h => ih _ (kept_step h)
  induction all generalizing kept with
  | nil => exact h
  | cons r rs ih => exact ih _ (run r.1 r.2 kept h)

/-- Every signature given is one `judge` agreed to, in the run that read the report. -/
theorem given_was_judged (all : List (Nat × List Asked)) (g : Given) (h : g ∈ runs all []) :
    ∃ r ∈ all, ∃ a ∈ r.2, a.period = g.period ∧ a.report = g.report ∧ judge a.facts r.1 = .signed := by
  have run : ∀ (now : Nat) (asked : List Asked) (l : List Given), g ∈ asked.foldl (one now) l →
      g ∈ l ∨ ∃ a ∈ asked, a.period = g.period ∧ a.report = g.report ∧ judge a.facts now = .signed := by
    intro now asked
    induction asked with
    | nil => exact fun _ h => Or.inl h
    | cons a as ih =>
      intro l h
      rcases ih _ h with h | ⟨b, hb, e⟩
      · unfold one at h
        split at h
        · exact Or.inl h
        · split at h
          · rename_i hj
            rcases List.mem_append.mp h with h | h
            · exact Or.inl h
            · rw [List.mem_singleton] at h
              exact Or.inr ⟨a, by simp, by simp [h], by simp [h], hj⟩
          · exact Or.inl h
      · exact Or.inr ⟨b, List.mem_cons_of_mem _ hb, e⟩
  have : ∀ kept, g ∈ runs all kept → g ∈ kept ∨ ∃ r ∈ all, ∃ a ∈ r.2, a.period = g.period ∧ a.report = g.report ∧ judge a.facts r.1 = .signed := by
    clear h
    induction all with
    | nil => exact fun _ h => Or.inl h
    | cons r rs ih =>
      intro kept h
      rcases ih _ h with h | ⟨q, hq, e⟩
      · rcases run r.1 r.2 kept h with h | e
        · exact Or.inl h
        · exact Or.inr ⟨r, by simp, e⟩
      · exact Or.inr ⟨q, List.mem_cons_of_mem _ hq, e⟩
  rcases this [] h with h | h
  · simp at h
  · exact h

/-! ### Each gets its turn -/

/-- `turn`: the first `newest`, and of the rest those whose own number falls on this tick, one in `within`. -/
def turn {α : Type} (all : List α) (tick newest within : Nat) (own : α → Nat) : List α :=
  all.take newest ++ (all.drop newest).filter fun x => own x % within == tick % within

/-- A run asks for the newest and for those whose turn it is, and for nothing else. -/
theorem asked_iff {α : Type} (all : List α) (tick newest within : Nat) (own : α → Nat) (x : α) :
    x ∈ turn all tick newest within own ↔ x ∈ all.take newest ∨ (x ∈ all.drop newest ∧ own x % within = tick % within) := by
  simp [turn]

/-- Whatever joins or leaves the list from run to run, one that stays on it for `within` ticks is asked for in one of
them. `lists k` is the list at tick `k`. -/
theorem each_gets_its_turn {α : Type} (lists : Nat → List α) (newest within start : Nat) (own : α → Nat) (hw : 0 < within) (x : α)
    (hx : ∀ k, k < within → x ∈ lists (start + k)) :
    ∃ k, k < within ∧ x ∈ turn (lists (start + k)) (start + k) newest within own := by
  -- The tick whose remainder is x's own.
  have hs : start % within < within := Nat.mod_lt _ hw
  have hk := Nat.mod_lt (own x % within + (within - start % within)) hw
  refine ⟨(own x % within + (within - start % within)) % within, hk, ?_⟩
  have key : (start + (own x % within + (within - start % within)) % within) % within = own x % within := by
    rw [Nat.add_mod, Nat.mod_mod, ← Nat.add_mod]
    have hd := Nat.div_add_mod start within
    have : start + (own x % within + (within - start % within)) = own x % within + within * (start / within + 1) := by rw [Nat.mul_add]; omega
    rw [this, Nat.add_mul_mod_self_left, Nat.mod_mod]
  have hm := hx _ hk
  rw [← List.take_append_drop newest (lists _), List.mem_append] at hm
  rw [asked_iff]
  rcases hm with hm | hm
  · exact Or.inl hm
  · exact Or.inr ⟨hm, key.symm⟩

end Final
