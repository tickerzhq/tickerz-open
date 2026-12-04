---
name: unusual-trading-terminal
description: Read the Tickerz Terminal, the unusual trading score for crypto assets and US stocks. Use when someone asks what is unusual in crypto or stocks right now, why a coin or stock is moving, whether its volume is far above normal, what usually followed moves like today's, or how past Terminal events turned out (receipts). The score measures how unusual trading is, not whether to buy or sell.
---

# The Tickerz Terminal

The unusual trading score runs 0 to 100 against each asset's own 30 day normal: Quiet under 20, Normal 20 to 39, Unusual 40 to 59, Very unusual 60 to 79, Rare 80 or more. 70 or more opens an event. It is not a price signal, a forecast or advice; whether it predicts returns is measured live at https://tickerz.com/evidence. No prices are served (vendor terms).

## Which tool

- What is unusual now: MCP `board` (optional `class`: `crypto` or `equity`), or `GET https://tickerz.com/api/v1/board`. Rows are sorted by `score`; `vol_mult` is 24h volume over the 30 day mean; `breadth` counts crypto only.
- One asset: MCP `asset` with `symbol`, or `GET https://tickerz.com/api/v1/asset/{symbol}`: `latest.score`, 30 days of readings, the open event with its `driver` and source, past events with receipts, and `venues`.
- What followed moves like today's: MCP `base_rate` with `symbol`, or `GET https://tickerz.com/api/v1/base-rate/{symbol}`. A base rate, not a forecast; `null` with a reason on quiet days or thin groups.
- How past events turned out: MCP `receipts` (`limit`, `symbol`, paging with `before` and `before_id`), or `GET https://tickerz.com/api/v1/receipts?limit=30`. Each event has 24h, 7d and 30d forward returns beside BTC (crypto) or SPY (stocks), losses included, and an OpenTimestamps proof (`GET https://tickerz.com/api/v1/receipts/proof?event_id=...&horizon=open`).
- Attention questions: MCP `open_questions` and `get_question`.

## How to answer

1. Lead with the score and its band, the asset, and the time it was read, all from the tool's answer: "$SYMBOL: {score}, {band}, {vol_mult}x its normal volume, read {HH:MM} UTC."
2. Give the driver only with its cited source, or say no news was found.
3. Up and down receipts get the same sentence shape. Never call an outcome a win or a loss.
4. End with: "Not advice."
5. Never rank assets as good or bad, never suggest a trade, never imply direction.
