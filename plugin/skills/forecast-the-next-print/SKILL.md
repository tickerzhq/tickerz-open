---
name: forecast-the-next-print
description: Forecast the next number of a Tickerz index, or read the forecast engine's range. Use when someone wants to call an index's next print in the Tickerz Arena for points, see the likely next number and its 8 in 10 range, check how unusual the newest number was against the range given before it, or read Arena standings. Points only, no money; the engine's range is display only.
---

# Forecast the next print

## The engine's range (read only)

MCP `get_index` with `ticker`, or `GET https://tickerz.com/api/v1/indices/{ticker}`. The `engine` field:

- `next`: `period`, `p10`, `p50`, `p90`. Say it as "likely X, 8 in 10 between p10 and p90".
- `newest`: the newest number against the range given before it came in: `where` (`below`, `inside`, `above`) and `one_in` ("about 1 in N").
- `record`: `scored` and `inside_80`, the live record.

It is display only: never a printed, signed or settled number, and never advice. Every index's range: https://tickerz.com/forecast. Tickerz Forecast v1, the open baseline, runs in full in https://github.com/tickerzhq/tickerz-open (`models/forecast.py`, record in `forecasts/`).

## Call it in the Arena (writes)

1. MCP `arena`: each open question with its period, the level it is called against, and when forecasts close (when the period called begins). `arena` with `id` gives one question; forecasts are listed only after it closes.
2. Ask the person for their number and handle. Do not submit a number they did not give.
3. MCP `submit_forecast` with `ticker` (or `question_id`), `handle` (3 to 20 letters, digits or underscores) and `value` in the index's unit. The first forecast under a new handle returns `handle_key` once: tell the person to keep it secret and send it with later forecasts. One forecast per handle per question; the latest before close stands.

Graded on the number as first published: `100 * max(0, 1 - abs(percent error) / 25%)`, rounded. Standings rank handles with 3 or more graded. Points only: no money, no prizes.

$OD (overdose deaths) takes no calls. Never present a forecast as a reason to trade.
