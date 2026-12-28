# Check historical readings offline

Run from the repository root on Node 26 after `npm ci`.

```sh
node --import tsx test/replay.test.ts
node --import tsx scripts/replay.ts /path/to/snapshot > periods.jsonl
```

The test uses public fixtures already in the repository. The second command takes your own snapshot directory. It writes one result per period to standard output and a summary to standard error. It needs no key or network access.

## Snapshot format

* scope.json has two UTC times, as_of for signed reports and history_at for the history read. The rules object maps each ticker to the corresponding hash from the [signer file](https://tickerz.com/.well-known/tickerz-signer.json). The flags object maps affected provisional hashes to late or disputed. Read late/, disputes/ and outcomes/ at the snapshot date. A late outcome takes precedence over the original dispute.
* history.jsonl holds one JSON array per line. Prepend the ticker to each row in [public input history](https://tickerz.com/api/virgil/inputs). The columns are ticker, period, latest value, first proof value and proof day. Keep a missing proof null.
* reports.jsonl holds one complete signed envelope per line. Include both the provisional and the final it led to. Save the reports as they arrive. An endpoint serving only the newest version cannot reconstruct an earlier one.

## Reading the result

The program checks the publisher signature, any second signature and the authorized recount signature on each final's provisional hash. It requires the same period, rule and value and at least a day between reports. It compares every signed value to the first proof at the report's precision. Later revisions stay visible. A missing report stays in the denominator.

A match checks agreement with the supplied snapshot. It does not independently verify the proof column, the coverage of the snapshot or the underlying sources. A record-only, late, disputed, corrected or earlier-rule reading needs separate review. A verified final means the archived signatures and pinned rule passed the checks here. Live holds, venue terms and packet availability must still be checked before use.
