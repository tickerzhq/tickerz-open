/-
What a question pays when several recount keys each have to give the answer, stated and proved in Lean 4 (core only, no
Mathlib).

The code this models:
  evm/recounts.ts    seenBy (when one key's signatures on file count) and settleAll (all the keys together)

Settle.lean decides for each key alone. The model starts after the files are read: each holds that key's good signature on
the report it names. The time in a file is the word of whoever wrote it, and the time a report came is the one
seenWhenSigned gave it. Neither is modelled further. One rule of seenBy is left out: a signature by Tickerz's own recount
that came inside the report, with no file beside it, counts from the report's date. The model gives the answer and the
report behind it, not the reason or the moment.

scripts/lean-differential.ts checks that this and settleAll give the same answer on questions made at random.
-/
import Settle

namespace Together
open Settle

/-! ### The reports as one key saw them -/

/-- A key's signature on file: the report it is on, and the time the file gives. -/
structure OnFile where
  report : Report
  time : Nat
  deriving Repr, DecidableEq

/-- The report comes once more, now with the signature: at the time in the file, and never before the report came. -/
def carried (came : List Signed) (f : OnFile) : Option Signed :=
  (came.find? fun s => s.report = f.report).map fun s => ⟨s.report, true, max s.time f.time⟩

/-- A report as it came, without the recount's signature it may have brought. -/
def bare (s : Signed) : Signed := ⟨s.report, false, s.time⟩

/-- By time, and as they stood when two came at the same second. -/
def put (s : Signed) : List Signed → List Signed
  | [] => [s]
  | x :: rest => if s.time ≤ x.time then s :: x :: rest else x :: put s rest

/-- Every report without a recount, and those the key signed, in the order they came by `now`. A signature that came
inside a report counts for nothing here: no file says when it was made. -/
def seenBy (came : List Signed) (files : List OnFile) (now : Nat) : List Signed :=
  ((came.map bare ++ files.filterMap (carried came)).foldr put []).filter fun s => s.time ≤ now

/-! ### All the keys together -/

abbrev Said := Answer × Option Report

/-- One of the keys gives this answer. -/
def says (l : List Said) (a : Answer) : Bool := l.any fun x => x.1 = a

/-- Void when one key says void, or when one says yes and another no. Otherwise open while one is open. Otherwise what
they all say, and the report when it is the same one. Without a key there is no answer. -/
def together : List Said → Option Said
  | [] => none
  | s :: rest =>
    if says (s :: rest) .void then some (.void, none)
    else if says (s :: rest) .yes && says (s :: rest) .no then some (.void, none)
    else if says (s :: rest) .open then some (.open, none)
    else some (s.1, if (s :: rest).all fun x => x.2 = s.2 then s.2 else none)

/-- What the question pays at `now`, for the files of each key. -/
def pays (w : Nat → Nat) (q : Question) (came : List Signed) (keys : List (List OnFile)) (now : Nat) : Option Said :=
  together (keys.map fun files => settleWith w q (seenBy came files now) now)

variable {w : Nat → Nat}

/-! ### What the answer is -/

theorem says_iff {l : List Said} {a : Answer} : says l a = true ↔ ∃ s ∈ l, s.1 = a := by
  simp only [says, List.any_eq_true, decide_eq_true_eq]

theorem says_not {l : List Said} {a : Answer} : says l a = false ↔ ∀ s ∈ l, s.1 ≠ a := by
  simp only [says, List.any_eq_false, decide_eq_true_eq, ne_eq]

theorem together_cons (s : Said) (rest : List Said) : together (s :: rest) =
    if says (s :: rest) .void then some (.void, none)
    else if says (s :: rest) .yes && says (s :: rest) .no then some (.void, none)
    else if says (s :: rest) .open then some (.open, none)
    else some (s.1, if (s :: rest).all fun x => x.2 = s.2 then s.2 else none) := rfl

/-- When they all say yes, or all say no, that is the answer. -/
theorem all_say {s : Said} {rest : List Said} {a : Answer} (ha : a = .yes ∨ a = .no) (h : ∀ x ∈ s :: rest, x.1 = a) :
    together (s :: rest) = some (a, if (s :: rest).all fun x => x.2 = s.2 then s.2 else none) := by
  have no : ∀ b, b ≠ a → says (s :: rest) b = false := fun b hb => says_not.mpr fun x hx e => hb (e.symm.trans (h x hx))
  have hs := h s (by simp)
  rw [together_cons]
  rcases ha with rfl | rfl
  · rw [no .void (by simp), no .no (by simp), no .open (by simp), hs]; simp
  · rw [no .void (by simp), no .yes (by simp), no .open (by simp), hs]; simp

/-- What is neither void nor open is a yes from every key, or a no from every key. -/
theorem every_key {s : Said} {rest : List Said} (h1 : says (s :: rest) .void ≠ true)
    (h2 : (says (s :: rest) .yes && says (s :: rest) .no) ≠ true) (h3 : says (s :: rest) .open ≠ true) :
    (s.1 = .yes ∨ s.1 = .no) ∧ ∀ x ∈ s :: rest, x.1 = s.1 := by
  have v := says_not.mp (Bool.eq_false_iff.mpr h1)
  have o := says_not.mp (Bool.eq_false_iff.mpr h3)
  have d : ∀ x ∈ s :: rest, ∀ y ∈ s :: rest, x.1 = .yes → y.1 ≠ .no := fun x hx y hy ex ey =>
    h2 (Bool.and_eq_true_iff.mpr ⟨says_iff.mpr ⟨x, hx, ex⟩, says_iff.mpr ⟨y, hy, ey⟩⟩)
  have hs : s ∈ s :: rest := by simp
  have two : ∀ x ∈ s :: rest, x.1 = .yes ∨ x.1 = .no := fun x hx => by
    have := v x hx
    have := o x hx
    cases e : x.1 <;> simp_all
  refine ⟨two s hs, fun x hx => ?_⟩
  rcases two s hs with e | e <;> rcases two x hx with f | f
  · rw [e, f]
  · exact absurd f (d s hs x hx e)
  · exact absurd e (d x hx s hs f)
  · rw [e, f]

/-- It is a yes, on one report or on none, exactly when every key says yes. The same for a no. -/
theorem paid_iff {l : List Said} {a : Answer} (ha : a = .yes ∨ a = .no) :
    (∃ r, together l = some (a, r)) ↔ l ≠ [] ∧ ∀ s ∈ l, s.1 = a := by
  cases l with
  | nil => simp [together]
  | cons s rest =>
    constructor
    · rintro ⟨r, h⟩
      refine ⟨by simp, ?_⟩
      rw [together_cons] at h
      split at h
      · rcases ha with rfl | rfl <;> simp at h
      · split at h
        · rcases ha with rfl | rfl <;> simp at h
        · split at h
          · rcases ha with rfl | rfl <;> simp at h
          · rename_i h1 h2 h3
            have e : s.1 = a := congrArg Prod.fst (Option.some.inj h)
            exact e ▸ (every_key h1 h2 h3).2
    · rintro ⟨_, h⟩
      exact ⟨_, all_say ha h⟩

/-- It is void exactly when one key says void, or two keys say the opposite. Then it names no report. -/
theorem void_iff {l : List Said} {r : Option Report} :
    together l = some (.void, r) ↔ r = none ∧ ((∃ s ∈ l, s.1 = .void) ∨ ((∃ s ∈ l, s.1 = .yes) ∧ ∃ s ∈ l, s.1 = .no)) := by
  cases l with
  | nil => simp [together]
  | cons s rest =>
    simp only [← says_iff, ← Bool.and_eq_true_iff]
    rw [together_cons]
    split
    · rename_i h; rw [h]; simp only [true_or, and_true, Option.some.injEq, Prod.mk.injEq, true_and]; exact ⟨Eq.symm, Eq.symm⟩
    · split
      · rename_i h; rw [h]; simp only [or_true, and_true, Option.some.injEq, Prod.mk.injEq, true_and]; exact ⟨Eq.symm, Eq.symm⟩
      · split
        · rename_i h1 h2 _; simp only [h1, h2]; simp
        · rename_i h1 h2 h3
          refine ⟨fun h => ?_, fun ⟨_, h⟩ => h.elim (absurd · h1) (absurd · h2)⟩
          have e : s.1 = .void := congrArg Prod.fst (Option.some.inj h)
          rcases (every_key h1 h2 h3).1 with f | f <;> simp [f] at e

/-- It is open exactly when it is not void and one key is open. Then it names no report. -/
theorem open_iff {l : List Said} {r : Option Report} :
    together l = some (.open, r) ↔ r = none ∧ together l ≠ some (.void, none) ∧ ∃ s ∈ l, s.1 = .open := by
  cases l with
  | nil => simp [together]
  | cons s rest =>
    simp only [← says_iff]
    rw [together_cons]
    split
    · simp
    · split
      · simp
      · split
        · rename_i h; simp only [h]; simp [eq_comm]
        · rename_i h1 h2 h3
          refine ⟨fun h => ?_, fun ⟨_, _, h⟩ => absurd h h3⟩
          have e : s.1 = .open := congrArg Prod.fst (Option.some.inj h)
          rcases (every_key h1 h2 h3).1 with f | f <;> simp [f] at e

/-- It names a report exactly when every key says the same yes or no on that report. -/
theorem report_iff {l : List Said} {a : Answer} {r : Report} (ha : a = .yes ∨ a = .no) :
    together l = some (a, some r) ↔ l ≠ [] ∧ ∀ s ∈ l, s = (a, some r) := by
  cases l with
  | nil => simp [together]
  | cons s rest =>
    constructor
    · intro h
      have hall := ((paid_iff ha).mp ⟨_, h⟩).2
      rw [all_say ha hall] at h
      have h := congrArg Prod.snd (Option.some.inj h)
      simp only at h
      split at h
      · rename_i hs
        refine ⟨by simp, fun x hx => Prod.ext (hall x hx) ?_⟩
        exact (of_decide_eq_true (List.all_eq_true.mp hs x hx)).trans h
      · simp at h
    · rintro ⟨_, h⟩
      have hs : s = (a, some r) := h s (by simp)
      have same : ((s :: rest).all fun x => decide (x.2 = s.2)) = true :=
        List.all_eq_true.mpr fun x hx => by rw [h x hx, hs]; simp
      rw [all_say ha fun x hx => by rw [h x hx], ite_eq_left same, hs]

/-- The order the keys are named in changes nothing. -/
theorem order_changes_nothing {l m : List Said} (h : l.Perm m) : together l = together m := by
  have key : ∀ {l m : List Said}, l.Perm m → ∀ v, together l = some v → together m = some v := by
    intro l m h v hv
    have mem : ∀ {b : Answer}, (∃ s ∈ l, s.1 = b) → ∃ s ∈ m, s.1 = b := fun ⟨s, hs, e⟩ => ⟨s, h.mem_iff.mp hs, e⟩
    have back : ∀ {b : Answer}, (∃ s ∈ m, s.1 = b) → ∃ s ∈ l, s.1 = b := fun ⟨s, hs, e⟩ => ⟨s, h.mem_iff.mpr hs, e⟩
    have void : ∀ r, together l = some (.void, r) → together m = some (.void, r) := fun r hv => by
      obtain ⟨hr, hv⟩ := void_iff.mp hv
      exact void_iff.mpr ⟨hr, hv.imp mem fun ⟨x, y⟩ => ⟨mem x, mem y⟩⟩
    have paid : ∀ a r, a = .yes ∨ a = .no → together l = some (a, r) → together m = some (a, r) := fun a r ha hv => by
      obtain ⟨hn, hall⟩ := (paid_iff ha).mp ⟨r, hv⟩
      have hn' : m ≠ [] := fun e => hn (by subst e; exact h.eq_nil)
      cases r with
      | some r =>
        exact (report_iff ha).mpr ⟨hn', fun s hs => ((report_iff ha).mp hv).2 s (h.mem_iff.mpr hs)⟩
      | none =>
        obtain ⟨r', hm⟩ := (paid_iff ha).mpr ⟨hn', fun s hs => hall s (h.mem_iff.mpr hs)⟩
        cases r' with
        | none => exact hm
        | some r' =>
          have := (report_iff ha).mpr ⟨hn, fun s hs => ((report_iff ha).mp hm).2 s (h.mem_iff.mp hs)⟩
          rw [hv] at this
          simp at this
    obtain ⟨a, r⟩ := v
    cases a with
    | yes => exact paid _ r (Or.inl rfl) hv
    | no => exact paid _ r (Or.inr rfl) hv
    | void => exact void r hv
    | «open» =>
      obtain ⟨hr, hnv, ho⟩ := open_iff.mp hv
      refine open_iff.mpr ⟨hr, fun e => hnv ?_, mem ho⟩
      obtain ⟨_, e⟩ := void_iff.mp e
      exact void_iff.mpr ⟨rfl, e.imp back fun ⟨x, y⟩ => ⟨back x, back y⟩⟩
  cases hl : together l with
  | some v => exact (key h v hl).symm
  | none =>
    cases hm : together m with
    | none => rfl
    | some v => rw [key h.symm v hm] at hl; simp at hl

/-- One key alone, named once or more often, gives its own answer. -/
theorem one_key {s : Said} (h : s.1 = .void ∨ s.1 = .open → s.2 = none) (n : Nat) : together (List.replicate (n + 1) s) = some s := by
  obtain ⟨a, r⟩ := s
  have hm : ∀ x ∈ List.replicate (n + 1) ((a, r) : Said), x = (a, r) := fun x hx => (List.mem_replicate.mp hx).2
  have hn : List.replicate (n + 1) ((a, r) : Said) ≠ [] := by simp
  cases a with
  | void =>
    obtain rfl : r = none := h (Or.inl rfl)
    exact void_iff.mpr ⟨rfl, Or.inl ⟨(.void, none), by simp [List.mem_replicate], rfl⟩⟩
  | «open» =>
    obtain rfl : r = none := h (Or.inr rfl)
    simp [together, says, List.replicate_succ]
  | yes =>
    cases r with
    | some r => exact (report_iff (Or.inl rfl)).mpr ⟨hn, hm⟩
    | none => simp [together, says, List.replicate_succ]
  | no =>
    cases r with
    | some r => exact (report_iff (Or.inr rfl)).mpr ⟨hn, hm⟩
    | none => simp [together, says, List.replicate_succ]

/-- One more key can hold an answer back. It never makes a yes or a no the others did not give. -/
theorem another_key_only_withholds {l : List Said} {s : Said} {a : Answer} {r : Option Report} (ha : a = .yes ∨ a = .no)
    (hl : l ≠ []) (h : together (s :: l) = some (a, r)) : ∃ r', together l = some (a, r') :=
  (paid_iff ha).mpr ⟨hl, fun x hx => ((paid_iff ha).mp ⟨r, h⟩).2 x (List.mem_cons_of_mem s hx)⟩

/-- Without a key there is no answer, and with one there is. -/
theorem none_iff {l : List Said} : together l = none ↔ l = [] := by
  cases l with
  | nil => simp [together]
  | cons s rest =>
    rw [together_cons]
    split
    · simp
    · split
      · simp
      · split <;> simp

/-! ### When a signature counts -/

theorem put_mem {s x : Signed} {l : List Signed} : x ∈ put s l ↔ x = s ∨ x ∈ l := by
  induction l with
  | nil => simp [put]
  | cons y rest ih =>
    unfold put
    split
    · simp
    · simp only [List.mem_cons, ih]
      constructor
      · rintro (h | h | h) <;> simp [h]
      · rintro (h | h | h) <;> simp [h]

theorem put_in_order {s : Signed} {l : List Signed} (h : l.Pairwise fun a b => a.time ≤ b.time) :
    (put s l).Pairwise fun a b => a.time ≤ b.time := by
  induction l with
  | nil => simp [put]
  | cons y rest ih =>
    obtain ⟨hy, hr⟩ := List.pairwise_cons.mp h
    unfold put
    split
    · rename_i hs
      refine List.pairwise_cons.mpr ⟨fun x hx => ?_, h⟩
      rcases List.mem_cons.mp hx with rfl | hx
      · exact hs
      · exact Nat.le_trans hs (hy x hx)
    · rename_i hs
      refine List.pairwise_cons.mpr ⟨fun x hx => ?_, ih hr⟩
      rcases put_mem.mp hx with rfl | hx
      · omega
      · exact hy x hx

theorem sorted_mem {x : Signed} {l : List Signed} : x ∈ l.foldr put [] ↔ x ∈ l := by
  induction l with
  | nil => simp
  | cons y rest ih => simp only [List.foldr_cons, put_mem, ih, List.mem_cons]

/-- What one key saw by `now`: each report that came by then, without a recount, and each one it signed, from the later of
the time in its file and the time the report came. -/
theorem seen_iff {came : List Signed} {files : List OnFile} {now : Nat} {s : Signed} :
    s ∈ seenBy came files now ↔ s.time ≤ now ∧
      ((∃ c ∈ came, s = bare c) ∨ ∃ f ∈ files, carried came f = some s) := by
  simp only [seenBy, List.mem_filter, sorted_mem, List.mem_append, List.mem_map, List.mem_filterMap, decide_eq_true_eq]
  constructor
  · rintro ⟨h | h, hn⟩
    · obtain ⟨c, hc, rfl⟩ := h
      exact ⟨hn, Or.inl ⟨c, hc, rfl⟩⟩
    · exact ⟨hn, Or.inr h⟩
  · rintro ⟨hn, h | h⟩
    · obtain ⟨c, hc, rfl⟩ := h
      exact ⟨Or.inl ⟨c, hc, rfl⟩, hn⟩
    · exact ⟨Or.inr h, hn⟩

/-- In the order they came. -/
theorem seen_in_order (came : List Signed) (files : List OnFile) (now : Nat) :
    (seenBy came files now).Pairwise fun a b => a.time ≤ b.time := by
  unfold seenBy
  refine List.Pairwise.filter _ ?_
  generalize came.map bare ++ files.filterMap (carried came) = l
  induction l with
  | nil => simp
  | cons y rest ih => exact put_in_order ih

/-- A signature counts on the report it is on, once that report came, and from neither time before the later one. -/
theorem carried_iff {came : List Signed} {f : OnFile} {s : Signed} (h : carried came f = some s) :
    s.report = f.report ∧ s.recounted = true ∧ ∃ c ∈ came, c.report = f.report ∧ s.time = max c.time f.time := by
  obtain ⟨c, hc, rfl⟩ := Option.map_eq_some_iff.mp h
  have e : c.report = f.report := by simpa using List.find?_some hc
  exact ⟨e, rfl, c, List.mem_of_find?_eq_some hc, e, rfl⟩

/-! ### The theorems -/

/-- A yes or a no means that every key signed a final report about the question's own number, rule and period, that each
file gives a time before the deadline, that the wait since then is over, and that each of those reports gives that
answer. So a signature made after the deadline never helps to pay, and neither does one that only came inside a report. -/
theorem paid_means (q : Question) (came : List Signed) (keys : List (List OnFile)) (now : Nat) {a : Answer} {r : Option Report}
    (ha : a = .yes ∨ a = .no) (h : pays w q came keys now = some (a, r)) :
    keys ≠ [] ∧ ∀ files ∈ keys, ∃ f ∈ files, ∃ c ∈ came, c.report = f.report ∧ f.report.status = .final ∧
      (f.report.number = q.place.number ∧ f.report.rule = q.place.rule ∧ f.report.period = q.place.period) ∧
      max c.time f.time < q.deadline ∧ w (max c.time f.time) ≤ now ∧
      ((a = .yes ∧ q.above < f.report.value) ∨ (a = .no ∧ f.report.value ≤ q.above)) := by
  obtain ⟨hn, hall⟩ := (paid_iff ha).mp ⟨r, h⟩
  refine ⟨by simpa using hn, fun files hf => ?_⟩
  have h1 : (settleWith w q (seenBy came files now) now).1 = a := hall _ (List.mem_map.mpr ⟨files, hf, rfl⟩)
  cases hs : settleWith w q (seenBy came files now) now with
  | mk b o =>
    rw [hs] at h1
    simp only at h1
    subst h1
    cases o with
    | none =>
      unfold settleWith decide' at hs
      rcases ha with rfl | rfl <;> (repeat' split at hs) <;> simp at hs
    | some p =>
      obtain ⟨s, hs', hp, hrec, hfin, hplace, hd, hw, _, _, _, hval⟩ := Settle.paid_means q _ now b p hs
      obtain ⟨_, h2 | ⟨f, hf', hc⟩⟩ := seen_iff.mp hs'
      · obtain ⟨c, _, rfl⟩ := h2
        simp [bare] at hrec
      · obtain ⟨e, _, c, hc', e', ht⟩ := carried_iff hc
        obtain rfl : f.report = p := e.symm.trans hp
        exact ⟨f, hf', c, hc', e', hfin, hplace, ht ▸ hd, ht ▸ hw, hval⟩

/-- Once the question pays, whatever comes later to any key changes neither the answer nor the report behind it. Each
pair is what one key had seen by `now` and what came to it from then on. -/
theorem paid_never_changes (q : Question) (keys : List (List Signed × List Signed)) (now later : Nat) (hl : now ≤ later)
    (hm : ∀ k ∈ keys, ∀ s ∈ k.2, now ≤ s.time) {a : Answer} {r : Option Report} (ha : a ≠ .open)
    (h : together (keys.map fun k => settleWith w q k.1 now) = some (a, r)) :
    together (keys.map fun k => settleWith w q (k.1 ++ k.2) later) = some (a, r) := by
  have same : ∀ k ∈ keys, (settleWith w q k.1 now).1 ≠ .open → settleWith w q (k.1 ++ k.2) later = settleWith w q k.1 now :=
    fun k hk ho => Settle.paid_never_changes q k.1 k.2 now later hl (hm k hk) ho
  by_cases hp : a = .yes ∨ a = .no
  · have hall := ((paid_iff hp).mp ⟨r, h⟩).2
    rw [← h]
    refine congrArg together (List.map_congr_left fun k hk => same k hk ?_)
    rw [hall _ (List.mem_map.mpr ⟨k, hk, rfl⟩)]
    exact ha
  · have hv : a = .void := by cases a <;> simp_all
    subst hv
    obtain ⟨hr, h⟩ := void_iff.mp h
    have move : ∀ b, b ≠ Answer.open → (∃ s ∈ keys.map fun k => settleWith w q k.1 now, s.1 = b) →
        ∃ s ∈ keys.map fun k => settleWith w q (k.1 ++ k.2) later, s.1 = b := by
      rintro b hb ⟨s, hs, e⟩
      obtain ⟨k, hk, rfl⟩ := List.mem_map.mp hs
      exact ⟨_, List.mem_map.mpr ⟨k, hk, rfl⟩, by rw [same k hk (by rw [e]; exact hb), e]⟩
    exact void_iff.mpr ⟨hr, h.imp (move _ (by simp)) fun ⟨x, y⟩ => ⟨move _ (by simp) x, move _ (by simp) y⟩⟩

/-- Every question is answered: once its deadline has passed, and the wait of any number that came before it, it is not
open, however many keys were asked. -/
theorem always_answered (q : Question) (came : List Signed) (keys : List (List OnFile)) (now : Nat) (hd : q.deadline ≤ now)
    (hw : ∀ t, t < q.deadline → w t ≤ now) (r : Option Report) : pays w q came keys now ≠ some (.open, r) := by
  intro h
  obtain ⟨_, _, s, hs, e⟩ := open_iff.mp h
  obtain ⟨files, _, rfl⟩ := List.mem_map.mp hs
  exact Settle.always_answered q _ now hd hw e

/-! ### Ordinary questions -/

namespace Cases

local notation "day" => 86400
local notation "provisional" => Report.mk 1 1 1 0 5 0 (10 * day) Status.provisional true none
local notation "final" => Report.mk 2 1 1 0 5 0 (11 * day) Status.final true (some 1)
/-- Two other final reports of the same number, under the publisher's key. -/
local notation "low" => Report.mk 3 1 1 0 3 0 (11 * day + 1) Status.final true (some 1)
local notation "high" => Report.mk 4 1 1 0 9 0 (11 * day + 1) Status.final true (some 1)
local notation "came" => List.map fun r => Signed.mk r false (Report.signedAt r)
/-- Is the number above 4? The period ends on day 1 and the deadline is day 14. -/
local notation "asks" => Question.mk (Place.mk 1 1 0) day 4 0 (14 * day)

/-- The answer, and which report is behind it, `n` days in. -/
def ask (l : List Report) (keys : List (List OnFile)) (n : Nat) : Option (Answer × Option Nat) :=
  (pays aDay asks (came l) keys (n * day)).map fun s => (s.1, s.2.map (·.hash))

/-- Both keys signed the number in time. -/
theorem both_signed : ask [provisional, final] [[⟨final, 11 * day⟩], [⟨final, 12 * day⟩]] 19 = some (.yes, some 2) := by decide
theorem one_still_waits_out_its_day : ask [provisional, final] [[⟨final, 11 * day⟩], [⟨final, 12 * day + 1⟩]] 13 = some (.open, none) := by decide
theorem one_is_missing : ask [provisional, final] [[⟨final, 11 * day⟩], []] 19 = some (.void, none) := by decide
theorem one_can_still_come : ask [provisional, final] [[⟨final, 11 * day⟩], []] 13 = some (.open, none) := by decide
theorem one_signed_at_the_deadline : ask [provisional, final] [[⟨final, 11 * day⟩], [⟨final, 14 * day⟩]] 19 = some (.void, none) := by decide
theorem a_file_from_before_the_report_counts_from_the_report :
    ask [provisional, final] [[⟨final, 0⟩]] 12 = some (.yes, some 2) ∧ ask [provisional, final] [[⟨final, 0⟩]] 11 = some (.open, none) := by decide
theorem a_signature_that_came_inside_does_not_count :
    (pays aDay asks [⟨provisional, false, 10 * day⟩, ⟨final, true, 11 * day⟩] [[]] (19 * day)).map (·.1) = some .void := by decide
/-- Each signed another final report. The opposite answers are void, and the same answer has no one report behind it. -/
theorem they_disagree : ask [provisional, final, low] [[⟨final, 11 * day⟩], [⟨low, 12 * day⟩]] 19 = some (.void, none) := by decide
theorem they_agree_on_two_reports : ask [provisional, final, high] [[⟨final, 11 * day⟩], [⟨high, 12 * day⟩]] 19 = some (.yes, none) := by decide
theorem nobody_was_asked : ask [provisional, final] [] 19 = none := by decide

end Cases

end Together
