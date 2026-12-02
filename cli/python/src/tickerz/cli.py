"""The tickerz command: the same output as the Node CLI (cli/node), from the public API, standard library only.

Rendering is pure (render_index, render_list) and the fetch is one function (fetch_json) the tests replace, so no
test reaches tickerz.com.
"""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from . import __version__

API = "https://tickerz.com/api/v1/indices"
SITE = "https://tickerz.com"
USER_AGENT = f"tickerz-cli/{__version__}"
BARS = "▁▂▃▄▅▆▇█"
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

HELP = [
    f"tickerz {__version__}: Tickerz indexes in your terminal, from the public API (no key).",
    "",
    "  tickerz <ticker>          the newest number, its change, a sparkline and the forecast",
    "  tickerz <ticker> --json   the API's record for that index, as JSON",
    "  tickerz list              every index and its newest number",
    "  tickerz list --json       the same, as JSON",
    "",
    "Examples: tickerz mints, tickerz jobs, tickerz '$CPI'",
    f"More: {SITE}/docs",
]

Fetch = Callable[[str], Tuple[int, Any]]


def fetch_json(url: str, timeout: float = 15.0) -> Tuple[int, Any]:
    """GET a URL with the CLI's User-Agent; returns (status, parsed JSON or None)."""
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 (https only, fixed host)
            status, raw = r.status, r.read()
    except urllib.error.HTTPError as e:
        status, raw = e.code, e.read()
    try:
        return status, json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return status, None


def slug_of(raw: str) -> Optional[str]:
    s = raw.strip().lstrip("$").lower()
    return s if re.fullmatch(r"[a-z0-9][a-z0-9.-]{0,31}", s) else None


def sparkline(values: Sequence[Optional[float]]) -> str:
    v = [x for x in values if isinstance(x, (int, float)) and not isinstance(x, bool)]
    if len(v) < 2:
        return ""
    lo, hi = min(v), max(v)
    if hi == lo:
        return BARS[3] * len(v)
    return "".join(BARS[int((x - lo) / (hi - lo) * (len(BARS) - 1) + 0.5)] for x in v)


def num(v: float) -> str:
    if float(v).is_integer() or abs(v) >= 100:
        return f"{round(v):,}"
    return f"{v:,.2f}".rstrip("0").rstrip(".")


def period_words(period: str, kind: Optional[str] = None) -> str:
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", period or "")
    if not m:
        return period
    mon = MONTHS[int(m.group(2)) - 1]
    if kind == "month":
        return f"{mon} {m.group(1)}"
    return f"{'week to ' if kind == 'week' else ''}{mon} {int(m.group(3))} {m.group(1)}"


def with_unit(v: float, unit: Optional[str]) -> str:
    return f"{num(v)} {unit}" if unit else num(v)


def unit_of(kind: Optional[str]) -> str:
    return kind if kind in ("day", "week", "month") else "period"


def change_words(days: Sequence[Dict[str, Any]], kind: Optional[str] = None) -> Optional[Tuple[str, Optional[str]]]:
    u = unit_of(kind)
    done = [d for d in days if not d.get("provisional") and isinstance(d.get("value"), (int, float))]
    if len(done) < 2:
        return None
    last, prev = done[-1]["value"], done[-2]["value"]
    if prev > 0 and last >= 0:
        pct = round((last - prev) / prev * 100, 1)
        if pct == 0:
            return f"flat on the {u} before", None
        return f"{'+' if pct > 0 else '-'}{abs(pct):.1f}% on the {u} before", ("up" if pct > 0 else "down")
    diff = last - prev
    if diff == 0:
        return f"flat on the {u} before", None
    return f"{'+' if diff > 0 else '-'}{num(abs(diff))} on the {u} before", ("up" if diff > 0 else "down")


class Paint:
    def __init__(self, color: bool) -> None:
        self.color = color

    def _c(self, code: str, s: str) -> str:
        return f"\x1b[{code}m{s}\x1b[0m" if self.color else s

    def brand(self, s: str) -> str:
        return self._c("1;38;2;65;211;206", s)

    def dim(self, s: str) -> str:
        return self._c("38;2;131;151;151", s)

    def up(self, s: str) -> str:
        return self._c("38;2;152;227;107", s)

    def down(self, s: str) -> str:
        return self._c("38;2;253;115;109", s)

    def bold(self, s: str) -> str:
        return self._c("1", s)


def render_index(ix: Dict[str, Any], slug: str, paint: Paint = Paint(False)) -> List[str]:
    days = ix.get("days") or []
    lc = ix.get("latest_complete")
    unit = ix.get("unit")
    kind = ix.get("period")
    out = [f"{paint.brand('$' + ix['ticker'])}  {ix.get('name', '')}"]
    if not lc or lc.get("value") is None:
        out.append(paint.dim("The source's terms keep this number off the API. It is on tickerz.com." if lc else "No complete reading yet."))
    else:
        day = next((d for d in days if d.get("period") == lc["period"]), {})
        fp = ix.get("first_print") or {}
        first = fp.get("value") if fp.get("period") == lc["period"] and fp.get("value") is not None else day.get("settlement_value")
        shown = first if first is not None else lc["value"]
        tail = ", as first published" if first is not None else ""
        out.append(f"{paint.bold(with_unit(shown, unit))}   {paint.dim(period_words(lc['period'], kind) + tail)}")
        ch = change_words(days, kind)
        if ch:
            text, d = ch
            out.append(f"{paint.up('▲')} {text}" if d == "up" else f"{paint.down('▼')} {text}" if d == "down" else text)
    series = [d.get("value") for d in days if not d.get("provisional")][-30:]
    line = sparkline(series)
    if line:
        n = len([x for x in series if x is not None])
        out += ["", f"{paint.brand(line)}  {paint.dim(f'last {n} {unit_of(kind)}s')}"]
    nxt = (ix.get("engine") or {}).get("next")
    if nxt:
        out += ["", f"Next: likely {paint.bold(with_unit(nxt['p50'], unit))} for {period_words(nxt['period'], kind)}"]
        out.append(paint.dim(f"8 in 10: {num(nxt['p10'])} to {num(nxt['p90'])}. A forecast, display only."))
    out += ["", paint.dim(ix.get("url") or f"{SITE}/x/{slug}")]
    return out


def render_list(entries: Sequence[Dict[str, Any]], paint: Paint = Paint(False)) -> List[str]:
    rows = sorted(entries, key=lambda r: r["ticker"])
    tw = max([len(r["ticker"]) for r in rows] or [0]) + 1
    vals = [with_unit(r["latest_complete"]["value"], r.get("unit")) if (r.get("latest_complete") or {}).get("value") is not None else "on tickerz.com" for r in rows]
    vw = max([len(v) for v in vals] or [0])
    out = [f"{paint.brand(('$' + r['ticker']).ljust(tw + 1))} {v.rjust(vw)}  {paint.dim(r.get('name', ''))}" for r, v in zip(rows, vals)]
    return out + ["", paint.dim(f"{len(rows)} indexes. tickerz <ticker> for one. {SITE}/x")]


def run(argv: Sequence[str], fetch: Fetch, out: Callable[[str], None], err: Callable[[str], None], color: bool) -> int:
    as_json = "--json" in argv
    args = [a for a in argv if not a.startswith("-")]
    paint = Paint(color and not as_json)
    if "--version" in argv or "-v" in argv:
        out(__version__)
        return 0
    if "--help" in argv or "-h" in argv or not args:
        for line in HELP:
            out(line)
        return 0 if ("--help" in argv or "-h" in argv) else 1
    try:
        if args[0] == "list":
            status, body = fetch(API)
            entries = body.get("indices") if isinstance(body, dict) else None
            if status != 200 or not isinstance(entries, list):
                err(f"tickerz: the list could not be read just now (HTTP {status}). Try again in a minute.")
                return 2
            for line in ([json.dumps(body, indent=2, ensure_ascii=False)] if as_json else render_list(entries, paint)):
                out(line)
            return 0
        slug = slug_of(args[0])
        if not slug:
            err(f'tickerz: "{args[0]}" is not a ticker. tickerz list shows every one.')
            return 1
        status, body = fetch(f"{API}/{urllib.parse.quote(slug)}")
        if status == 404:
            err(f"tickerz: no index named {slug.upper()}. tickerz list shows every one.")
            return 1
        if status != 200 or not isinstance(body, dict) or not isinstance(body.get("ticker"), str):
            err(f"tickerz: {slug.upper()} could not be read just now (HTTP {status}). Try again in a minute.")
            return 2
        for line in ([json.dumps(body, indent=2, ensure_ascii=False)] if as_json else render_index(body, slug, paint)):
            out(line)
        return 0
    except (urllib.error.URLError, OSError) as e:
        err(f"tickerz: could not reach tickerz.com ({getattr(e, 'reason', e)}).")
        return 2


def main(argv: Optional[Sequence[str]] = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # the sparkline and triangles on a Windows console
    color = sys.stdout.isatty() and not os.environ.get("NO_COLOR") and os.environ.get("TERM") != "dumb"
    return run(list(sys.argv[1:] if argv is None else argv), fetch_json, print, lambda s: print(s, file=sys.stderr), bool(color))


if __name__ == "__main__":
    sys.exit(main())
