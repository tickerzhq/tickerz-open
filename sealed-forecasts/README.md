# Virgil's forecasts, as each daily proof stamps them

One file per day, named by the day of the proof. `mirror.yml` writes them; do not edit one by hand.

Each file is byte for byte what the proof stamps: its SHA-256 is the `virgil-forecasts.json` entry in `files` inside the `canonical_json` of `daily-proofs/<day>.json`. That proof goes into Bitcoin, so the forecasts existed by the time of its block. It does not show that the publisher had not released the numbers yet.

```
shasum -a 256 sealed-forecasts/YYYY-MM-DD.json
npm run receipt -- MINTS YYYY-MM-DD --forecast
```

A file holds, for each index, Virgil's forecast of the first number Tickerz did not have yet: the next one or the one after. It is written as `p10`, `p50` and `p90`, whole numbers in text, in millionths of the unit: the number is expected between `p10` and `p90` 8 times in 10. It also holds the hash of the readings the model saw, the rule, the model version and the time the forecasts were made. Not every index is in every file: one is left out when Tickerz already had both numbers, when its price is public before the proof (`MWH` and `H100`), or when Virgil made no forecast it can sign.

A daily index's forecast can be stamped when its day is partly over.
