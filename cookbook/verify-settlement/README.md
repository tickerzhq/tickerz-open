# Check a threshold offline

Verify an answer with the question you wrote, both signed reports and a separate copy of the trusted keys. No API key or wallet is required. Run from the repo root after `npm ci`.

## Save the terms

[Browse the index directory](https://tickerz.com/api/indices/build). Choose an eligible index and review its rule and licensing. Save the ticker, period, exact decimal threshold, current rule hash and a trusted copy of the [signer file](https://tickerz.com/.well-known/tickerz-signer.json) before listing. A preview hash cannot resolve a question. Never take the expected terms or trusted keys from a result someone sends you.

To replay a historical example, use the [November 2026 jobs report](https://tickerz.com/api/indices/jobs/report?period=2026-11-01). The example threshold equals the signed reading. Save the response and verify it locally.

```sh
curl -fsS https://tickerz.com/.well-known/tickerz-signer.json -o signer.json
rule=fa58c024b1fe9b6d85f9784ebbed8c4574c203a4940306369de01a56e54038b3
curl -fsS "https://tickerz.com/api/indices/jobs/build?period=2026-11-01&above=-6000&rule=$rule" -o proof.json &&
  npx tsx cookbook/verify-settlement/check.ts proof.json signer.json JOBS 2026-11-01 -6000 "$rule"
```

## Read the result

Only a successful check prints `yes` or `no`. Equal counts as `no`. A nonzero exit or an unavailable response means hold. A week is keyed by its last day. For a week ending on a day other than Saturday, append its weekday number in UTC, with Sunday as 0.

The [verifier](../../src/verify-settlement.ts) checks both publisher signatures, an independent signature on the provisional report, the challenge window, the exact change permitted at finalization and the pinned rule. It compares scaled integers and checks the answer. The signatures cover the two reports. The question and the comparison are checked locally.

A saved file cannot reveal a later correction, hold or key change. Check the current record and any disputes before relying on a result. A correction requires review. This command never sends an order or transfers funds.
