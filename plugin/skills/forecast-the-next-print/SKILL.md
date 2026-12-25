---
name: forecast-the-next-print
description: Read the forecast for the next number of a Tickerz index, and the open Arena questions. Use when someone wants to see the likely next number and its 8 in 10 range, check how unusual the newest number was against the range given before it, or read Arena standings. Points only, no money; the engine's range is display only.
---

# Forecast the next print

## The engine's range (read only)

Use MCP `get_index` with `ticker`, or `GET https://tickerz.com/api/v1/indices/{ticker}`. Check `engine` and `engine.next` before quoting a range. If either is null, say that no next forecast is available.

- Give `next.period`, the median `p50` and the 80% range from `p10` to `p90` in the index's unit. The range is an estimate.
- For the last outcome use `newest.where` and `newest.one_in` when available. For the scored record, give `record.scored` and `record.inside_80`.
- When `engine.receipt_url` is present, fetch it to check the forecast. Match `receipt.ticker` and `receipt.period` to the forecast. Read `receipt.output` using its `decimals`. If the receipt is unavailable, say so.
- Check `receipt.model_version` against `model_version` at https://tickerz.com/data/engine.json only for the same run. Match `made_at`, ticker and forecast period first. If the file has advanced, say that the earlier run could not be checked against this file. `issued_at` dates the receipt and can be later than the forecast.
- A signed forecast receipt records an estimate. It remains `display_only` and cannot verify an observed number or settle a market. Use MCP `get_report` for the observed number.

See available ranges at https://tickerz.com/forecast. Some indexes have too little history for a forecast. The open baseline runs in https://github.com/tickerzhq/tickerz-open (`models/forecast.py`, record in `forecasts/`).

## Call it in the Arena

MCP `get_forecast_questions` lists each open question with its period, the level it is called against, and when forecasts close (when the period called begins). With `id` it gives one question; forecasts are listed only after it closes.

No Tickerz tool submits a forecast. If the person wants to enter one, send them to https://tickerz.com/arena. Say that the handle and forecast become public after close and that a later entry replaces the previous one.

Graded on the number as first published: `100 * max(0, 1 - abs(percent error) / 25%)`, rounded. Standings rank handles with 3 or more graded. Points only: no money, no prizes.

$OD (overdose deaths) takes no calls. Never present a forecast as a reason to trade.
