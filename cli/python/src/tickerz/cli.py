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
from .client import OPERATIONS
from .sdk import PaymentRequiredError, Send, Tickerz, TickerzError

API = "https://tickerz.com/api/v1/indices"
SITE = "https://tickerz.com"
USER_AGENT = f"tickerz-cli/{__version__}"
BARS = "▁▂▃▄▅▆▇█"
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

HELP = [
    f"tickerz {__version__}: Tickerz in your terminal, from the public API (no key).",
    "",
    "  tickerz <ticker>                 the newest number, its change, a sparkline and the forecast",
    "  tickerz list                     every index and its newest number",
    "  tickerz search <words>           the indexes that count something",
    '  tickerz ask "<question>"         any question about a number, answered from the record',
    "  tickerz check <ticker> <number>  does a claimed number match what was recorded (--period YYYY-MM-DD)",
    "  tickerz board                    the Terminal: the most unusual trading right now (--class crypto|equity)",
    "  tickerz asset <symbol>           one asset's unusual trading score, as JSON",
    "  tickerz rule <ticker>            the rule an index is counted under, as JSON",
    "  tickerz report <ticker>          the signed report of its newest print, as JSON (--period)",
    "  tickerz listing <ticker>         a market on the next print, ready to paste, as JSON",
    "  tickerz status                   whether every part of Tickerz is running",
    "  tickerz ops                      every API operation",
    "  tickerz api <operation> [name=value ...] [--body JSON]   call any operation, as JSON",
    "",
    "Add --json to any command for the API's answer as JSON.",
    'Examples: tickerz mints, tickerz ask "how many people were in nyc shelters", tickerz check jobs 64k',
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
        out.append(paint.dim(f"8 in 10: {num(nxt['p10'])} to {num(nxt['p90'])}. Display only."))
    out += ["", paint.dim(ix.get("url") or f"{SITE}/x/{slug}")]
    return out


def render_list(entries: Sequence[Dict[str, Any]], paint: Paint = Paint(False)) -> List[str]:
    rows = sorted(entries, key=lambda r: r["ticker"])
    tw = max([len(r["ticker"]) for r in rows] or [0]) + 1
    vals = [with_unit(r["latest_complete"]["value"], r.get("unit")) if (r.get("latest_complete") or {}).get("value") is not None else "on tickerz.com" for r in rows]
    vw = max([len(v) for v in vals] or [0])
    out = [f"{paint.brand(('$' + r['ticker']).ljust(tw + 1))} {v.rjust(vw)}  {paint.dim(r.get('name', ''))}" for r, v in zip(rows, vals)]
    return out + ["", paint.dim(f"{len(rows)} indexes. tickerz <ticker> for one. {SITE}/x")]


VALUE_FLAGS = {"period", "class", "limit", "body", "base-url"}


def parse(argv: Sequence[str]) -> Tuple[List[str], Dict[str, Any]]:
    """--name value and --name=value flags, and the words left over."""
    words: List[str] = []
    flags: Dict[str, Any] = {}
    i = 0
    argv = list(argv)
    while i < len(argv):
        a = argv[i]
        if a == "-h":
            flags["help"] = True
        elif a == "-v":
            flags["version"] = True
        elif a.startswith("--"):
            k, eq, v = a[2:].partition("=")
            if eq:
                flags[k] = v
            elif k in VALUE_FLAGS and i + 1 < len(argv):
                i += 1
                flags[k] = argv[i]
            else:
                flags[k] = True
        else:
            words.append(a)
        i += 1
    return words, flags


def short(s: str, n: int = 80) -> str:
    s = " ".join(str(s or "").split())
    return s if len(s) <= n else s[: n - 1].rsplit(" ", 1)[0] + "..."


VERDICTS = {"match": "Matches", "match_rounded": "Matches once rounded", "no_match": "Does not match", "unverified": "Cannot be checked"}


def render_board(body: Dict[str, Any], cls: Optional[str], paint: Paint) -> List[str]:
    rows = [a for a in body.get("assets") or [] if (not cls or a.get("class") == cls) and isinstance(a.get("score"), (int, float))]
    rows = sorted(rows, key=lambda a: -a["score"])[:15]
    if not rows:
        return [paint.dim("No scored assets right now.")]
    sw = max(len(r["symbol"]) for r in rows) + 1
    out = []
    for r in rows:
        mv = r.get("move_24h")
        mvs = f"{'+' if mv >= 0 else '-'}{abs(mv):.1f}%" if isinstance(mv, (int, float)) else ""
        vm = r.get("vol_mult")
        vms = f"{vm:.1f}x vol" if isinstance(vm, (int, float)) else ""
        out.append(f"{paint.brand(r['symbol'].ljust(sw))} {paint.bold(str(round(r['score'])).rjust(3))}  {mvs.rjust(7)}  {vms.rjust(9)}  {paint.dim(r.get('name', ''))}")
    when = f"As of {body['updated_at']}. " if body.get("updated_at") else ""
    return [paint.dim("Unusual trading score, 0 to 100, against each asset's own 30 days. Not a price signal."), "", *out, "", paint.dim(f"{when}{SITE}/terminal")]


def run(argv: Sequence[str], send: Optional[Send], out: Callable[[str], None], err: Callable[[str], None], color: bool, base_url: Optional[str] = None, write_bytes: Optional[Callable[[bytes], None]] = None) -> int:
    words, flags = parse(argv)
    as_json = bool(flags.get("json"))
    paint = Paint(color and not as_json)
    if flags.get("version"):
        out(__version__)
        return 0
    if flags.get("help") or not words:
        for line in HELP:
            out(line)
        return 0 if flags.get("help") else 1
    bu = flags.get("base-url") if isinstance(flags.get("base-url"), str) else base_url
    tz = Tickerz(base_url=bu, headers={"User-Agent": USER_AGENT}, max_retries=1, send=send)
    cmd, rest = words[0], words[1:]

    def dump(body: Any) -> None:
        out(json.dumps(body, indent=2, ensure_ascii=False))

    flag = lambda k: flags.get(k) if isinstance(flags.get(k), str) else None  # noqa: E731
    try:
        if cmd == "list":
            body = tz.list_indices()
            if as_json:
                dump(body)
            else:
                for line in render_list(body.get("indices") or [], paint):
                    out(line)
            return 0
        if cmd == "ask":
            q = " ".join(rest).strip()
            if len(q) < 2:
                err('tickerz: ask needs a question, for example: tickerz ask "how many memecoins launched yesterday"')
                return 1
            a = tz.get_number(q=q)
            if as_json:
                dump(a)
            elif a.get("status") == "answered":
                out(f"{paint.brand('$' + str(a.get('ticker')))}  {a.get('name', '')}")
                shown = a.get("display") or (num(a["value"]) if isinstance(a.get("value"), (int, float)) else "no number")
                out(f"{paint.bold(shown)}   {paint.dim(period_words(a.get('period') or '', a.get('period_kind')))}")
                if a.get("counts"):
                    out(paint.dim(a["counts"]))
                if a.get("page"):
                    out("")
                    out(paint.dim(a["page"]))
            elif a.get("ticker"):
                out(f"{paint.brand('$' + str(a.get('ticker')))}  {a.get('name', '')}")
                out(a.get("note") or "No number on file for that.")
                if a.get("page"):
                    out("")
                    out(paint.dim(a["page"]))
            else:
                out(a.get("note") or "No ticker counts that yet.")
                out(paint.dim("Name it as a number to count: tickerz api startNumber --body '{\"q\":\"...\",\"start\":true}'"))
            return 0
        if cmd == "check":
            if len(rest) < 2:
                err("tickerz: check needs a ticker and a number, for example: tickerz check jobs 64k")
                return 1
            ticker, claim = rest[0].lstrip("$"), " ".join(rest[1:]).strip()
            r = tz.check_number(claim=claim, ticker=ticker, period=flag("period"))
            if as_json:
                dump(r)
                return 0
            v = r.get("verdict")
            out(f"{paint.bold(VERDICTS.get(v, str(v)))}  {paint.dim(('$' + (r.get('ticker') or ticker.upper()) + ' ' + (r.get('period') or '')).rstrip())}")
            if r.get("matches"):
                out(paint.dim("against the " + r["matches"].replace("_", " ")))
            if r.get("page"):
                out(paint.dim(r["page"]))
            return 3 if v == "no_match" else 0
        if cmd == "search":
            q = " ".join(rest).strip()
            if len(q) < 2:
                err('tickerz: search needs words, for example: tickerz search "evictions in new york"')
                return 1
            r = tz.find_index(q, limit=int(flag("limit")) if flag("limit") else None)
            if as_json:
                dump(r)
                return 0
            found = r.get("indices") or []
            if not found:
                out("No index counts that yet. tickerz list shows every one.")
            for x in found:
                out(f"{paint.brand(('$' + str(x.get('ticker'))).ljust(12))} {x.get('name', '')}  {paint.dim(short(x.get('counts', '')))}")
            return 0
        if cmd == "board":
            body = tz.get_board()
            if as_json:
                dump(body)
            else:
                for line in render_board(body, flag("class"), paint):
                    out(line)
            return 0
        if cmd in ("asset", "rule", "report", "listing"):
            if not rest:
                err(f"tickerz: {cmd} needs a {'symbol, for example: tickerz asset BTC' if cmd == 'asset' else 'ticker, for example: tickerz ' + cmd + ' jobs'}")
                return 1
            ident = rest[0]
            if cmd == "asset":
                dump(tz.get_asset(ident))
            elif cmd == "rule":
                dump(tz.get_index_rule(ident))
            elif cmd == "listing":
                dump(tz.get_index_listing_kit(ident))
            else:
                dump(tz.get_index_report(ident, period=flag("period")))
            return 0
        if cmd == "status":
            st = tz.get_status()
            if as_json:
                dump(st)
                return 0
            out(f"{paint.bold(st.get('state') or 'unknown')}  {paint.dim('checked ' + str(st.get('checked_at') or ''))}")
            for c in st.get("checks") or []:
                state = c.get("state") or ("failing" if c.get("ok") is False else "ok" if c.get("ok") else "")
                detail = paint.dim("  " + c["detail"]) if c.get("detail") else ""
                out(f"  {str(c.get('id') or c.get('name') or '').ljust(12)} {state.ljust(7)}{detail}")
            out("")
            out(paint.dim(f"{SITE}/status"))
            return 0
        if cmd == "ops":
            for op, spec in OPERATIONS.items():
                price = paint.dim(f"  ${spec['paid']} a call") if spec["paid"] else ""
                out(f"{op.ljust(22)} {spec['method'].ljust(4)} {spec['path']}{price}")
            return 0
        if cmd == "api":
            if not rest or rest[0] not in OPERATIONS:
                err(f"tickerz: api needs an operation. tickerz ops lists all {len(OPERATIONS)}.")
                return 1
            op, spec = rest[0], OPERATIONS[rest[0]]
            path: Dict[str, str] = {}
            query: Dict[str, str] = {}
            for w in rest[1:]:
                k, eq, v = w.partition("=")
                if not eq or not re.fullmatch(r"[A-Za-z_]+", k):
                    err(f'tickerz: "{w}" is not name=value')
                    return 1
                (path if k in spec["path_params"] else query)[k] = v
            body = None
            if isinstance(flags.get("body"), str):
                try:
                    body = json.loads(flags["body"])
                except ValueError:
                    err("tickerz: --body is not JSON")
                    return 1
            kind = spec.get("response")
            text = kind == "text" or spec["path"].endswith(".csv")
            binary = kind == "binary"
            r = tz.request(op, path=path, query=query, body=body, text=text, binary=binary)
            if binary:
                if write_bytes:
                    write_bytes(r)
                else:
                    import base64

                    out(base64.b64encode(r).decode("ascii"))
            elif text:
                out(r.rstrip("\n"))
            else:
                dump(r)
            return 0
        slug = slug_of(cmd)
        if not slug:
            err(f'tickerz: "{cmd}" is not a ticker or a command. tickerz --help lists them.')
            return 1
        try:
            body = tz.get_index(slug)
        except TickerzError as e:
            if e.status == 404:
                err(f"tickerz: no index named {slug.upper()}. tickerz list shows every one.")
                return 1
            raise
        if not isinstance(body, dict) or not isinstance(body.get("ticker"), str):
            err(f"tickerz: {slug.upper()} could not be read just now. Try again in a minute.")
            return 2
        for line in ([json.dumps(body, indent=2, ensure_ascii=False)] if as_json else render_index(body, slug, paint)):
            out(line)
        return 0
    except PaymentRequiredError as e:
        err(f"tickerz: {e}")
        return 4
    except TickerzError as e:
        detail = (e.problem or {}).get("detail")
        if e.status == 404 and cmd != "api":
            err(f"tickerz: not found ({detail or 'HTTP 404'}).")
            return 1
        what = "the list" if cmd == "list" else cmd
        err(f"tickerz: {what} could not be read just now (HTTP {e.status}{': ' + detail if detail else ''}). Try again in a minute.")
        return 2
    except (urllib.error.URLError, OSError) as e:
        err(f"tickerz: could not reach tickerz.com ({getattr(e, 'reason', e)}).")
        return 2


def main(argv: Optional[Sequence[str]] = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # the sparkline and triangles on a Windows console
    color = sys.stdout.isatty() and not os.environ.get("NO_COLOR") and os.environ.get("TERM") != "dumb"
    return run(list(sys.argv[1:] if argv is None else argv), None, print, lambda s: print(s, file=sys.stderr), bool(color), write_bytes=lambda b: (sys.stdout.flush(), sys.stdout.buffer.write(b), sys.stdout.buffer.flush()))


if __name__ == "__main__":
    sys.exit(main())
