# Every pair

Reads every monthly Eurostat table that starts by 2015 and is still updated, then tests every series that moves against every other, and against next month's dollar, pound, yen, franc, yuan, euro yields and crude.

This is research code. The previous study used a different duplicate filter and treatment of ties. Recompute the results before citing any counts.

```
sh tables.sh work                               # about 400 MB from Eurostat, two minutes
cargo build --release
./target/release/pairs work/gz work/mat         # the reader
pip install numpy numba
python3 -m unittest test_series.py
python3 run.py work result.json                 # the tests, about three minutes, 16 GB of memory
```

- `src/main.rs` reads the tables on every core and keeps the series with at most three months missing.
- `series.py` turns levels into monthly changes, takes out each series' season and its weekdays, and ranks them.
- `run.py` runs the tests. The search sees February 2015 to December 2022 without March 2020 to June 2021. Everything from January 2023 is kept for the check.

Eurostat revises its tables, so a run on a later day gives slightly different counts. The unit tests use small generated series and do not establish a result on the full dataset.

Source: Eurostat. Reuse is allowed with the source named; the monthly changes, ranks and links are ours, and Eurostat is not responsible for them. Not investment advice.
