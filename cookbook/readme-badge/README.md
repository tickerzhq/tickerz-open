# A live badge in your README

Every Tickerz index has an SVG badge that shows its newest number, or with `?style=forecast` its likely next number. The badge updates on its own; nothing runs on your side.

```
bash cookbook/readme-badge/badge.sh mints
bash cookbook/readme-badge/badge.sh layoffs forecast
```

The script makes no request; it prints the two snippets to paste. Output of `bash cookbook/readme-badge/badge.sh '$MINTS' forecast`:

```
[![$MINTS forecast on Tickerz](https://tickerz.com/badge/mints.svg?style=forecast)](https://tickerz.com/x/mints)
<a href="https://tickerz.com/x/mints"><img alt="$MINTS forecast on Tickerz" src="https://tickerz.com/badge/mints.svg?style=forecast"></a>
```

Rendered:

[![$MINTS on Tickerz](https://tickerz.com/badge/mints.svg)](https://tickerz.com/x/mints) [![$MINTS forecast on Tickerz](https://tickerz.com/badge/mints.svg?style=forecast)](https://tickerz.com/x/mints)

Any ticker from https://tickerz.com/x works. For a card that sits in an iframe instead: `https://tickerz.com/embed/{slug}` (`?theme=dark` or `light`). The forecast is display only, never a settled number.
