# The recount, the mirror, the seal and settlement, proved in Lean

Eight files state rules this repo relies on in Lean 4 and prove them. They use only Lean's core library, no Mathlib.

- `Recount.lean`: the $MINTS day count and the co-sign rule.
- `Mirror.lean`: the mirror's rule that the record only grows.
- `Seal.lean`: the first print a venue settles on, and what a passing seal check means.
- `Settle.lean`: what a yes or no question on a signed number pays, and that a paid answer never changes.
- `Together.lean`: the same when several recount keys each have to give the answer.
- `Keys.lean`: the same when a signing key is lost or stolen.
- `Final.lean`: which final reports the recount signs, one a period.
- `Ranges.lean`: what a market whose outcomes are ranges of a number pays, with exactly one winner.

## The $MINTS recount

`Recount.lean` models three pieces of code:

- `countSolanaDay` in `oracle/src/lib/oracle/recount.ts`. It reads the chain newest first, 1,000 signatures a page, and stops after 400 pages. With `whole`, the read the public recount uses, it gives a count only when the rows show the entire day was read.
- `tallySigs` in `oracle/src/lib/indices/fetchers.ts`. It counts signatures with `err` null and stops at the first one older than the day.
- `recountAndCosign` in `oracle/src/lib/oracle/cosign.ts`. It co-signs only when the recount equals the signed value. Another count is a dispute in time and a late recount past the limit (`late.ts`).

### What is proved

The rule: a signature counts for a UTC day when `err` is null and its block time falls in the day. `spec` is that count over the whole chain.

| Theorem | Says |
|---|---|
| `countPaged_sound` | For any page size and page cap, the paged count is either the page-cap error or exactly `spec`. |
| `countPaged_complete` | With pages of at least one signature and more pages allowed than there are signatures, the count does not stop at the cap. |
| `countPaged_correct` | Together: the paged count equals `spec`. |
| `wholePages_refines` | A count from the whole-day read is the count the plain read gives. |
| `wholePages_passed_start` | A count from the whole-day read passed a signature older than the day's start. |
| `countWhole_sound` | A count from the whole-day read is exactly `spec`, from a read that began at or after the day's end and passed its start. A read that begins inside the day, or whose history ends inside it, gives no count. |
| `countWhole_complete` | The whole-day read answers: when it begins at or after the day's end and the chain goes back past the day's start, it gives `spec`. |
| `cosign_iff` | The co-signer co-signs if and only if the recount equals the signed value, in time or late. |
| `late_never_disputes` | A recount past its limit never files a dispute about a number it counted. |
| `in_time_other_count_disputes` | In time, any other count is a dispute, as before. |
| `late_iff` | A late recount is written only past the limit, and only for a count that differs from the signed value. |
| `judgeAgain_iff` | When the publisher's key is replaced, the recount signs a number again if and only if it counts the signed value, or the report is on the reviewed list and the recount's own good signature on the old one is on file. |
| `report_signed_iff` | The recount signs a provisional report if and only if it is the published rule applied to its period, and the count gave exactly the signed value or it is a number the recount already signed, signed again under a new key. An equal count alone is not enough. |
| `refused_whatever_the_count` | A report refused for its rule is refused whatever the source says, so the source is not read. |
| `judgeAgain_unlisted` | A report that is not on the list is judged as before. |
| `listed_keeps_its_age` | A number signed again is as old as its first signature, so a source that has changed since then is no dispute. |
| `no_limit_is_never_late` | A source that does not change, such as a finished day on a chain, is never read late. |
| `signed_was_counted` | However many times the key is replaced, a signed number is one the recount once counted at exactly that value. |
| `cosigned_value_is_count` | A co-signed $MINTS value is the rule's count of the chain. |
| `cosigned_whole_value_is_count` | The same for a value counted by the whole-day read. |

All but `cosign_iff`, the three late recount theorems, the five about signing again and the two `wholePages` theorems assume the chain answers newest first: a signature with a block time is never older than one after it. That is the order `getSignaturesForAddress` returns. The proofs do not cover the RPC itself. They assume each page is the next `limit` signatures after the `before` cursor.

### How the proof is tied to the code

The theorems are about the Lean model. `scripts/lean-differential.ts` checks that the model and the TypeScript give the same answer. It builds chains from a fixed seed: signatures that failed, have no block time, or fall on either side of the day. Chains run up to 3.5 pages long, and one case in five has a page cap of 1 to 3 pages. Each chain goes to the real `countSolanaDay` through a fake RPC, and to the model's executable. Both must give the same count, or both must stop at the cap. Each chain runs a second time through the whole-day read, where both must also refuse the same way: `start_not_after_day_end` or `history_ends_inside_day`.

The co-sign rule is compared too. `recountAndCosign` gets real signed reports, some signed again under a new key, with the list, the recount's file or its signature right or wrong, some under another unit, rule or period start, and a made-up answer from the source. The model must reach the same outcome.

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

## The seal

`Seal.lean` models two functions in `src/seal.ts`.

`firstPrintFromSeals` gives the first print of a ticker and period: the value from the earliest seal that holds it. A venue settles on that number. The code sorts the seals by day and keeps the first row it meets for each key. The model keeps, seal by seal, the one with the earliest day, and on a tie the one that came first. A stable sort picks the same seal.

| Theorem | Says |
|---|---|
| `firstPrint_sound` | A first print comes from a seal in the list: its value, day and digest are that seal's. |
| `firstPrint_earliest` | No seal that holds the key has a day before the first print's. |
| `later_seals_keep_first_print` | Adding seals none of which is dated before the first print leaves the first print as it is. A later revision never replaces it. |
| `firstPrint_is_its_row` | The value is a row for that ticker and that period, in the seal the print names. |
| `firstIn_some` | A seal with a row for the ticker and period gives a value: no print is passed over. |
| `verdict_iff` | `checkSeal` passes exactly when all five checks do. |
| `verdict_binds` | When `checkSeal` passes, the digest the `.ots` proof commits to is the hash of the served text. The text is also the seal for that day, and exactly what its own rows rebuild to. |

The model does not cover SHA-256, `JSON.parse`, `canonicalSealJson` or the `.ots` header reader. For the verdict, the test runs them and passes their results to the model, which checks how `checkSeal` combines them. The path from the digest to a Bitcoin block is what `ots verify` checks, outside this repo.

`scripts/lean-differential.ts` ties the model to the code in two ways.

- **First prints:** sets of up to five seals in any order, some sharing a day, some unreadable. Some rows are skipped: an empty ticker, a period that is not a day, or a null or non-numeric value. Each set goes to the real `firstPrintFromSeals` and to the model.
- **Verdicts:** the two real seals in `test/fixtures` are changed in 14 ways a served seal can be wrong. A changed text is stamped again, so that only the check meant for it can catch it. Each case goes to the real `checkSeal` and to the model.

Removing the sort by day, or letting a later seal overwrite a first print, makes the test fail. So does turning off any one of the five checks in `checkSeal`.

## Settlement

`Settle.lean` models `evm/settle.ts`: which signed reports are kept, when one counts as recounted, and what a question pays. The contracts in `evm/src` (`check` and `carry` in `TickerzNumbers`, `answer` in `TickerzResolver`) follow the same rule.

| Theorem | Says |
|---|---|
| `paid_never_changes` | Once a question pays yes, no or void, reports that come from that moment on never change what it pays, nor the report behind a yes or a no. |
| `always_answered` | Once its deadline has passed, and the wait of any number that came before it, a question is never open. |
| `paid_means` | A yes or a no comes from one final report about the question's own number, rule and period. It came with the recount's signature on it before the deadline and has had its wait. It may settle a market, has the question's decimals and was signed once the period was over. Yes is a value above the line. No is a value at the line or below it. |
| `only_the_number_the_recount_signed_pays` | When the recount signed one final report about the question's number, rule and period, no other report decides the question, whatever else was signed with the publisher's key. |
| `only_a_correction_of_it_stops_it` | A final report the recount signed that came before the deadline and fits the question pays a yes above the line and a no at or below it once its wait is over. That holds whatever came before and after it, false reports under the publisher's key included. Two things are assumed: the recount signed no other report about that number, rule and period before, and no correction of this one comes until then. |
| `corrected_in_time_never_pays` | When the final report is the last one kept for the question, and a correction of it comes before its recount or before its wait is over, that report never decides the question, whatever comes later. It assumes no two reports share a hash. |
| `a_recounted_number_corrected_in_time_is_void` | When that report had its recount, the question then pays neither a yes nor a no. |
| `one_recounted` | A number, rule and period takes one recounted final report. Only corrections come after it, and none has a recount. |
| `check_when` | A report that is kept was signed by the time it came, and once its period had begun. |
| `Cases.*` | What twenty three ordinary questions pay, checked by Lean itself: a correction in time, a recount that comes later, a report sent again, a second final report under the publisher's key. |

The wait is a day on the contracts. The theorems hold for any wait, and `corrected_in_time_never_pays` and the one after it ask that it is never zero, so `Keys.lean` can use them with its own.

What the proofs leave out:

- What a stolen publisher's key can still do. It can sign a correction within the day, which makes a waiting question void: the recount does not sign corrections.
- The signatures, SHA-256 and the reading of a report or a question. The tests in `evm/test` cover them.
- The reason, the list of refused reports and the moment that `settle.ts` prints beside the answer. After a void, the reason can still change when a report comes late. The void does not.
- When a report came. The model reads reports in the order they came, as a chain does. `npm run settle` goes by the time each one was signed, so a report missing from its file can change its answer.

`scripts/lean-differential.ts` puts questions and signed reports made at random through `settle.ts` and through the model, and compares the answers and how many reports each refuses. `evm/test/settle.test.ts` puts questions made the same way through `settle.ts` and through the compiled contracts. So the contracts are tied to the proved rule by two tests, with `settle.ts` in the middle. They are not proved themselves. `solana/test/settle.test.ts` holds the Solana program to `settle.ts` in the same way.

## Settlement by several recount keys

`Together.lean` models `evm/recounts.ts`: when one key's signatures on file count (`seenBy`), and what a question pays when `npm run settle` is given several recount keys (`settleAll`). `Settle.lean` decides for each key.

| Theorem | Says |
|---|---|
| `paid_means` | A yes or a no means every key signed a final report about the question's own number, rule and period. Each file gives a time before the deadline, the wait since then is over, and each report gives that answer. |
| `paid_iff`, `void_iff`, `open_iff`, `none_iff` | It pays yes when every key says yes, and no when every key says no. It is void when one key says void, or when two say the opposite. It is open when it is not void and a key is open. Without a key there is no answer. |
| `report_iff` | It names a report only when every key decided on that report. |
| `paid_never_changes`, `always_answered` | What `Settle.lean` proves for one key holds for all of them together. |
| `another_key_only_withholds`, `one_key`, `order_changes_nothing` | One more key never makes a yes or a no that the others did not give. One key gives its own answer, however often it is named. The order of the keys does not matter. |
| `seen_iff`, `carried_iff` | A signature counts from the later of the time in its file and the time its report came. One that only came inside a report does not count. |
| `Cases.*` | What ten ordinary questions pay, checked by Lean itself. |

The proofs take the time in a file as given: it is the word of whoever wrote it. They leave out one rule of `seenBy`: the signature of Tickerz's own recount counts from the report's date when it came inside the report and no file is there. `evm/test/recounts.test.ts` puts two keys and two sets of contracts side by side.

`scripts/lean-differential.ts` writes files for up to three keys, made at random, and puts each question through `settleAll` and through the model.

## Settlement when the keys change

`Keys.lean` models `settleUnder` in `src/keysetSettle.ts`: the [key lists](../KEYS.md) one after the other, each with the reports that count under it. `Settle.lean` decides inside each one, with a wait of three days from the recount or from the moment the list came, whichever is later.

| Theorem | Says |
|---|---|
| `a_later_list_changes_nothing` | Once a question pays under one list, no list that comes later changes it. |
| `later_reports_change_nothing` | Nor does any report that comes later under the same list, nor the lists after that. |
| `paid_means` | A yes or a no comes from one list and one final report that counts under it. The recount signed it before the deadline. It had three days, and three days since the list came, before that list ended. |
| `always_answered` | A list that is in force for three days, up to three days past the deadline or longer, leaves no question open. |
| `always_waits` | The wait is never zero, so the theorems on corrections in `Settle.lean` hold here too. |
| `Cases.*` | What seven ordinary questions pay: a new list that starts the wait again, a number that a list takes away, one that was paid before that. |

The proofs start after the keys. Which signatures of a closed key count, the order of the log's files, a correction logged before its number, Bitcoin and whether the log is fresh are in `src/keyset.ts` and tested there. `scripts/lean-differential.ts` puts every case of `test/fixtures/keyset-cases.json`, and lists, logs and reports made at random, through `settleUnder` and through the model.

## The recount's signature on a final report

`Final.lean` models `cosignFinal` in `oracle/src/lib/oracle/cosign.ts`, the run that uses it (`signFinals` in `oracle/scripts/cosign.ts`) and the choice of which owed reports a run asks for (`turn` in `oracle/src/lib/oracle/turn.ts`).

| Theorem | Says |
|---|---|
| `signed_iff` | The recount signs a final report when twelve things hold, and only then. Among them: it counted the number itself, has no dispute on file, and the dispute time was over when the report was signed. |
| `one_a_period` | It signs at most one final report a period, however many of them the publisher's key signs. |
| `given_was_judged` | Every signature it gave is on a report that passed in the run that read it. |
| `given_stays`, `signed_later` | A signature stays once given, and a report it would sign now it would also sign later. |
| `each_gets_its_turn`, `asked_iff` | A run asks for the newest owed reports and for the older ones whose day it is. A report on the list for a week of daily runs is asked for in one of them, whatever else joins or leaves the list. |
| `window_is` | A number can be disputed for a day, or two hours when it is hourly. |

The model is told whether the signatures, the hashes and the published rule check out. `oracle/` checks those. It knows nothing of time running out: the job stops asking after five minutes, the newest first, and the older ones in another order each day. It also takes the files in `finals/` as the record of what was signed: a file someone removes is not seen.

`scripts/lean-differential.ts` runs the real job twice a case, on a folder with up to four counted numbers. Each has one thing wrong or nothing, and some share a period. The answers and the signatures must be the model's, and the cases must reach every reason to refuse.

## A market of ranges

`Ranges.lean` models `initializeReporterModule` and `resultOf` in `evm/src/TickerzReporter.sol`, the reporter for Polymarket's Protocol V2 ([evm/README.md](../evm/README.md)). Lines cut the number into ranges. A market's slots are its outcomes, and it can have more of them than ranges.

| Theorem | What it says |
|---|---|
| `opens_iff` | A market is taken only when its lines run upward and its slots fit its ranges. |
| `the_number_is_in_the_winner` | The number is above every line under the winning range, and at or below every line over it. |
| `exactly_one_range_wins` | When ranges resolve one by one, the winner is one of the market's slots and pays the whole stake. Every other slot pays nothing, a spare one too. |
| `at_once_names_the_winner` | When ranges resolve at once, the market is told the same winner. |
| `yes_above_the_line` | A yes or no market pays yes when the number is above the line. |
| `void_names_no_winner` | A void yes or no market pays both sides half. A void market with ranges is refused. |
| `past_the_slots_is_refused` | Only a condition past both the ranges and the slots is refused as missing. |

The model is given the signed number and whether the question is void: `Settle.lean` covers both. The model (`scripts/lean-differential.ts`) and the contract (`evm/test/reporter.test.ts`) are each checked against `evm/test/fixtures/ranges.json`.

## Run it

Lean 4.37.0 (`lean-toolchain`):

```
cd lean && lake build                                # checks every proof, builds the model
lake env lean Axioms.lean                            # every theorem rests only on propext, Classical.choice, Quot.sound
cd .. && node --import tsx scripts/lean-differential.ts 1000
```

`.github/workflows/lean.yml` runs all three on every pull request that changes these files or the code they model, `scripts/mirror.ts` and `src/seal.ts` included.

## Do the proofs notice a wrong program?

A checked proof says a theorem follows from its definitions. It does not say the theorem pins the program down. `scripts/proof-mutants.mjs` tests that: it makes one small mistake in a definition, such as `<` for `≤`, leaves every theorem as it is, and runs Lean.

If Lean still accepts the file, the theorems hold for the wrong program too. That is certain. If a proof breaks, it is weaker evidence, because the proof may only be brittle.

```
node scripts/proof-mutants.mjs lean/Seal.lean lean/Mirror.lean lean/Recount.lean lean/Settle.lean lean/Keys.lean lean/Final.lean lean/Together.lean lean/Ranges.lean
```

On Dec 24 2026, 14 of 60 wrong programs got through. In `Seal.lean`, changing `k' = k` to `k' ≠ k` returned another ticker's value, and all four theorems still held. A mirror that refused every file and a recount that never answered also passed, because a program that never speaks is never wrong. The theorems added that day leave one, which changes no count (`mutants.json`).
