"""The Tickerz client for Python. Every route in https://tickerz.com/openapi.json is a method, named by its operationId
in snake_case (client.py is generated from the spec). Standard library only. Public reads need no key. Paid reads
raise PaymentRequiredError with their price until a payment header is attached.

    from tickerz import Tickerz
    tz = Tickerz()
    mints = tz.get_index("MINTS")
    answer = tz.get_number(q="how many memecoins launched yesterday")
"""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Dict, Mapping, Optional, Tuple

from . import __version__
from .client import OPERATIONS, Operations

DEFAULT_BASE_URL = "https://tickerz.com/api/v1"

# (method, url, headers, body, timeout) -> (status, response headers with lower-case names, body bytes)
Send = Callable[[str, str, Dict[str, str], Optional[bytes], float], Tuple[int, Dict[str, str], bytes]]


def response_kind(op: str, format_: Any) -> str:
    spec = OPERATIONS[op]
    if isinstance(format_, str):
        return spec.get("format_responses", {}).get(format_, spec["response"])
    return spec["response"]


def urllib_send(method: str, url: str, headers: Dict[str, str], body: Optional[bytes], timeout: float) -> Tuple[int, Dict[str, str], bytes]:
    """The default transport: one request with urllib."""
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 (the base URL is https by default)
            return r.status, {k.lower(): v for k, v in r.headers.items()}, r.read()
    except urllib.error.HTTPError as e:
        return e.code, {k.lower(): v for k, v in (e.headers or {}).items()}, e.read()


class TickerzError(Exception):
    """Any answer that is not a success. problem is the RFC 9457 body the API sends on every 4xx and 5xx."""

    def __init__(self, status: int, problem: Optional[Dict[str, Any]], body: str, op: str) -> None:
        detail = (problem or {}).get("detail") or (problem or {}).get("title") or f"HTTP {status}"
        super().__init__(f"{op}: {detail}")
        self.status = status
        self.problem = problem
        self.body = body


class PaymentRequiredError(TickerzError):
    """A paid route called without payment. price is the dollar amount from openapi.json; challenge is the 402 body."""

    def __init__(self, body: str, op: str, price: Optional[str], www_authenticate: Optional[str]) -> None:
        super().__init__(402, None, body, op)
        try:
            self.challenge: Any = json.loads(body)
        except ValueError:
            self.challenge = body
        self.price = price
        self.www_authenticate = www_authenticate
        terms = f" (${price} a call over x402 or MPP, terms at https://tickerz.com/.well-known/x402)" if price else ""
        self.args = (f"{op}: payment required{terms}",)


class Tickerz(Operations):
    """The client. base_url defaults to TICKERZ_BASE_URL or https://tickerz.com/api/v1; api_key to TICKERZ_API_KEY
    (no free route needs one). headers go on every request, for example a PAYMENT-SIGNATURE for a paid route."""

    def __init__(
        self,
        base_url: Optional[str] = None,
        api_key: Optional[str] = None,
        headers: Optional[Mapping[str, str]] = None,
        timeout: float = 30.0,
        max_retries: int = 2,
        send: Optional[Send] = None,
    ) -> None:
        self.base_url = (base_url or os.environ.get("TICKERZ_BASE_URL") or DEFAULT_BASE_URL).rstrip("/")
        self.api_key = api_key or os.environ.get("TICKERZ_API_KEY") or None
        self.headers = dict(headers or {})
        self.timeout = timeout
        self.max_retries = max_retries
        self._send = send or urllib_send

    def url(self, op: str, path: Optional[Dict[str, str]] = None, query: Optional[Dict[str, Any]] = None) -> str:
        """The URL an operation would call, with path and query filled in."""
        spec = OPERATIONS[op]
        p = spec["path"]
        for name in spec["path_params"]:
            v = (path or {}).get(name)
            if v is None or v == "":
                raise TypeError(f"{op}: {name} is required")
            p = p.replace("{" + name + "}", urllib.parse.quote(str(v).lstrip("$"), safe=""))
        q = {k: ("true" if v is True else "false" if v is False else str(v)) for k, v in (query or {}).items() if v is not None}
        return f"{self.base_url}{p}" + (f"?{urllib.parse.urlencode(q)}" if q else "")

    def _request(self, op: str, path: Optional[Dict[str, str]] = None, query: Optional[Dict[str, Any]] = None, body: Any = None, text: bool = False, binary: bool = False) -> Any:
        if op not in OPERATIONS:
            raise TypeError(f"tickerz: no operation {op}")
        spec = OPERATIONS[op]
        url = self.url(op, path, query)
        kind = "binary" if binary else "text" if text else response_kind(op, (query or {}).get("format"))
        accept = {"binary": "application/octet-stream, application/vnd.opentimestamps.ots, */*", "text": "text/csv, text/plain, */*"}
        headers = {"Accept": accept.get(kind, "application/json, application/x-ndjson"), "User-Agent": f"tickerz-python/{__version__}"}
        headers.update(self.headers)
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        attempt = 0
        while True:
            status, rh, raw = self._send(spec["method"], url, headers, data, self.timeout)
            if 200 <= status < 300 and kind == "binary":
                return raw
            txt = raw.decode("utf-8", errors="replace")
            if 200 <= status < 300:
                if kind == "text":
                    return txt
                if any(k in (rh.get("content-type") or "").lower() for k in ("ndjson", "jsonl")):
                    return [json.loads(line) for line in txt.splitlines() if line.strip()]
                return json.loads(txt) if txt else None
            if status == 402:
                raise PaymentRequiredError(txt, op, spec["paid"], rh.get("www-authenticate"))
            if (status == 429 or status >= 500) and attempt < self.max_retries:
                try:
                    wait = min(float(rh.get("retry-after") or 0), 30.0)
                except ValueError:
                    wait = 0.0
                time.sleep(wait if wait > 0 else 0.5 * (2 ** attempt))
                attempt += 1
                continue
            try:
                problem = json.loads(txt)
                if not isinstance(problem, dict):
                    problem = None
            except ValueError:
                problem = None
            raise TickerzError(status, problem, txt, op)

    def request(self, op: str, path: Optional[Dict[str, str]] = None, query: Optional[Dict[str, Any]] = None, body: Any = None, text: bool = False, binary: bool = False) -> Any:
        """Calls one operation by its operationId (camelCase, as in openapi.json)."""
        return self._request(op, path=path, query=query, body=body, text=text, binary=binary)
