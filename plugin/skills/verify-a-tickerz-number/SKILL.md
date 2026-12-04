---
name: verify-a-tickerz-number
description: Check a Tickerz number without trusting Tickerz. Use when someone asks whether a Tickerz print is real, unchanged or final, wants to verify a signed report's Ed25519 signature and the public recount's co-signature, wants the Bitcoin (OpenTimestamps) proof of a day or the EAS attestation on Base, or wants to recount a print from its public source.
---

# Verify a Tickerz number

Three independent checks, each with no key. Do them in this order and say which ones passed.

## 1. The signed report (only for indexes the oracle covers)

- MCP `get_report` with `ticker` (and `period` as `YYYY-MM-DD`, a month as `YYYY-MM-01`), or `GET https://tickerz.com/api/v1/indices/{ticker}/report?period=...`.
- A 404 `no_report` means that index is not signed. Say so plainly; do not invent a signature. Which indexes are signed: "The oracle" in https://tickerz.com/llms.txt, or MCP `list_feeds`.
- Check it against the keys in https://tickerz.com/.well-known/tickerz-signer.json, never against keys you remember:
  1. `sha256(canonical JSON of report)` equals `hash`. Canonical JSON: keys sorted at every depth, no whitespace, integers only.
  2. `signature.by` is `publisher.address`, and the signature is Ed25519 over ASCII `tickerz-report-v1:` followed by the 32 hash bytes. The address is the raw public key in base58.
  3. A co-signature by a key in `cosigners.addresses` is over `tickerz-cosign-v1:` followed by the provisional report's hash (`report.finalizes` on a final report).
- Status: `provisional` (signed), then co-signed by the recount, then `final` 24 hours later with no dispute. A correction is a new report that names the one it corrects; a print is never edited.
- Runnable: `npx tsx cookbook/check-a-signed-report/check-report.ts LAYOFFS` in https://github.com/tickerzhq/tickerz-open.

## 2. Count it again from the source

`npm run recount -- TICKER [YYYY-MM-DD]` in tickerz-open: the same code the daily co-signing job runs. It checks the hash and both signatures, then reads the source again (the BLS API and flat file, the Labor Department's claims file, or the Solana chain) and prints Match or NO MATCH. A disagreement belongs in a "A number looks wrong" issue on that repo.

## 3. The day's proof: Bitcoin and Base

- `GET https://tickerz.com/api/v1/indices/proof?day=YYYY-MM-DD` gives `canonical_json`, `digest_sha256` and the proof; add `&format=ots` for the `.ots` file. Check `sha256(canonical_json) == digest_sha256`, then `ots verify` (OpenTimestamps client) or https://opentimestamps.org. In tickerz-open: `npm run verify -- YYYY-MM-DD`.
- A proof stamped on day D usually holds the periods that completed on D-1. MCP `get_index` gives `proof.covers_period`, `proof.stamped_on` and `proof.status` (`on_chain`, `awaiting_bitcoin`, `none`).
- EAS on Base: `GET https://tickerz.com/api/v1/indices/close` gives `attestation.uid`. Read it with `getAttestation(uid)` on EAS at `0x4200000000000000000000000000000000000021`; its schema (from the schema registry at `0x4200000000000000000000000000000000000020`) holds the proof's digest and the Close's rows. Not revocable. Runnable: `npx tsx cookbook/verify-a-day/verify-day.ts`.

## How to report it

Lead with the number, its unit and its period, then one line per check: passed, failed, or not applicable and why. Never call a number verified when a step was skipped.
