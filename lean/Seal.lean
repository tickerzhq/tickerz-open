/-
The daily seal, stated and proved in Lean 4 (core only, no Mathlib).

The code this models, in src/seal.ts:
  firstPrintsFromSeals  the first print of a ticker and period: the value from the earliest seal that holds it. This is
                        the number a venue settles on, so it is the rule here that money depends on.
  checkSeal             the verifier's verdict on one seal.

firstPrintsFromSeals sorts the seals by day (a stable sort) and keeps the first row it meets for each key. The model
keeps, seal by seal, the one with the earliest day, and on a tie the one that came first. The two pick the same seal,
and scripts/lean-differential.ts checks they give the same answer on generated seals, in shuffled order.

checkSeal reads SHA-256, JSON and the .ots header. The model takes what those return as inputs and proves what the
verdict then means: the digest stamped in Bitcoin is the hash of exactly the text served.
-/

namespace Seal

/-! ### First prints -/

/-- A row of a seal as JSON.parse gives it: `value` is none for null or a value that is not a finite number. -/
structure Row where
  ticker : String
  period : String
  value : Option Int
  deriving Repr, DecidableEq

/-- A seal: its day, its digest, and its rows, or none when its text is not JSON with a rows array (skipped). -/
structure Seal where
  day : String
  digest : String
  rows : Option (List Row)
  deriving Repr, DecidableEq

/-- A first print: the value, and the day and digest of the seal that fixed it. -/
structure FirstPrint where
  value : Int
  day : String
  digest : String
  deriving Repr, DecidableEq

def isDigit (c : Char) : Bool := '0' ≤ c && c ≤ '9'

/-- /^\d{4}-\d{2}-\d{2}$/ -/
def isDay (p : String) : Bool :=
  match p.toList with
  | [a, b, c, d, '-', e, f, '-', g, h] => [a, b, c, d, e, f, g, h].all isDigit
  | _ => false

/-- The key a row counts under, "TICKER:period", with its value; none when the code skips the row. -/
def keyOf (r : Row) : Option (String × Int) :=
  let t := r.ticker.toUpper
  let p := String.ofList (r.period.toList.take 10)
  match r.value with
  | some v => if t ≠ "" && isDay p then some (t ++ ":" ++ p, v) else none
  | none => none

/-- The value the first row for key `k` in one seal holds. -/
def firstIn (s : Seal) (k : String) : Option Int :=
  match s.rows with
  | none => none
  | some rs => rs.findSome? (fun r => match keyOf r with
      | some (k', v) => if k' = k then some v else none
      | none => none)

/-- One seal against the best so far: it wins only with a strictly earlier day. -/
def step (k : String) (best : Option FirstPrint) (s : Seal) : Option FirstPrint :=
  match firstIn s k with
  | none => best
  | some v =>
    match best with
    | none => some ⟨v, s.day, s.digest⟩
    | some b => if s.day < b.day then some ⟨v, s.day, s.digest⟩ else best

/-- firstPrintFromSeals: the first print of key `k` in `seals`, in whatever order they come. -/
def firstPrint (seals : List Seal) (k : String) : Option FirstPrint := seals.foldl (step k) none

/-! ### Lemmas -/

/-- What the fold keeps comes from a seal it read, or is what it started with. -/
theorem fold_from (k : String) (seals : List Seal) (init : Option FirstPrint) (fp : FirstPrint)
    (h : seals.foldl (step k) init = some fp) :
    init = some fp ∨ ∃ s ∈ seals, s.day = fp.day ∧ s.digest = fp.digest ∧ firstIn s k = some fp.value := by
  induction seals generalizing init with
  | nil => exact Or.inl h
  | cons s rest ih =>
    simp only [List.foldl_cons] at h
    rcases ih _ h with h1 | ⟨t, ht, h2⟩
    · unfold step at h1
      cases hf : firstIn s k with
      | none => rw [hf] at h1; exact Or.inl h1
      | some v =>
        rw [hf] at h1
        cases init with
        | none =>
          simp at h1; subst h1
          exact Or.inr ⟨s, List.mem_cons_self, rfl, rfl, hf⟩
        | some b =>
          simp only at h1
          split at h1
          · simp at h1; subst h1
            exact Or.inr ⟨s, List.mem_cons_self, rfl, rfl, hf⟩
          · exact Or.inl h1
    · exact Or.inr ⟨t, List.mem_cons_of_mem _ ht, h2⟩

/-- Once the fold holds a first print, a seal can only replace it with a strictly earlier day. -/
theorem fold_day_le (k : String) (seals : List Seal) (b fp : FirstPrint)
    (h : seals.foldl (step k) (some b) = some fp) : fp = b ∨ fp.day < b.day := by
  induction seals generalizing b with
  | nil => simp at h; exact Or.inl h.symm
  | cons s rest ih =>
    simp only [List.foldl_cons] at h
    unfold step at h
    cases hf : firstIn s k with
    | none => rw [hf] at h; exact ih b h
    | some v =>
      rw [hf] at h
      simp only at h
      split at h
      · rename_i hlt
        rcases ih _ h with h1 | h1
        · subst h1; exact Or.inr hlt
        · exact Or.inr (Std.lt_trans h1 hlt)
      · exact ih b h

theorem fold_some (k : String) (seals : List Seal) (b : FirstPrint) : ∃ fp, seals.foldl (step k) (some b) = some fp := by
  induction seals generalizing b with
  | nil => exact ⟨b, rfl⟩
  | cons s rest ih =>
    simp only [List.foldl_cons]
    unfold step
    cases firstIn s k with
    | none => exact ih b
    | some v =>
      simp only
      split
      · exact ih _
      · exact ih b

/-! ### The theorems -/

/-- Every first print comes from a seal in the list: its day, its digest and its value are that seal's. -/
theorem firstPrint_sound (seals : List Seal) (k : String) (fp : FirstPrint) (h : firstPrint seals k = some fp) :
    ∃ s ∈ seals, s.day = fp.day ∧ s.digest = fp.digest ∧ firstIn s k = some fp.value := by
  rcases fold_from k seals none fp h with h1 | h1
  · exact absurd h1 (by simp)
  · exact h1

/-- From any start, the fold ends on a print no later than any seal that holds the key. -/
theorem fold_earliest (k : String) (seals : List Seal) (init : Option FirstPrint) (s : Seal) (hs : s ∈ seals)
    (v : Int) (hv : firstIn s k = some v) : ∃ fp, seals.foldl (step k) init = some fp ∧ ¬ s.day < fp.day := by
  induction seals generalizing init with
  | nil => simp at hs
  | cons x rest ih =>
    simp only [List.foldl_cons]
    rcases List.mem_cons.mp hs with rfl | hr
    · -- After this seal, the best so far is no later than it.
      have hb : ∃ b, step k init s = some b ∧ ¬ s.day < b.day := by
        unfold step
        rw [hv]
        cases init with
        | none => exact ⟨_, rfl, Std.lt_irrefl⟩
        | some b =>
          simp only
          split
          · exact ⟨_, rfl, Std.lt_irrefl⟩
          · rename_i hnlt; exact ⟨b, rfl, hnlt⟩
      obtain ⟨b, hb1, hb2⟩ := hb
      rw [hb1]
      obtain ⟨fp, hfp⟩ := fold_some k rest b
      refine ⟨fp, hfp, fun h' => ?_⟩
      rcases fold_day_le k rest b fp hfp with h1 | h1
      · subst h1; exact hb2 h'
      · exact hb2 (Std.lt_trans h' h1)
    · exact ih _ hr

/-- The first print is the earliest: no seal that holds the key has a day before the first print's. -/
theorem firstPrint_earliest (seals : List Seal) (k : String) (s : Seal) (hs : s ∈ seals) (v : Int)
    (hv : firstIn s k = some v) : ∃ fp, firstPrint seals k = some fp ∧ ¬ s.day < fp.day :=
  fold_earliest k seals none s hs v hv

/-- A later seal never replaces a first print: seals none of which is dated before the first print leave it as it is. -/
theorem later_seals_keep_first_print (seals later : List Seal) (k : String) (fp : FirstPrint)
    (h : firstPrint seals k = some fp) (hl : ∀ s ∈ later, ¬ s.day < fp.day) :
    firstPrint (seals ++ later) k = some fp := by
  unfold firstPrint at h ⊢
  rw [List.foldl_append, h]
  clear h
  induction later with
  | nil => rfl
  | cons s rest ih =>
    simp only [List.foldl_cons]
    have hs := hl s List.mem_cons_self
    have : step k (some fp) s = some fp := by
      unfold step
      cases firstIn s k with
      | none => rfl
      | some v => simp [hs]
    rw [this]
    exact ih (fun x hx => hl x (List.mem_cons_of_mem _ hx))

/-! ### Which row a first print is

The theorems above say which seal a print comes from. These say which row: `scripts/proof-mutants.mjs` showed that
without them a program that returns another ticker's value passes every proof. -/

/-- A row counts under a key exactly when it has a value, a ticker and a day, and the key is the two joined. -/
theorem keyOf_iff (r : Row) (k : String) (v : Int) :
    keyOf r = some (k, v) ↔ r.value = some v ∧ r.ticker.toUpper ≠ "" ∧
      isDay (String.ofList (r.period.toList.take 10)) = true ∧
      k = r.ticker.toUpper ++ ":" ++ String.ofList (r.period.toList.take 10) := by
  unfold keyOf
  cases hv : r.value with
  | none => simp
  | some x =>
    by_cases h1 : r.ticker.toUpper = "" <;>
      by_cases h2 : isDay (String.ofList (r.period.toList.take 10)) = true <;>
      simp [h1, h2, eq_comm, and_comm]

/-- The value read from a seal for key `k` is the value of a row of that seal under `k`. -/
theorem firstIn_row (s : Seal) (k : String) (v : Int) (h : firstIn s k = some v) :
    ∃ rs, s.rows = some rs ∧ ∃ r ∈ rs, keyOf r = some (k, v) := by
  unfold firstIn at h
  cases hr : s.rows with
  | none => simp [hr] at h
  | some rs =>
    simp only [hr] at h
    obtain ⟨r, hm, hf⟩ := List.exists_of_findSome?_eq_some h
    refine ⟨rs, rfl, r, hm, ?_⟩
    cases hk : keyOf r with
    | none => simp [hk] at hf
    | some p =>
      obtain ⟨k', v'⟩ := p
      simp only [hk] at hf
      split at hf
      · rename_i he; simp at hf; rw [he, hf]
      · simp at hf

/-- A seal with a row under `k` gives a value for `k`: no print is passed over. -/
theorem firstIn_some (s : Seal) (rs : List Row) (hs : s.rows = some rs) (r : Row) (hr : r ∈ rs) (k : String) (v : Int)
    (hk : keyOf r = some (k, v)) : (firstIn s k).isSome := by
  unfold firstIn
  rw [hs]
  simp only [List.findSome?_isSome_iff]
  exact ⟨r, hr, by simp [hk]⟩

/-- The number a venue settles on is a row for that ticker and that period, in the seal the print names. -/
theorem firstPrint_is_its_row (seals : List Seal) (k : String) (fp : FirstPrint) (h : firstPrint seals k = some fp) :
    ∃ s ∈ seals, s.day = fp.day ∧ s.digest = fp.digest ∧ ∃ rs, s.rows = some rs ∧ ∃ r ∈ rs,
      r.value = some fp.value ∧ k = r.ticker.toUpper ++ ":" ++ String.ofList (r.period.toList.take 10) := by
  obtain ⟨s, hs, h1, h2, h3⟩ := firstPrint_sound seals k fp h
  obtain ⟨rs, hrs, r, hr, hk⟩ := firstIn_row s k fp.value h3
  have := (keyOf_iff r k fp.value).mp hk
  exact ⟨s, hs, h1, h2, rs, hrs, r, hr, this.1, this.2.2.2⟩

/-- A digit is one of the ten. -/
theorem isDigit_iff (c : Char) : isDigit c = true ↔ '0' ≤ c ∧ c ≤ '9' := by simp [isDigit]

/-- A day is ten characters, digits but for a dash in the fifth and eighth places. -/
theorem isDay_iff (p : String) : isDay p = true ↔ ∃ a b c d e f g h,
    p.toList = [a, b, c, d, '-', e, f, '-', g, h] ∧ ∀ x ∈ [a, b, c, d, e, f, g, h], isDigit x = true := by
  unfold isDay
  split
  · rename_i a b c d e f g h heq
    rw [List.all_eq_true]
    constructor
    · intro hx; exact ⟨a, b, c, d, e, f, g, h, heq, hx⟩
    · rintro ⟨a', b', c', d', e', f', g', h', h1, h2⟩
      rw [heq] at h1
      simp only [List.cons.injEq, true_and, and_true] at h1
      obtain ⟨rfl, rfl, rfl, rfl, rfl, rfl, rfl, rfl⟩ := h1
      exact h2
  · rename_i hno
    constructor
    · intro h; exact absurd h (by simp)
    · rintro ⟨a, b, c, d, e, f, g, h, h1, _⟩; exact absurd h1 (hno a b c d e f g h)

/-! ### The verdict of checkSeal -/

/-- What checkSeal reads from one seal, as the code computes it. `textDigest` is sha256 of canonical_json (none when it
is not text). `rebuilt` is the text built again from its own rows with the published key order. `otsDigest` is the
digest the .ots header commits to. `otsSame` is none when the JSON carries no copy of the proof. -/
structure Reading where
  textDigest : Option String
  published : String
  kindOk : Bool
  parsedDay : Option String
  proofDay : String
  text : Option String
  rebuilt : Option String
  otsDigest : Option String
  otsSame : Option Bool
  deriving Repr, DecidableEq

/-- checkSeal passes every check, for the seal written on `day`. -/
def verdict (r : Reading) (day : String) : Bool :=
  decide (r.textDigest.isSome ∧ r.textDigest = some r.published) &&
  (r.kindOk && decide (r.parsedDay = some day) && decide (r.proofDay = day)) &&
  decide (r.rebuilt.isSome ∧ r.rebuilt = r.text) &&
  decide (r.otsDigest = some r.published) &&
  (match r.otsSame with | some b => b | none => true)

/-- A seal that passes is bound to Bitcoin through its text: the digest the .ots proof commits to is the hash of the
served text, the text is the seal for that day, and it is exactly what its own rows rebuild to. -/
theorem verdict_binds (r : Reading) (day : String) (h : verdict r day = true) :
    r.otsDigest = r.textDigest ∧ r.parsedDay = some day ∧ r.proofDay = day ∧ r.rebuilt = r.text ∧ r.text.isSome := by
  unfold verdict at h
  simp only [Bool.and_eq_true, decide_eq_true_eq] at h
  obtain ⟨⟨⟨⟨⟨_, hd⟩, ⟨⟨_, hp⟩, hpd⟩⟩, ⟨hrs, hr⟩⟩, ho⟩, _⟩ := h
  refine ⟨ho.trans hd.symm, hp, hpd, hr, ?_⟩
  rw [← hr]; exact hrs

/-- The verdict in full: it passes exactly when all five checks do. A seal with no copy of its proof in the JSON passes the
fifth. -/
theorem verdict_iff (r : Reading) (day : String) : verdict r day = true ↔
    (r.textDigest = some r.published) ∧ (r.kindOk = true ∧ r.parsedDay = some day ∧ r.proofDay = day) ∧
    (r.rebuilt.isSome ∧ r.rebuilt = r.text) ∧ r.otsDigest = some r.published ∧ r.otsSame ≠ some false := by
  unfold verdict
  cases h : r.otsSame with
  | none => simp [and_assoc]; intro h1; simp [h1]
  | some b => cases b <;> simp [and_assoc]; intro h1; simp [h1]

end Seal
