# The recount and the mirror, proved in Lean

Two files state rules this repo relies on in Lean 4 and prove them. They use only Lean's core library, no Mathlib.

- `Recount.lean`: the $MINTS day count and the co-sign rule.
- `Mirror.lean`: the mirror's rule that the record only grows.

## The $MINTS recount

`Recount.lean` models three pieces of code:

- `countSolanaDay` in `oracle/src/lib/oracle/recount.ts`. It reads the chain newest first, 1,000 signatures a page, and stops after 400 pages.
- `tallySigs` in `oracle/src/lib/indices/fetchers.ts`. It counts signatures with `err` null and stops at the first one older than the day.
- `recountAndCosign` in `oracle/src/lib/oracle/cosign.ts`. It co-signs only when the recount equals the signed value.

### What is proved

The rule: a signature counts for a UTC day when `err` is null and its block time falls in the day. `spec` is that count over the whole chain.

| Theorem | Says |
|---|---|
| `countPaged_sound` | For any page size and page cap, the paged count is either the page-cap error or exactly `spec`. |
| `countPaged_complete` | With pages of at least one signature and more pages allowed than there are signatures, the count does not stop at the cap. |
| `countPaged_correct` | Together: the paged count equals `spec`. |
| `cosign_iff` | The co-signer co-signs if and only if the recount equals the signed value. |
| `cosigned_value_is_count` | A co-signed $MINTS value is the rule's count of the chain. |

All five assume the chain answers newest first: a signature with a block time is never older than one after it. That is the order `getSignaturesForAddress` returns. The proofs do not cover the RPC itself. They assume each page is the next `limit` signatures after the `before` cursor.

### How the proof is tied to the code

The theorems are about the Lean model. `scripts/lean-differential.ts` checks that the model and the TypeScript give the same answer. It builds chains from a fixed seed: signatures that failed, have no block time, or fall on either side of the day. Chains run up to 3.5 pages long, and one case in five has a page cap of 1 to 3 pages. Each chain goes to the real `countSolanaDay` through a fake RPC, and to the model's executable. Both must give the same count, or both must stop at the cap.

Changing the TypeScript to stop at the day's first second (`<=` instead of `<`) makes the test fail on seed 260.

## The mirror

`Mirror.lean` models `check`, `agedOut` and `planPrints` in `scripts/mirror.ts` for one index. The run writes nothing when any index has a problem, because `planMirror` throws before it writes. So one index is enough.

A row is a period, its value, its first print (`settlement_value`, empty before the first print) and whether the value is a revision.

| Theorem | Says |
|---|---|
| `record_grows` | When the mirror writes, every period held here is in the written file. Its first print is unchanged, and its value is unchanged unless the new value is marked as a revision. |
| `changed_first_print_fails` | A period held here with a first print, whose row in the download has a different first print, means nothing is written. |
| `missing_period_fails` | A period held here and inside the download's range, but missing from the download, means nothing is written. |
| `empty_download_fails` | Once a file is here, an empty download means nothing is written. |

The model does not cover two things. One is the $MINTS rule that new periods wait for a settlement value and a proof day. The other is the one documented Dec 8 $MINTS line. `test/mirror.test.ts` checks both. The model says a period has aged out when it is older than every period in the download. The code compares it with the oldest period instead, which is the same thing. Periods are compared as strings. Lean and JavaScript order ASCII strings the same way, and every period is an ASCII date.

`scripts/lean-differential.ts` ties the model to the code. From a fixed seed, it builds a held file and a download that moves the window on. The download can bring first prints, revisions, changed first prints, missing or repeated periods, an empty download, or no file held yet. Each case goes to the real `planPrints` and to the model's executable, and both must skip, fail, or write the same rows. Turning off the first-print check in `check` makes the test fail on seed 32.

## Run it

Lean 4.37.0 (`lean-toolchain`):

```
cd lean && lake build                                # checks every proof, builds the model
lake env lean Axioms.lean                            # every theorem rests only on propext, Classical.choice, Quot.sound
cd .. && node --import tsx scripts/lean-differential.ts 1000
```

`.github/workflows/lean.yml` runs all three on every pull request that changes these files or the code they model, `scripts/mirror.ts` included.
