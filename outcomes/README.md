# outcomes/

Tickerz's written answer to each dispute in [`disputes/`](../disputes), one file per report hash. Each names the signed number, the recount's number, both times, the outcome and the evidence.

| Outcome | Meaning |
|---|---|
| `late` | The recount ran past its limit, 6 hours after signing. Its number may be the source's later state. |
| `source_revised` | The recount ran in time and the publisher changed the period between the two reads. |
| `recount_error` | The recount was wrong. |
| `upheld` | The signed number was wrong. |

`revision` says how far the record shows that the source held the signed number at signing: `shown` from the publisher's own record, `supported` by the daily proofs, or `not_shown`.

No outcome makes a report final, and no signed report or dispute file is changed or removed. The files are copied from Tickerz's production repository, like `oracle/`, so the site and this folder say the same thing. `test/outcomes.test.ts` fails when a dispute more than 7 days old has no outcome here, or when an outcome does not repeat its dispute file.
