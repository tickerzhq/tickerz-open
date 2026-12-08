# Check claimed numbers with the TypeScript client

Check numbers someone claimed, in a post, a dashboard or a contract draft, against what Tickerz recorded. The recipe uses the typed client in [cli/node](../../cli/node) (`new Tickerz()`, `checkNumber`), one request per claim, no key. It exits 3 when any claim does not match, so a script or a CI job can gate on it.

```
npm ci
npx tsx cookbook/typescript-sdk/check-claims.ts MINTS=43458 JOBS=64k MINTS=50000
npx tsx cookbook/typescript-sdk/check-claims.ts JOBS=64k@2026-11-01
```

Run on Dec 8 2026:

```
$MINTS 43458: match, recorded 43458 for 2026-12-07
$JOBS 64k: no_match, recorded -6000 for 2026-11-01
$MINTS 50000: no_match, recorded 43458 for 2026-12-07
```

Exit code 3. Without a period, a claim is checked against the newest period. `match_rounded` means the claim matches only once the recorded number is rounded.

In your own project, install the client from this repo (see [cli/node](../../cli/node)) and import `Tickerz` from `tickerz`. Every route in https://tickerz.com/openapi.json is a typed method on it; the same client in Python is in [cli/python](../../cli/python).
