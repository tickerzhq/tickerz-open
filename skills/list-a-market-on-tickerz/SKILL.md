---
name: list-a-market-on-tickerz
description: Write or list a prediction market or contract on a Tickerz index. Use when a venue, market maker or contract author asks which Tickerz numbers a market may settle on, needs an index's rule (version, hash, settlement rights), a market ready to paste, the number as first published, the Solana feed account, or what happens when a source is late or revised.
---

# List a market on a Tickerz index

Tickerz publishes the number and never runs the market: it takes no bets and holds no funds. Showing a number is free; settling real money on it is licensed (https://tickerz.com/pricing). Not advice.

## 1. May a market be built on it?

Read it, never assume it. Today's answer is in the record:

- MCP `get_rule` with `ticker`, or `GET https://tickerz.com/api/v1/indices/{ticker}/rule`: source, query, transform, cadence, unit, rounding, revision policy, settlement rights with the terms page and the quoted clause, `version`, `hash` (sha256 of the canonical JSON) and `settleable`. A rule is never edited; a change is a new version with the date it applies from.
- Every index at once: the `rules` block of https://tickerz.com/.well-known/tickerz-signer.json (`settleable`, `rights`, `version`, `hash`). Runnable: `npx tsx cookbook/which-tickers-can-list/which-can-list.ts` in https://github.com/tickerzhq/tickerz-open.
- `settleable: false` means display only: the source's terms or the grade do not allow settlement. Say so and stop.

## 2. The market

- MCP `get_listing_kit`, or `GET https://tickerz.com/api/v1/indices/{ticker}/listing.json`: `question` (with `{strike}` to fill), `period`, `strikes`, `settle_time_utc` or `settle_rule`, `tie_rule`, `fallback` (what happens when the source is late), `precision`, `grade`, `settlement_file`, `mirror_file`, `proof`, `recount`, and `paste` (the whole market as text). Indexes without a kit answer `no_kit` with the reason.
- The fallback, precision and grade for any index are also in its rulebook on `https://tickerz.com/x/{slug}` (Resolution section).

## 3. The number it settles on

- Settle on the number as first published: `settlement_value` in the index's `days[]` (`GET https://tickerz.com/api/v1/indices/{ticker}`, MCP `get_index`), and column `settlement_value` of `history.csv`. A later revision by the source is shown beside it, never over it. Months loaded as history carry a note and no `settlement_value`: do not settle on those.
- The signed report for the print: MCP `get_report`. Check it with the `verify-a-tickerz-number` skill. It is final 24 hours after the recount co-signs it with no dispute.
- On Solana: MCP `list_feeds` gives each feed's account, status, and `live` (whether the program is written to yet). Feed accounts and the program id are also in `tickerz-signer.json` under `solana`. Before `live`, settle from the signed report.

## Rules

- Never type a settlement value from memory; read it from the API at settle time.
- Do not list a market on an index that counts deaths or violence ($OD is published and takes no calls).
- Never say Tickerz runs, backs or clears the market.
