/-
The mirror's rule that the record only grows, stated and proved in Lean 4 (core only, no Mathlib).

The code this models, for one index other than $MINTS:
  scripts/mirror.ts  check: the problems that stop the run
  scripts/mirror.ts  agedOut: periods older than the settlement file's window are kept from this repo
  scripts/mirror.ts  planPrints: an empty download, any problem, or the file to write
The run writes nothing when any index has a problem (planMirror throws before any write), so one index is enough.

$MINTS also waits on new periods without a settlement value or proof day, and keeps one documented Dec 8 line. Neither
is modelled here. scripts/lean-differential.ts runs this model and planPrints on the same generated files.
-/

namespace Mirror

/-- One row of a settlement file: the period, its value, its first print (settlement_value, "" before the first
print) and whether the value is a revision. -/
structure Row where
  period : String
  value : String
  settlement : String
  revised : Bool
  deriving Repr, DecidableEq

/-- What one run does with one index's file. -/
inductive Plan where
  | skip                  -- the index has not printed yet: nothing here, nothing downloaded
  | fail                  -- the run stops and writes nothing
  | write (rows : List Row)
  deriving Repr, DecidableEq

/-- A period older than every period in the new file has aged out of the file's window, not out of the record. -/
def agedOutOf (newRows : List Row) (r : Row) : Bool := newRows.all (fun n => decide (r.period < n.period))

/-- The first print a held period must keep: its own, or its value when the new file brings its first print. -/
def firstOf (r : Row) (now : Row) : String :=
  if r.settlement ≠ "" then r.settlement else if now.settlement ≠ "" then r.value else ""

/-- check, for one held row: no problem when it aged out, or when the new file has it with the same first print and
the same value unless the new value is a revision. -/
def rowOk (newRows : List Row) (r : Row) : Bool :=
  if agedOutOf newRows r then true else
  match newRows.find? (fun n => n.period == r.period) with
  | none => false
  | some n =>
    let f := firstOf r n
    if f ≠ "" then decide (n.settlement = f) && (decide (n.value = r.value) || n.revised)
    else decide (n.value = r.value)

/-- No period twice. -/
def noDup : List String → Bool
  | [] => true
  | x :: xs => !xs.contains x && noDup xs

/-- check returns no problems. -/
def checkOk (oldRows newRows : List Row) : Bool :=
  noDup (newRows.map (·.period)) && oldRows.all (rowOk newRows)

/-- planPrints: `old` is this repo's rows, `none` when the file is not here yet. -/
def plan (old : Option (List Row)) (newRows : List Row) : Plan :=
  match old, newRows with
  | none, [] => .skip
  | some _, [] => .fail
  | _, _ =>
    let oldRows := old.getD []
    if checkOk oldRows newRows then .write (oldRows.filter (agedOutOf newRows) ++ newRows) else .fail

/-! ### Lemmas -/

theorem noDup_unique (l : List Row) (h : noDup (l.map (·.period)) = true) (a b : Row)
    (ha : a ∈ l) (hb : b ∈ l) (hp : a.period = b.period) : a = b := by
  induction l with
  | nil => simp at ha
  | cons x xs ih =>
    simp only [List.map_cons, noDup, Bool.and_eq_true, Bool.not_eq_true'] at h
    have hx : ∀ y ∈ xs, y.period ≠ x.period := by
      intro y hy hyx
      have : (xs.map (·.period)).contains x.period = true := by
        rw [List.contains_iff_mem]; exact List.mem_map.mpr ⟨y, hy, hyx⟩
      rw [this] at h; exact Bool.noConfusion h.1
    simp only [List.mem_cons] at ha hb
    rcases ha with rfl | ha <;> rcases hb with rfl | hb
    · rfl
    · exact absurd hp.symm (hx b hb)
    · exact absurd hp (hx a ha)
    · exact ih h.2 ha hb

theorem not_lt_self (s : String) : ¬ s < s := Std.lt_irrefl

/-- A period in the new file has not aged out. -/
theorem not_agedOut (newRows : List Row) (r n : Row) (hn : n ∈ newRows) (hp : n.period = r.period) :
    agedOutOf newRows r = false := by
  unfold agedOutOf
  rw [Bool.eq_false_iff]
  intro h
  rw [List.all_eq_true] at h
  have := h n hn
  rw [hp] at this
  exact not_lt_self r.period (of_decide_eq_true this)

/-! ### The theorems -/

/-- The record only grows. When the mirror writes, every period held here is in the written file, with its first print
unchanged, and with its value unchanged unless the new value is marked as a revision. -/
theorem record_grows (old : List Row) (newRows out : List Row) (h : plan (some old) newRows = .write out) :
    ∀ r ∈ old, ∃ o ∈ out, o.period = r.period ∧ (o.value = r.value ∨ o.revised = true) ∧
      (r.settlement ≠ "" → o.settlement = r.settlement) := by
  intro r hr
  unfold plan at h
  cases newRows with
  | nil => simp at h
  | cons n0 ns =>
    simp only [Option.getD_some] at h
    split at h
    · rename_i hc
      injection h with h
      subst h
      simp only [checkOk, Bool.and_eq_true, List.all_eq_true] at hc
      have hok := hc.2 r hr
      by_cases ha : agedOutOf (n0 :: ns) r = true
      · exact ⟨r, List.mem_append_left _ (List.mem_filter.mpr ⟨hr, ha⟩), rfl, Or.inl rfl, fun _ => rfl⟩
      · unfold rowOk at hok
        simp only [ha, ite_false, Bool.false_eq_true] at hok
        split at hok
        · exact absurd hok (by simp)
        · rename_i n hf
          have hn : n ∈ n0 :: ns := List.mem_of_find?_eq_some hf
          have hpn : n.period = r.period := by
            have := List.find?_some hf; simpa using this
          refine ⟨n, List.mem_append_right _ hn, hpn, ?_⟩
          unfold firstOf at hok
          by_cases hs : r.settlement ≠ ""
          · simp only [hs, ite_true, ne_eq, not_false_eq_true, Bool.and_eq_true, decide_eq_true_eq,
              Bool.or_eq_true] at hok
            exact ⟨hok.2, fun _ => hok.1⟩
          · have hs' : r.settlement = "" := by simpa using hs
            refine ⟨?_, fun h' => absurd hs' h'⟩
            by_cases hns : n.settlement ≠ ""
            · by_cases hv : r.value = ""
              · simp [hs', hns, hv] at hok; exact Or.inl (hok.trans hv.symm)
              · simp only [hs', hns, hv, ite_true, ite_false, ne_eq, not_true_eq_false, not_false_eq_true,
                  Bool.and_eq_true, decide_eq_true_eq, Bool.or_eq_true] at hok
                exact hok.2
            · have : n.settlement = "" := by simpa using hns
              simp [hs', this] at hok; exact Or.inl hok
    · simp at h

/-- A changed first print fails the run: a period held here with first print `s`, whose row in the new file has a
different first print, means nothing is written. -/
theorem changed_first_print_fails (old newRows : List Row) (r n : Row) (hr : r ∈ old) (hs : r.settlement ≠ "")
    (hn : n ∈ newRows) (hp : n.period = r.period) (hc : n.settlement ≠ r.settlement) :
    plan (some old) newRows = .fail := by
  cases h : plan (some old) newRows with
  | skip => unfold plan at h; cases newRows <;> simp at h hn ⊢ <;> split at h <;> simp at h
  | fail => rfl
  | write out =>
    obtain ⟨o, ho, hop, _, hos⟩ := record_grows old newRows out h r hr
    exfalso
    unfold plan at h
    cases newRows with
    | nil => simp at hn
    | cons n0 ns =>
      simp only [Option.getD_some] at h
      split at h
      · rename_i hck
        injection h with h
        subst h
        simp only [checkOk, Bool.and_eq_true] at hck
        rcases List.mem_append.mp ho with ho | ho
        · have := (List.mem_filter.mp ho).2
          rw [not_agedOut (n0 :: ns) o n hn (hp.trans hop.symm)] at this
          exact Bool.noConfusion this
        · have := noDup_unique (n0 :: ns) hck.1 o n ho hn (hop.trans hp.symm)
          subst this
          exact hc (hos hs)
      · simp at h

/-- A period held here and inside the new file's range, but missing from it, fails the run. -/
theorem missing_period_fails (old newRows : List Row) (r : Row) (hr : r ∈ old)
    (hin : ∃ n ∈ newRows, ¬ r.period < n.period) (hm : ∀ n ∈ newRows, n.period ≠ r.period) :
    plan (some old) newRows = .fail := by
  cases h : plan (some old) newRows with
  | skip => unfold plan at h; cases newRows <;> simp at h <;> split at h <;> simp at h
  | fail => rfl
  | write out =>
    obtain ⟨o, ho, hop, _, _⟩ := record_grows old newRows out h r hr
    exfalso
    obtain ⟨m, hm', hlt⟩ := hin
    unfold plan at h
    cases newRows with
    | nil => simp at hm'
    | cons n0 ns =>
      simp only [Option.getD_some] at h
      split at h
      · injection h with h
        subst h
        rcases List.mem_append.mp ho with ho | ho
        · have := (List.mem_filter.mp ho).2
          unfold agedOutOf at this
          rw [List.all_eq_true] at this
          have := of_decide_eq_true (this m hm')
          rw [hop] at this
          exact hlt this
        · exact hm o ho hop
      · simp at h

/-- Once a file is here, an empty download fails the run. -/
theorem empty_download_fails (old : List Row) : plan (some old) [] = .fail := rfl

/-! ### The run does write

A mirror that refuses every file would pass every theorem above. These rule it out. -/

/-- The duplicate check is exactly "no period twice". -/
theorem noDup_iff (l : List String) : noDup l = true ↔ l.Nodup := by
  induction l with
  | nil => simp [noDup]
  | cons x xs ih => simp [noDup, ih, List.nodup_cons]

/-- A held period older than the new file's window is not a problem. -/
theorem aged_out_is_ok (newRows : List Row) (r : Row) (h : agedOutOf newRows r = true) : rowOk newRows r = true := by
  simp [rowOk, h]

/-- The first file for an index is written as it came, when it has rows and no period twice. -/
theorem first_file_is_written (newRows : List Row) (hn : newRows ≠ []) (hd : (newRows.map (·.period)).Nodup) :
    plan none newRows = .write newRows := by
  cases newRows with
  | nil => exact absurd rfl hn
  | cons a as =>
    have := (noDup_iff _).mpr hd
    simp only [plan, checkOk, Option.getD_none, this, List.all_nil, Bool.and_true, ite_true, List.filter_nil, List.nil_append]

end Mirror
