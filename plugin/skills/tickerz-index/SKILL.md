---
name: tickerz-index
description: Read Tickerz indexes and answer with the number, its unit, its period and how it was counted. Use when someone asks about what people actually do and the numbers behind it, such as loneliness, porn, sports and casino bets, drinking, overdoses, guns, shelters, evictions, food stamps, debt collectors, city complaints (potholes, fireworks, graffiti, tents, robotaxis), animals, the dark web and data breaches, sea ice, CO2, earthquakes and asteroids, or about US jobless claims, payrolls, unemployment and CPI as first published, airport checkpoint counts, executive orders, memecoin launches and prediction market volume. Also to check a draft's numbers or find past and revised numbers. Also for how unusual crypto or US stock trading is right now (the Terminal), or a market settled on one of these numbers.
---

# Tickerz indexes

Use MCP `list_indices` for the current index list and https://tickerz.com/x for the pages. No key is needed.

## Read a number or check a claim

- For a question, use MCP `number` with `{"question":"BIGQUAKE in November 2026","explain":true}`. Include the time in `question`. Optional `explain` adds an explanation where receipts exist. Check that the source, period and what the index counts fit the question.
- For a claim, use MCP `check_number` with `{"ticker":"BIGQUAKE","claim":"161","period":"2026-11"}`. The claim is text. A month takes `YYYY-MM`, a day takes `YYYY-MM-DD`. Omit `period` for the newest complete period.
- Without a ticker, use MCP `check_number` with `{"question":"US jobless claims","claim":"230k","period":"2026-11-28"}`. Check the returned ticker and period, including any `period_note`. The verdict compares the claim with the number as first published and the number now. Say which matched and whether it took rounding. Treat `unverified` as inconclusive.
- When a question touches several indexes, use MCP `sheet` for the newest finished number of every index.
- To compare candidate indexes use MCP `find_index` with `question`. For recent periods and the next forecast use MCP `get_index` with `ticker`. A factory series can answer `number` with a count and its crawler page. Cite that page without claiming a signed report.

## Check a draft, a past day or a revision

- For a draft, use MCP `check_draft` with `text`, up to 20,000 characters. It reads World Bank measures by country, US jobs, foods per 100 g and clock changes. Show the reading beside each verdict. `unchecked` means unknown. `none` means no edition kept here says it, not that it is false. `older` and `first` mean only an earlier figure said it.
- When the draft gives US jobs added in one named month, also use MCP `check_number` with ticker JOBS, the draft's figure as `claim` and the month as `period`. If its number now differs from `current` in `check_draft`, report the number and verdict from `check_number`. If it has no number, keep the draft result. Do not do this for a yearly total or a total payroll level: JOBS holds only the monthly change.
- For what a number said on a past day, use MCP `number_at` with `ticker` and `as_of` (`YYYY-MM-DD`), and `period` when one is named. It gives the number at that day's proof, usually 12:40 UTC. Label anything in `since` as learned later. When `known` is false, say why and give no estimate.
- For numbers that changed after they were published, use MCP `revised_numbers`. Give `first`, `now` and `change`. Without `ticker` it gives only each index's latest change. When `compared` is 0, revisions are unknown.

## Read verification on MCP `number` and MCP `check_number`

- `verification.period_complete` says whether the period finished counting. On `check_number`, `provisional` refers to that period.
- `verification.report_final` says whether a signed final or corrected report stands. A complete period can have a provisional report.
- If `verification.disputed` is true, flag the dispute and cite `verification.dispute_url`. A null or missing flag means unknown.
- Only `verification.settlement_eligible` set to true indicates that the signed rule allows this report to settle. A claim can match even if the report cannot settle.

## Check the report

Use MCP `list_feeds` for current coverage. Read `signed_by_oracle`, `recounted_in_public` and `settleable` separately. The latest feed status covers only its own period.

Use MCP `get_report` with `ticker` and the exact `period` (a month starts on `YYYY-MM-01`). For recent recounts use MCP `signed_numbers` with `ticker`. Match the ticker, period and `report_hash` to the report's `hash`. Never use a disputed report for settlement. Compare the rule in the signed report with MCP `get_rule` before discussing settlement.

## Other tools

Get explicit consent before submitting a forecast or sending a request for a new number.

- A market question ready to paste for an index's next print: `get_listing_kit` with `ticker`. Say when it returns `no_kit`.
- Call the next number for points in the Arena: `get_forecast_questions`, then `submit_forecast`. Points only, no money.
- Use `name_a_number` only with permission to send the proposed request. The published response target is 48 hours. Check the actual outcome before reporting it.
- What is unusual in crypto or US stocks right now: `board`, then `asset` for one name, `base_rate` and `receipts` for how past spikes turned out. The Terminal's 0 to 100 score is the unusual trading score: how unusual today's trading is for that asset, not whether it is good.

## How to answer

1. Lead with the number, its unit, period and source.
2. Name the index with its ticker in code style (`$SHELTER`) and link the page in the answer.
3. Say whether a number was revised. Keep the value as first published beside the revision.
4. If the current period is still being counted, say so and give the last complete period instead of the partial count.
5. $OD (overdose deaths) is shown, never called or bet on.
6. Never present an index or a score as a price or as advice to trade.

## Related skills

- `verify-a-tickerz-number`: check a signed report, the day's Bitcoin proof and the EAS attestation, or recount a print.
- `list-a-market-on-tickerz`: rules, settlement rights, listing kits and the number a market settles on.
- `unusual-trading-terminal`: the Terminal's score, base rates and receipts.
- `forecast-the-next-print`: the engine's range and the Arena.
- `request-a-new-number`: when no index measures it.
