# Python, standard library only

The `tickerz` package is the `tickerz` command ([cli/python](../../cli/python)): Python 3.10 or later, no dependencies, no key. Its `fetch_json` and `render_index` are plain functions a script can call. One request per index.

```
pip install "git+https://github.com/tickerzhq/tickerz-open#subdirectory=cli/python"
python3 cookbook/python-stdlib/newest.py mints layoffs shelter
```

From a clone, without installing: `PYTHONPATH=cli/python/src python3 cookbook/python-stdlib/newest.py layoffs`.

Run on Dec 4 2026, `newest.py layoffs`:

```
record: 2026-11-21 = 213445, in a daily proof: yes
$LAYOFFS  US initial jobless claims
213,445 claims   week to Nov 21 2026, as first published
▲ +8.8% on the week before

▃▄▃▄▄▇▆▅▆▆█▄▃▂▄▂▂▂▃▁▂▁▂▄▂▃▃▅▄▆  last 30 weeks

Next: likely 204,844 claims for week to Nov 28 2026
8 in 10: 182,966 to 225,702. Display only.

https://tickerz.com/x/layoffs
```

The first line reads the record directly: `latest_complete` is the newest finished period, and `first_print` holds it once a daily proof does. The rest is what `tickerz layoffs` prints. The next number is a forecast, display only.
