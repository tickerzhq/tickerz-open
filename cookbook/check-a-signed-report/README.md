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
