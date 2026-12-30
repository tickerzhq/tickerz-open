---
name: list-a-market-on-tickerz
description: Write or list a prediction market or contract on a Tickerz index. Use when a venue, market maker or contract author asks which Tickerz numbers a market may settle on, needs an index's rule (version, hash, settlement rights), a market ready to paste, the number as first published, the Solana feed account, or what happens when a source is late or revised.
---

# List a market on a Tickerz index

Tickerz publishes the number and never runs the market: it takes no bets and holds no funds. Showing a number is free; settling real money on it is licensed (https://tickerz.com/pricing). Not advice.

## 1. May a market be built on it?

- Use MCP `list_feeds` for the current list. Read `settleable`, `settle_reason` and `recounted_in_public` for the ticker. A signature or a Solana feed alone grants no settlement rights.
- Check MCP `get_rule` with `ticker`. Read `current.settleable`, the source terms, grade, precision and revision policy. If settlement is disallowed or the rule cannot be checked, stop.
- Record `current.version`, `hash` and the dates in `versions`. Check the rule in force for the contracted period. A new version can change rights. Follow the venue's terms and any licensing requirements.

## 2. The market

- MCP `get_listing_kit` with `ticker` gives `question` (with `{strike}` to fill), `period`, `strikes`, `settle_time_utc` or `settle_rule`, `tie_rule`, `fallback` (what happens when the source is late), `precision`, `grade`, `settlement_file`, `mirror_file`, `proof`, `recount`, and `paste` (the whole market as text). Indexes without a kit answer `no_kit` with the reason.
- The fallback, precision and grade for any index are also in its rulebook on `https://tickerz.com/x/{slug}` (Resolution section).

## 3. The number it settles on

1. Read `settlement_value` for the contracted period in MCP `get_index` (`days[]`). Keep revisions separate. Stop if the period is still counting or the value is missing, including history loaded without an original reading.
2. Use MCP `get_report` with `ticker` and the exact `period` (`YYYY-MM-DD`, a month as `YYYY-MM-01`). Use `verify-a-tickerz-number` to report which signatures are present. Check the ticker, period, scaled value, rule version and hash against the contract. Require `report.settleable` to be true.
3. Read recent recounts with MCP `signed_numbers` filtered by `ticker`. Match the period and `report_hash` to the report's `hash`. Stop on a disputed or provisional report, a mismatch or missing evidence. An elapsed window or co-signature alone never establishes finality. Require a signed `final` report. For a `corrected` one, go by step 4.
4. A final report is not yet the market's answer. Read MCP `market_answer` with the ticker, period, rule hash and threshold that the market's own rules name. It answers strictly above. Use `decision.result` only when `decision.state` reads `resolved`. For `waiting_for_corrections`, ask again at `fixed_at`. `awaiting_recount` means the recount has not signed the final report yet: ask later. For `held` or `review_correction`, tell the market it needs its own review. Any other state is no answer. If the tool is missing or returns an error, say the answer could not be checked. Never settle from `get_report` alone: it shows no hold, and only the newest correction.
5. If MCP `check_number` includes `verification`, require `settlement_eligible` to be true. A matching claim or a successful forecast carries no settlement rights. When evidence conflicts, report the conflict and follow the contract's fallback.

On Solana, MCP `list_feeds` gives the program's `live` flag and each feed's account when present. Neither proves the requested report is final.

## Rules

- Never type a settlement value from memory; read it with MCP `get_report` at settle time.
- Do not list a market on an index that counts deaths or violence ($OD is published and takes no calls).
- Never say Tickerz runs, backs or clears the market.
