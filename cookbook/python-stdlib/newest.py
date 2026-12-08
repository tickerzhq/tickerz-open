"""Read a few Tickerz indexes from Python with the `tickerz` package: standard library only, no key.

The package is the `tickerz` command (cli/python in this repo). Its fetch_json and render_index are plain functions,
so a script can use them directly: one request per index.

    pip install "git+https://github.com/tickerzhq/tickerz-open#subdirectory=cli/python"
    python3 cookbook/python-stdlib/newest.py mints layoffs shelter
"""

from __future__ import annotations

import sys

from tickerz.cli import API, fetch_json, render_index, slug_of


def main(argv: list[str]) -> int:
    tickers = argv or ["mints", "layoffs"]
    failed = 0
    for raw in tickers:
        slug = slug_of(raw)
        if slug is None:
            print(f"not a ticker: {raw}", file=sys.stderr)
            failed += 1
            continue
        status, body = fetch_json(f"{API}/{slug}")
        if status != 200 or not isinstance(body, dict):
            print(f"${slug.upper()}: the API answered {status}", file=sys.stderr)
            failed += 1
            continue
        # The record itself, for a script: the newest complete period, and whether a daily proof holds it yet.
        latest = body.get("latest_complete") or {}
        first = body.get("first_print") or {}
        held = first.get("period") == latest.get("period") and first.get("value") is not None
        print(f"record: {latest.get('period')} = {latest.get('value')}, in a daily proof: {'yes' if held else 'not yet'}")
        # The same lines the `tickerz` command prints.
        print("\n".join(render_index(body, slug)))
        print()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
