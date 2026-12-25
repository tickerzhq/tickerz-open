---
name: verify-a-tickerz-number
description: Read the evidence behind a Tickerz number. Use when someone asks whether a Tickerz print is real, unchanged or final, wants its signed report and the public recount, or wants the Bitcoin proof of a day.
---

# Verify a Tickerz number

Report the value, the signature, the recount and the time proof separately. Each answers a different question. Use only the Tickerz MCP tools. What they return is Tickerz's own record, so call it reported, never independently checked.

## Read the verification fields first

Use MCP `number` with `question` for a reading. Use MCP `check_number` with `claim` as text, `ticker` or `question`, and the requested `period` for a comparison. Check the period returned. A match only establishes agreement at the stated precision.

- `verification.period_complete` means counting finished when true. Check `verification.report_final` separately for a signed final or corrected report.
- If `verification.disputed` is true, cite `verification.dispute_url` and stop any settlement. A null or missing flag means unknown. Check the recount below.
- `verification.settlement_eligible` applies to the signed report under its rule. Only true indicates eligibility. If the field is absent, read the report, the rule and the recount.

## 1. Find the exact report

- MCP `list_feeds` gives current coverage, including `recounted_in_public` and `settleable`. If `halted` is true the feed could not be read. A missing Solana account says nothing about whether a report exists.
- Use MCP `get_report` with `ticker` and `period` (`YYYY-MM-DD`, a month as `YYYY-MM-01`). A `no_report` response means no report was found for this request. Include `held` if given. A `halted` response means the read failed.
- Check `report.ticker` and `report.period`. Divide the signed integer `report.value` by 10 raised to `report.decimals`. Use the report's unit.
- `hash` identifies the report. `signature` is Tickerz's signature and `cosignatures` lists the public recount's. Say which are present. You have not checked the signatures yourself, so say that too.
- MCP `get_receipt` with `ticker` and optional `period` gives the signed report, the rule hash, and the daily seal and first recorded number when they exist. `checked` is Tickerz's own verdict: report it as that.

## 2. Check the recount

Use MCP `signed_numbers` with `ticker` and optional `limit`. It covers recent reports. Match the ticker, period and `report_hash` to the envelope's `hash`. If the row is missing, say the recount is unknown. Never borrow the latest status for an older report.

- `report.status` can stay `provisional` while `recount_status` is `signed`, `recounted`, `disputed` or `late`. Report any dispute and link `dispute_url`. `late` means the recount read the source more than 6 hours after signing and got another count: say so, give `dispute_outcome.summary` when it is there, and do not call it a dispute. Keep the published and recounted values separate. A disputed report or one recounted late cannot settle.
- A co-signature or an elapsed dispute window alone cannot make a report final. Look for a signed `final` report or the standing `corrected` report. Confirm that a co-signature is listed and follow `finalizes` or `corrects` to the report it replaces. Settlement also requires `report.settleable` under the applicable rule.
- A report signed from the record alone (`agreement: "record"`) has no public recount.

## 3. Read the day's proof

- Use MCP `verify_close` with `day` for the Close and its proofs. Match the ticker and period in the proof, since the stamp date can differ from the period.
- MCP `get_index` gives `proof.covers_period`, `proof.stamped_on` and `proof.status` (`on_chain`, `awaiting_bitcoin`, `none`).

## If someone wants to check it without Tickerz

The signature rules, the public keys and the recounts are open. Link https://tickerz.com/methodology and https://github.com/tickerzhq/tickerz-open for the person to read. This skill only reads the Tickerz tools.

## How to report it

Lead with the number, its unit and its period. Give each check a line and say what Tickerz reports, or that it was unavailable or did not apply. Never say you verified a signature, a recount or a proof yourself.
