---
name: verify-a-tickerz-number
description: Check a Tickerz number without trusting Tickerz. Use when someone asks whether a Tickerz print is real, unchanged or final, wants to verify a signed report's Ed25519 signature and the public recount's co-signature, wants the Bitcoin (OpenTimestamps) proof of a day or the EAS attestation on Base, or wants to recount a print from its public source.
---

# Verify a Tickerz number

Report the value, the signature, the recount and the time proof separately. Each answers a different question.

## Read the verification fields first

Use MCP `number` with `question` for a reading. Use MCP `check_number` with `claim` as text, `ticker` or `question`, and the requested `period` for a comparison. Check the period returned. A match only establishes agreement at the stated precision.

- `verification.period_complete` means counting finished when true. Check `verification.report_final` separately for a signed final or corrected report.
- If `verification.disputed` is true, cite `verification.dispute_url` and stop any settlement. A null or missing flag means unknown. Check the recount below.
- `verification.settlement_eligible` applies to the signed report under its rule. Only true indicates eligibility. If the field is absent, verify the report, rule and recount directly.

## 1. Find the exact report

- MCP `list_feeds` gives current coverage, including `recounted_in_public` and `settleable`. If `halted` is true the feed could not be read. A missing Solana account says nothing about whether a report exists.
- Use MCP `get_report` with `ticker` and `period` (`YYYY-MM-DD`, a month as `YYYY-MM-01`), or `GET https://tickerz.com/api/v1/indices/{ticker}/report?period=...`. A `no_report` response means no report was found for this request. Include `held` if given. A `halted` response means the read failed.
- Check `report.ticker` and `report.period`. Divide the signed integer `report.value` by 10 raised to `report.decimals`. Use the report's unit.
- Check it against the keys in https://tickerz.com/.well-known/tickerz-signer.json, never against keys you remember:
  1. `sha256(canonical JSON of report)` equals `hash`. Canonical JSON: keys sorted at every depth, no whitespace, integers only.
  2. `signature.by` is `publisher.address`, and the signature is Ed25519 over ASCII `tickerz-report-v1:` followed by the 32 hash bytes. The address is the raw public key in base58.
  3. A co-signature by a key in `cosigners.addresses` covers `tickerz-cosign-v1:` followed by the 32 bytes of `report.finalizes` if present, otherwise `hash`.
  4. If `signature_pq` is present, also check its ML-DSA-65 signature. The public `verifyEnvelope` in `oracle/src/lib/oracle/report.ts` checks both publisher signatures and lists verified co-signers.
- The Ed25519 example in https://github.com/tickerzhq/tickerz-open runs with `npx tsx cookbook/check-a-signed-report/check-report.ts TICKER YYYY-MM-DD`.
- MCP `get_receipt` with `ticker` and optional `period` gives the signed report, the rule hash, and the daily seal and first recorded number when they exist. `checked` is Tickerz's own verdict. Run the `verify` steps before calling the number verified.

## 2. Check the recount

Use MCP `signed_numbers` with `ticker` and optional `limit`. It covers recent reports. Match the ticker, period and `report_hash` to the envelope's `hash`. If the row is missing, say the recount is unknown. Never borrow the latest status for an older report.

- `report.status` can stay `provisional` while `recount_status` is `signed`, `recounted`, `disputed` or `late`. Report any dispute and link `dispute_url`. `late` means the recount read the source more than 6 hours after signing and got another count: say so, give `dispute_outcome.summary` when it is there, and do not call it a dispute. Keep the published and recounted values separate. A disputed report or one recounted late cannot settle.
- A co-signature or an elapsed dispute window alone cannot make a report final. Look for a signed `final` report or the standing `corrected` report. Check its co-signature and follow `finalizes` or `corrects` to the report it replaces. Settlement also requires `report.settleable` under the applicable rule.
- Where public recounting applies, run `npm run recount -- TICKER YYYY-MM-DD` in tickerz-open. Report a failed source read separately from a different count. A report signed from the record alone (`agreement: "record"`) has no public recount.

## 3. Check the day's proof on Bitcoin and Base

- `GET https://tickerz.com/api/v1/indices/proof?day=YYYY-MM-DD` gives `canonical_json`, `digest_sha256` and the proof; add `&format=ots` for the `.ots` file. Check `sha256(canonical_json) == digest_sha256`, then `ots verify` (OpenTimestamps client) or https://opentimestamps.org. In tickerz-open: `npm run verify -- YYYY-MM-DD`.
- Use MCP `verify_close` with `day` for the Close and its proofs. Match the ticker and period in the proof, since the stamp date can differ from the period. MCP `get_index` gives `proof.covers_period`, `proof.stamped_on` and `proof.status` (`on_chain`, `awaiting_bitcoin`, `none`).
- EAS on Base: `GET https://tickerz.com/api/v1/indices/close` gives `attestation.uid`. Read it with `getAttestation(uid)` on EAS at `0x4200000000000000000000000000000000000021`; its schema (from the schema registry at `0x4200000000000000000000000000000000000020`) holds the proof's digest and the Close's rows. Not revocable. Runnable: `npx tsx cookbook/verify-a-day/verify-day.ts`.

## How to report it

Lead with the number, its unit and its period. Give each check a line and say whether it passed, failed, was unavailable or did not apply. Never call a number verified when a step was skipped.
