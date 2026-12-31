"""The tickerz command: the same output as the Node CLI (cli/node), from the public API, standard library only.

Rendering is pure (render_index, render_list) and the fetch is one function (fetch_json) the tests replace, so no
test reaches tickerz.com.
"""

from __future__ import annotations

import http.client
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Dict, List, NamedTuple, Optional, Sequence, Tuple

from . import __version__, receipt as rc
from .client import OPERATIONS
from .sdk import PaymentRequiredError, Send, Tickerz, TickerzError, response_kind, urllib_send

API = "https://tickerz.com/api/v1/indices"
SITE = "https://tickerz.com"
USER_AGENT = f"tickerz-cli/{__version__}"
BARS = "▁▂▃▄▅▆▇█"
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

HELP = [
    f"tickerz {__version__}: numbers about what people, cities, markets, the planet and the web do, from tickerz.com. No key.",
    "",
    "  tickerz <ticker>                 the newest number, its change, a sparkline and the forecast",
    "  tickerz list                     every index and its newest number",
    "  tickerz search <words>           the indexes that count something",
    '  tickerz ask "<question>"         any question about a number, answered from the record',
    "  tickerz check <ticker> <number>  does a claimed number match what was recorded (--period YYYY-MM-DD)",
    "  tickerz at <ticker> <day>        the number as it stood on a past day, before any later change (--period)",
    "  tickerz verify <ticker> [day]    check the signatures, the daily seal and the Bitcoin block of a number (--forecast, --series ID)",
    "  tickerz verify <file.json>       check a receipt someone gave you (--offline for no requests, - for standard input)",
    "  tickerz wait <ticker>            return when the next number is out (--every 300, --timeout 86400, in seconds)",
    "  tickerz board                    the Terminal: coins and US stocks furthest from their own normal (--class crypto|equity)",
    "  tickerz asset <symbol>           one asset's Virgil score, as JSON",
    "  tickerz rule <ticker>            the rule an index is counted under, as JSON",
    "  tickerz report <ticker>          the signed report of its newest number, as JSON (--period)",
    "  tickerz listing <ticker>         a market on the next number, ready to paste, as JSON",
    "  tickerz status                   whether every part of Tickerz is running",
    "  tickerz ops                      every API operation",
    "  tickerz api <operation> [name=value ...] [--body JSON]   call any operation, as JSON",
    "",
    "Add --json to any command for the API's answer as JSON.",
    "Exit codes: 0 yes or done, 1 not found, unclear or mistyped, 2 could not be read, 3 does not match or refused, 4 paid route, 5 no new number in time.",
    'Examples: tickerz mints, tickerz ask "how many people were in nyc shelters", tickerz check jobs 64k, tickerz verify mints',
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
    s = raw.strip().replace("$", "", 1).lower() if raw.strip().startswith("$") else raw.strip().lower()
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


def amount(scaled: str, decimals: int, trim: bool = False) -> str:
    """A signed whole number as people write it: "-600050" at 2 decimals is "-6,000.50". Digits are moved, never computed."""
    digits = scaled.replace("-", "").rjust(decimals + 1, "0")
    cut = len(digits) - decimals
    rest = digits[cut:].rstrip("0") if trim else digits[cut:]
    whole = re.sub(r"\B(?=(\d{3})+$)", ",", digits[:cut])
    return ("-" if scaled.startswith("-") else "") + whole + (f".{rest}" if rest else "")


def period_words(period: str, kind: Optional[str] = None) -> str:
    m = re.match(r"([0-9]{4})-([0-9]{2})-([0-9]{2})", period or "")
    if not m or not 1 <= int(m.group(2)) <= 12:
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


VALUE_FLAGS = {"period", "class", "limit", "body", "base-url", "series", "rule", "require", "save", "every", "timeout"}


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
            if k in flags:
                flags["twice"] = k  # the last would win, and a check asked for would not be made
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
    return [paint.dim("Virgil score, 0 to 100: how far each asset is from its own 30 day normal. Not a price signal."), "", *out, "", paint.dim(f"{when}{SITE}/terminal")]


MATCHES = {"first_print": "number first published", "revised": "revised number", "both": "number first published, never revised since", "recorded": "number on file"}
DAY = r"[0-9]{4}-[0-9]{2}(-[0-9]{2})?"


def plain(s: Any) -> str:
    """Text from a receipt or the API without control characters, so it cannot redraw the screen or add a line."""
    return "".join("?" if unicodedata.category(c) in ("Cc", "Cf", "Cs", "Zl", "Zp") else c for c in str("" if s is None else s))


def candidates(found: Optional[List[Dict[str, Any]]], paint: Paint) -> List[str]:
    """The indexes an unclear question may mean, one a line."""
    return [f"{paint.brand(('$' + str(x.get('ticker'))).ljust(12))} {x.get('name') or ''}  {paint.dim(short(x.get('counts') or ''))}" for x in found or []]


class Command(NamedTuple):
    tz: Tickerz
    out: Callable[[str], None]
    err: Callable[[str], None]
    paint: Paint
    json: bool
    words: List[str]
    flags: Dict[str, Any]
    send: Send
    stdin: Callable[[], str]
    sleep: Callable[[float], None]

    def text(self, k: str) -> Optional[str]:
        v = self.flags.get(k)
        return v if isinstance(v, str) else None

    def dump(self, body: Any) -> None:
        self.out(rc.text_json(body, indent=2))

    def misuse(self, most: int, known: Sequence[str]) -> Optional[str]:
        """What is wrong with the flags and words, or None. A flag dropped without a word would leave a check unmade."""
        if "twice" in self.flags:
            return f"--{self.flags['twice']} is given twice"
        for k, v in self.flags.items():
            if k not in ("json", "base-url", *known):
                return f"--{k} is not a flag of this command"
            if k in VALUE_FLAGS and not (isinstance(v, str) and v.strip()):
                return f"--{k} needs a value"
            if k not in VALUE_FLAGS and v is not True:
                return f"--{k} takes no value"
        return f'"{self.words[most]}" is one word too many' if len(self.words) > most else None

    def read(self, url: str) -> Tuple[int, bytes]:
        """Reads a URL in the exact bytes sent, for the parts of a receipt that are hashed."""
        status, _, raw = self.send("GET", url, {"User-Agent": USER_AGENT}, None, 30.0)
        return status, raw


def answer(c: Command, op: str, **args: Any) -> Any:
    """An answer read as plain JSON, so a part that is wrong is refused by its check, by name. None when it is not JSON."""
    text = c.tz.request(op, text=True, **args)
    return parts(lambda: rc.read_json(text))


def parts(build: Callable[[], Any]) -> Any:
    """A receipt made from an answer's parts, or None when one is not there."""
    try:
        return build()
    except (AttributeError, KeyError, RecursionError, TypeError, ValueError):
        return None


def forecast_receipt(c: Command, ticker: str, day: Optional[str]) -> Optional[Dict[str, Any]]:
    """A forecast's receipt, built from the signed forecast as https://tickerz.com/spec says, with the seal that stamps it when one does."""
    a = answer(c, "getVirgilReceipt", path={"ticker": ticker}, query={"day": day})
    f, seal = parts(lambda: a["receipt"]), None
    try:
        p = answer(c, "getIndexProof", query={"day": day})
        sealed = p.get("day") if isinstance(p, dict) else None
        if isinstance(sealed, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", sealed):
            status, raw = c.read(f"{c.tz.base_url}/virgil/sealed?day={sealed}")
            found = {**{k: p[k] for k in ("day", "digest_sha256", "canonical_json", "ots_proof_base64", "bitcoin_height") if k in p}, "forecasts": raw.decode("utf-8", errors="replace")}
            if status == 200 and (day or rc.holds_forecast(found, f)):
                seal = found
    except (TickerzError, OSError, http.client.HTTPException):
        if day:
            raise
    return parts(lambda: {
        "schema": rc.SCHEMA, "kind": "forecast", "subject": {"ticker": f["ticker"], "period": f["period"], "cadence": f["period_kind"]},
        "value": {"scaled": f["output"]["p50"], "decimals": f["output"]["decimals"], "unit": ""}, "rule": {k: f["inputs"]["rule"][k] for k in ("version", "hash")},
        "vintage": {"status": "forecast", "first_recorded": None, "first_published": None, "revisions": 0, "corrects": None, "finalizes": None},
        "source": {"reads": [], "run_root": None, "recount": None}, "proof": {"virgil": {"receipt": f, "hash": a["hash"], "signature": a["signature"], **({"signature_pq": a["signature_pq"]} if a.get("signature_pq") is not None else {})}}, "anchors": {"seal": seal, "factory_close": None},
    })


def series_receipt(c: Command, series: str, day: Optional[str]) -> Optional[Dict[str, Any]]:
    """The receipt of one found series' count in the close of a day, or the newest close."""
    a = answer(c, "getCrawlerClose", query={"series": series, "day": day})
    leaf = parts(lambda: a["leaf"])
    return parts(lambda: {
        "schema": rc.SCHEMA, "kind": "factory_count", "subject": {"ticker": leaf["id"] if leaf.get("code") is None else leaf["code"], "period": leaf["period"], "cadence": "day"},
        "value": {"scaled": str(leaf["value"]), "decimals": 0, "unit": "rows"}, "rule": {"version": 1, "hash": leaf["rule_sha256"]},
        "vintage": {"status": "counted", "first_recorded": None, "first_published": None, "revisions": 0, "corrects": None, "finalizes": None},
        "source": {"reads": [], "run_root": (a.get("run") or {}).get("root"), "recount": leaf["recount"]}, "proof": {"factory": {k: a[k] for k in ("canonical", "pq", "leaf", "proof")}},
        "anchors": {"seal": None, "factory_close": {"digest_sha256": a["digest_sha256"], "opentimestamps": a["opentimestamps"], "bitcoin_height": a["bitcoin_height"]}},
    })


def close_day(r: Dict[str, Any]) -> str:
    """The day a factory close was signed for, from the signed text itself."""
    try:
        return str(rc.read_json(r["proof"]["factory"]["canonical"])["day"])
    except (ValueError, KeyError, TypeError):
        return "an unreadable day"


ALIASES = {"PREDICT": "YESNO", "ONLYFANS": "GOON", "PORNTRAFFIC": "GOON"}
"""Old names an index still answers to."""


def is_other(r: Dict[str, Any], ticker: str, series: Optional[str], forecast: bool, day: Optional[str]) -> bool:
    """Whether a genuine receipt is for something other than what was asked."""
    if series is not None:
        return r["kind"] != "factory_count" or series not in (r["proof"]["factory"]["leaf"].get("id"), r["proof"]["factory"]["leaf"].get("code")) or (bool(day) and close_day(r) != day)
    if r["kind"] != ("forecast" if forecast else "print") or r["subject"]["ticker"] != ticker:
        return True
    if not day:
        return False
    if forecast:
        return (r["anchors"]["seal"] or {}).get("day") != day
    period, cadence = r["subject"]["period"], r["subject"]["cadence"]
    return cadence != "month" or period[:7] != day if len(day) == 7 else period != day


def verify(c: Command) -> int:
    out, err, paint = c.out, c.err, c.paint
    wrong = c.misuse(1 if "series" in c.flags or "period" in c.flags else 2, ["period", "series", "forecast", "offline", "save", "require", "rule"])
    if wrong is None and "series" in c.flags and "period" in c.flags and c.words:
        wrong = "give the day once"
    if wrong:
        err(f"tickerz: {wrong}. tickerz --help shows how")
        return 1
    series, forecast, offline = c.text("series"), c.flags.get("forecast") is True, c.flags.get("offline") is True
    named = series is None
    word = lambda i: c.words[i] if len(c.words) > i else None  # noqa: E731
    what = word(0) if named else series
    day = c.text("period") or word(1 if named else 0)
    is_file = named and bool(what) and (what == "-" or str(what).endswith(".json"))
    if not what or (day and (is_file or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}" if forecast or not named else DAY, day))) or (forecast and (is_file or not named)):
        err("tickerz: verify needs a ticker and maybe a day, or a receipt file, for example: tickerz verify mints, tickerz verify mints 2026-12-26, tickerz verify receipt.json")
        return 1
    slug = "" if is_file or not named else slug_of(what)
    if slug is None:
        err(f'tickerz: "{what}" is not a ticker.')
        return 1
    rule, require = c.text("rule"), [s.strip() for s in (c.text("require") or "").split(",") if s.strip()]
    if "rule" in c.flags and not re.fullmatch(r"[0-9a-f]{64}", rule or ""):
        err("tickerz: --rule takes a SHA-256: 64 lowercase hex characters")
        return 1
    if "require" in c.flags and (not require or not all(re.fullmatch(r"[a-z_]+", x) for x in require)):
        err("tickerz: --require takes the names of checks, for example --require bitcoin_stamp,cosignatures")
        return 1
    if offline and not is_file:
        err("tickerz: --offline needs a saved receipt: tickerz verify mints --save receipt.json, then tickerz verify receipt.json --offline")
        return 1

    receipt: Any
    if is_file:
        try:
            if what == "-":
                raw = c.stdin()
            else:
                with open(what, encoding="utf-8") as fh:
                    raw = fh.read()
        except (OSError, UnicodeDecodeError):
            err(f"tickerz: {what} could not be opened.")
            return 1
        try:
            receipt = rc.read_json(raw)
        except ValueError:
            err(f"tickerz: {'standard input' if what == '-' else what} could not be read as JSON.")
            return 1
        # The API wraps a receipt; a saved file may hold either. A body that is a receipt itself is never unwrapped.
        if isinstance(receipt, dict) and "receipt" in receipt and "schema" not in receipt:
            receipt = receipt["receipt"]
    elif series is not None:
        receipt = series_receipt(c, series, day)
    elif forecast:
        receipt = forecast_receipt(c, slug, day)
    else:
        a = answer(c, "getIndexReceipt", path={"ticker": slug}, query={"period": day})
        receipt = parts(lambda: a["receipt"])
    save = c.text("save")
    if save is not None:
        try:
            with open(save, "w", encoding="utf-8") as fh:
                fh.write(rc.text_json(receipt, indent=1) + "\n")
        except OSError:
            err(f"tickerz: {save} could not be written.")
            return 1

    # Text inside an answer is not a receipt: only the object printed below is checked.
    if isinstance(receipt, str):
        receipt = None
    r = None if rc.shape_problem(receipt) else receipt
    # A forecast carries no day it was made. Only the day's seal shows it, and only the copy on GitHub shows the seal is real.
    need = [*require, *(["seal_mirrored"] if forecast and day else [])]
    options: Dict[str, Any] = {"recount_keys": rc.RECOUNT_KEYS, "rule_hash": rule, "require": need}
    v = rc.check_receipt(receipt, **options, mirror=rc.Mirror(None)) if offline else rc.confirm_receipt(receipt, c.read, **options)
    other = bool(r) and not is_file and is_other(r, ALIASES.get(slug.upper(), slug.upper()), series, forecast, day)
    ok = v.ok and bool(r) and not other
    # A forecast's unit is not signed, so it is left out here and below.
    unit = r["value"]["unit"] if r and r["kind"] != "forecast" else ""
    if c.json:
        c.dump({"ok": ok, "anchored": v.anchored and ok, "kind": r and r["kind"], "subject": r and {k: r["subject"][k] for k in ("ticker", "period", "cadence")}, "value": r and {"scaled": r["value"]["scaled"], "decimals": r["value"]["decimals"], "unit": unit}, "status": r and r["vintage"]["status"], "checks": [x._asdict() for x in v.checks]})
        return 0 if ok else 3
    if r:
        signed = {"signature", "fields_match"} <= {x.id for x in v.checks if x.status == "pass"}
        f = r["proof"]["virgil"]["receipt"]["output"] if r["kind"] == "forecast" else None
        span = f if f and signed and all(isinstance(f.get(k), str) and re.fullmatch(r"-?[0-9]{1,19}", f[k]) for k in ("p10", "p90")) else None
        n = lambda s: amount(s, r["value"]["decimals"], f is not None)  # noqa: E731
        when = f"{period_words(r['subject']['period'], r['subject']['cadence'])}, {r['vintage']['status']}"
        out(f"{paint.brand(plain('$' + r['subject']['ticker']))}  {paint.bold(plain((n(r['value']['scaled']) + ' ' + unit).strip()))}   {paint.dim(plain(when))}")
        if span:
            out(paint.dim(plain(f"8 in 10: {n(span['p10'])} to {n(span['p90'])}")))
        out("")
    for x in v.checks:
        out(f"{paint.up('pass') if x.status == 'pass' else paint.down('fail') if x.status == 'fail' else paint.dim('skip')}  {x.id.ljust(16)} {paint.dim(plain(x.detail))}")
    out("")
    failed = [x.id for x in v.checks if x.status == "fail"]
    if other and not failed:
        seal = r["anchors"]["seal"]
        dated = "" if not forecast or not day else f", sealed on {seal['day']}" if seal else ", with no seal to show the day it was made"
        got = f"${r['subject']['ticker']} {r['subject']['period'] if named else 'in the close of ' + close_day(r)}{dated}"
        asked = plain(series if series is not None else "$" + slug.upper()) + (f" {day}" if day else "")
        out(f"{paint.bold('Refused.')} You asked for {asked} and this receipt is for {plain(got)}.")
        return 3
    if not ok:
        out(f"{paint.bold('Refused.')} " + (f"Failed: {', '.join(failed)}." if failed else f"Needed and not passed: {plain('; '.join(rc.unmet(v.checks, need)))}."))
        return 3
    noun = "forecast" if r["kind"] == "forecast" else "number"
    skipped = sum(x.status == "skip" for x in v.checks)
    out(f"{paint.bold('Accepted.')} Tickerz signed this {noun} and no check failed.{' A Bitcoin block holds it.' if v.anchored else ''} {skipped} skipped, with the reason beside each.")
    out(paint.dim(f"This shows that Tickerz published the {noun}{', and that it existed by the time of that block' if v.anchored else ''}. It does not show that {'it will be right' if noun == 'forecast' else 'the source was right'}."))
    return 0


def at(c: Command) -> int:
    wrong = c.misuse(2, ["period"])
    if wrong:
        c.err(f"tickerz: {wrong}. tickerz --help shows how")
        return 1
    out, paint = c.out, c.paint
    slug = slug_of(c.words[0]) if c.words else None
    day = c.words[1] if len(c.words) > 1 else ""
    if not slug or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", day):
        c.err("tickerz: at needs a ticker and a past day, for example: tickerz at jobs 2026-12-10")
        return 1
    a = c.tz.request("getNumberAt", query={"ticker": slug, "as_of": day, "period": c.text("period")})
    if c.json:
        c.dump(a)
        return 0 if a.get("known") is True else 1
    out(f"{paint.brand('$' + str(a.get('ticker')))}  {a.get('name') or ''}")
    if a.get("known") is not True:
        out(a.get("why") or "No number is on record for that day.")
        return 1
    out(f"{paint.bold(a['text'])}   {paint.dim(a['period_words'] + ', on record ' + period_words(a['as_of']))}")
    out(paint.dim(f"Recorded {period_words(a['recorded_on'])}. {'The number first published.' if a.get('as_first_published') else 'Changed since it was first published.'}"))
    since = a.get("since") or {}
    out(f"Now {paint.bold(since['now']['text'])}, changed {period_words(since['now']['day'])}" if since.get("changed") else "Unchanged since.")
    out("")
    block = f"In Bitcoin block {a['proof']['bitcoin_height']}. " if a["proof"].get("bitcoin_height") else ""
    out(paint.dim(f"{block}A backtest can use it from {str(a['proof']['stamped_at'])[:16].replace('T', ' ')} UTC."))
    out(paint.dim(a["proof"]["url"]))
    return 0


def wait(c: Command) -> int:
    wrong = c.misuse(1, ["period", "every", "timeout"])
    if wrong:
        c.err(f"tickerz: {wrong}. tickerz --help shows how")
        return 1
    slug = slug_of(c.words[0]) if c.words else None
    if not slug:
        c.err("tickerz: wait needs a ticker, for example: tickerz wait mints")
        return 1
    count = lambda k, d: d if k not in c.flags else int(c.text(k)) if re.fullmatch(r"[0-9]{1,9}", c.text(k) or "") else 0  # noqa: E731
    every, most = count("every", 300), count("timeout", 86_400)
    if every < 60 or most < 1:
        c.err("tickerz: --every takes 60 seconds or more, and --timeout takes seconds")
        return 1
    want = c.text("period")
    if want and not re.fullmatch(DAY, want):
        c.err("tickerz: --period takes YYYY-MM-DD, or YYYY-MM for a monthly index")
        return 1
    had: Optional[str] = None
    waited = 0
    while True:
        body: Optional[Dict[str, Any]] = None
        try:
            body = c.tz.get_index(slug)
        except (TickerzError, OSError, ValueError, http.client.HTTPException) as e:
            # One bad read in a long wait is not an answer. An unknown ticker is, and so is a first read that fails.
            if had is None or (isinstance(e, TickerzError) and e.status == 404):
                raise
        period = ((body or {}).get("latest_complete") or {}).get("period") or ""
        if body and (period[: len(want)] >= want if want else had is not None and period > had):
            if c.json:
                c.dump(body)
            else:
                for line in render_index(body, slug, c.paint):
                    c.out(line)
            return 0
        if had is None:
            had = period
            until = want or f"after {period_words(period, (body or {}).get('period')) if period else 'its first number'}"
            c.err(f"Waiting for ${slug.upper()} {until}, reading every {every} seconds.")
        step = min(every, most - waited)
        if step <= 0:
            c.err(f"tickerz: no new number for ${slug.upper()} in {most} seconds.")
            return 5
        c.sleep(step)
        waited += step


def run(argv: Sequence[str], send: Optional[Send], out: Callable[[str], None], err: Callable[[str], None], color: bool, base_url: Optional[str] = None, write_bytes: Optional[Callable[[bytes], None]] = None, stdin: Callable[[], str] = lambda: sys.stdin.read(), sleep: Callable[[float], None] = time.sleep) -> int:
    words, flags = parse(argv)
    as_json = bool(flags.get("json"))
    say, warn = out, err
    err = lambda s: warn(plain(s))  # noqa: E731
    # JSON and api answers go out as they are. In lines for a person, only a colour may start with an escape.
    if not as_json and words[:1] != ["api"]:
        out = lambda s: say("".join(x if i % 2 else plain(x) for i, x in enumerate(re.split(r"(\x1b\[[0-9;]*m|\n)", s))))  # noqa: E731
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
    command = Command(tz, out, err, paint, as_json, rest, flags, send or urllib_send, stdin, sleep)

    def dump(body: Any) -> None:
        out(rc.text_json(body, indent=2))

    flag = lambda k: flags.get(k) if isinstance(flags.get(k), str) else None  # noqa: E731
    try:
        if cmd in ("verify", "at", "wait"):
            return {"verify": verify, "at": at, "wait": wait}[cmd](command)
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
            elif a.get("candidates"):
                out("More than one index could answer that. Ask again with one ticker:")
                for line in candidates(a["candidates"], paint):
                    out(line)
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
            v = r.get("verdict")
            code = 0 if v in ("match", "match_rounded") else 3 if v == "no_match" else 1
            if as_json:
                dump(r)
                return code
            shown = "$" + (r.get("ticker") or ticker.upper())
            if v is None:
                out(f"{paint.bold('Not compared')}  {paint.dim(shown)}")
                if r.get("namesake"):
                    out(r["namesake"])
                if r.get("candidates"):
                    out("Which of these is it?")
                    for line in candidates(r["candidates"], paint):
                        out(line)
                return code
            card, recorded = r.get("card") or {}, (r.get("recorded") or {}).get("value")
            now, first = card.get("current") or (num(recorded) if isinstance(recorded, (int, float)) else None), card.get("first_print")
            out(f"{paint.bold(VERDICTS.get(v, str(v)))}  {paint.dim((shown + ' ' + (card.get('period') or r.get('period') or '')).rstrip())}")
            if now:
                out(f"The number is {paint.bold(now)}" + (f", first published as {paint.bold(first)}" if first and first != now else ""))
            if r.get("matches"):
                out(paint.dim("against the " + MATCHES.get(r["matches"], r["matches"])))
            for k in ("namesake", "page"):
                if r.get(k):
                    out(paint.dim(r[k]))
            return code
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
            kind = response_kind(op, query.get("format"))
            r = tz.request(op, path=path, query=query, body=body)
            if kind == "binary":
                if write_bytes:
                    write_bytes(r)
                else:
                    import base64

                    out(base64.b64encode(r).decode("ascii"))
            elif isinstance(r, str) and kind != "json":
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
        detail = detail if isinstance(detail, str) else None
        if e.status == 404 and cmd != "api":
            err(f"tickerz: not found ({detail or 'HTTP 404'}).")
            return 1
        what = "the list" if cmd == "list" else cmd
        err(f"tickerz: {what} could not be read just now (HTTP {e.status}{': ' + detail if detail else ''}). Try again in a minute.")
        return 2
    except (OSError, http.client.HTTPException) as e:
        err(f"tickerz: could not reach tickerz.com ({getattr(e, 'reason', e)}).")
        return 2


def main(argv: Optional[Sequence[str]] = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # the sparkline and triangles on a Windows console
    color = sys.stdout.isatty() and not os.environ.get("NO_COLOR") and os.environ.get("TERM") != "dumb"
    return run(list(sys.argv[1:] if argv is None else argv), None, print, lambda s: print(s, file=sys.stderr), bool(color), write_bytes=lambda b: (sys.stdout.flush(), sys.stdout.buffer.write(b), sys.stdout.buffer.flush()))


if __name__ == "__main__":
    sys.exit(main())
