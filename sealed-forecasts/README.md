# Virgil's forecasts, as each daily proof stamps them

One file per day, named by the day of the proof. `mirror.yml` writes them; do not edit one by hand.

Each file is byte for byte what the proof stamps: its SHA-256 is the `virgil-forecasts.json` entry in `files` inside the `canonical_json` of `daily-proofs/<day>.json`. That proof goes into Bitcoin, so the forecasts existed by the time of its block.

```
shasum -a 256 sealed-forecasts/2026-12-30.json
npm run receipt -- MINTS 2026-12-30 --forecast
```

A file holds each index's next number as three values, `p10`, `p50` and `p90`, as integers with 6 decimals: the number is expected between `p10` and `p90` 8 times in 10. It also holds the hash of the readings the model saw, the rule, the model version and the time the forecasts were made. An index is left out on a day when Tickerz already had the number.
