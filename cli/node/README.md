# tickerz

Tickerz indexes in your terminal. One command gives the newest number as first published, its change on the period before, a sparkline of the last 30 periods, the likely next number with its 8 in 10 range, and the link.

```
npx tickerz mints
npx tickerz list
npx tickerz jobs --json
```

It reads only the public API at `https://tickerz.com/api/v1/indices` (no key, no account) and sends `User-Agent: tickerz-cli/<version>`. No runtime dependencies. Node 18 or later. Colour follows `NO_COLOR` and turns off when the output is not a terminal.

The forecast is display only: it never touches a printed or settled number.

The same command in Python: `pip install tickerz`. Source, tests and the rest of the open code: https://github.com/tickerzhq/tickerz-open/tree/main/cli

MIT licence.
