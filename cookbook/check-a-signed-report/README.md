# Check a signed report

Rebuild a signed Tickerz report's canonical JSON, hash it, and verify the publisher's Ed25519 signature and the public recount's co-signature. Only `node:crypto`, two requests, no key. The keys come from https://tickerz.com/.well-known/tickerz-signer.json, not from this file.

```
npm ci
npx tsx cookbook/check-a-signed-report/check-report.ts LAYOFFS
npx tsx cookbook/check-a-signed-report/check-report.ts JOBS 2026-10-01
```

Run on Dec 4 2026:

```
$LAYOFFS 2026-11-21, final: 213,445 claims
  hash       matches sha256 of the canonical JSON (d10fc7870cd8d6bd...)
  publisher  signature valid (HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE)
  recount    co-signed by 7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3
```

What it checks:

1. `sha256(canonical JSON of report)` equals `hash`. Canonical JSON: keys sorted at every depth, no whitespace, integers only.
2. `signature` is the publisher key's Ed25519 signature over the ASCII bytes `tickerz-report-v1:` followed by the 32 hash bytes.
3. Each co-signature is a listed recount key's signature over `tickerz-cosign-v1:` followed by the provisional report's hash (`finalizes` on a final report).

It does not count the period again. For that, `npm run recount -- LAYOFFS` reads the source itself. The same report over MCP: the `get_report` tool.

Which tickers have signed reports: the oracle covers the ones listed under "The oracle" in https://tickerz.com/llms.txt; any other ticker answers 404 `no_report`.

## Check a table or chart offline

Pass one normalized observation on stdin and the saved response of
`GET /api/indices/jobs/receipt?period=2026-11-01` as a file. This example reads no screen and makes no request.

```sh
echo '{"source":"CES0000000001","views":{"table":["JOBS","2026-11-01","jobs","-6000","first"]}}' |
  node --import tsx cookbook/check-a-signed-report/context.ts pi-roam/test/jobs-receipt.json
```

Each view (table, chart or accessibility) gives the ticker, month start, unit, exact decimal text and vintage.
Include every visible view. Use null for an unreadable view. Missing, unreadable or conflicting evidence cannot pass.
The caller supplies the source field and maps the label to a ticker. Do not guess when the label is ambiguous.

- JOBS means the monthly change in BLS series CES0000000001, in jobs. Convert thousands to jobs before comparing.
- TARIFF means Treasury `mts_table_4.current_month_gross_rcpt_amt` for Customs Duties, in USD with two decimals.
  Refunds and net receipts are different measures.

Use `signed` for a final signed report. Only JOBS for October and November 2026 also supports `first`.
Those two checks use the matching unrevised rows in the Nov 7 and Dec 5 local seals.
The example checks the signed rule and source read against the requested field. It trusts the local mirror
for those release dates. It does not prove a page's origin, check Bitcoin or verify the source response itself.

The JSON line gives the signed value and report, rule and source snapshot hashes when compared.
Repeat with the same files to check it. Exit 0 means match, 1 means mismatch or refusal, 2 means an input or evidence could not be read.
