# Test a rule learned from other publishers

Can other cities tell you when to give extra weight to the same day of the week? This recipe starts with a case where that advice made the forecast worse. It uses two static public files. No account or model download is needed.

```sh
npx tsx cookbook/transfer-forecast/replay.ts
```

The default run reads the [Labs decision file](https://labs.tickerz.com/transfer.json) and the [MVP history](https://tickerz.com/rules/mvp/history.json). It checks both SHA-256 hashes. The history is a typeshi research count. Read the [counting rule](https://tickerz.com/rules/mvp/rule.shi) and [method](https://labs.tickerz.com/methods#transfer).

## Bring your own daily counts

Save a JSON object with a `publisher` HTTPS URL and a `points` array of `["YYYY-MM-DD", count]` pairs. Use the publisher's original portal hostname so its own results are excluded. A new hostname gets the vote across all training portals. Use one row per reported date in increasing order. This particular test accepts positive whole counts up to 50,000. Skip missing dates. A series with real zeros needs a different test.

```sh
npx tsx cookbook/transfer-forecast/replay.ts my-counts.json
# With a saved copy of the decision file, this runs entirely offline after npm ci.
node --import tsx cookbook/transfer-forecast/replay.ts my-counts.json transfer.json
```

Only the decision file is fetched when you supply a local history. The publisher URL identifies which portal to exclude. The script never visits it. The output includes the two file hashes. A null `matched` means the file differs from every history in the original study.

## Read the result

June through August 2026 supplied the votes. September through November is the test period. Include earlier observations for context. Each eligible forecast uses counts at least seven days old. It needs 28 earlier counts and at least four observations on the same day of the week.

- `base` uses the last 28 counts. `alwaysBlend` averages their quantiles with those of up to eight matching weekdays.
- `transfer` follows the vote of other portals. Each portal gets one vote. Weekdays and weekends have separate votes.
- Lower scores are better. Divide each total by `60 * n` to get mean pinball loss across the 10th, 50th and 90th percentiles. A negative `reductionPercent` means the borrowed rule did worse. A zero baseline leaves the percentage undefined.

Compare the results in [Reality Gym](https://tickerz.com/gym#transfer). The history can include revisions. This replay cannot establish how a live forecast would have scored against the first published count.
