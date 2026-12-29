"""Signed answers. tickerz.com signs most open JSON answers to a GET (RFC 9421, Ed25519) over two of the answer's own
headers: Content-Location, the address it is for, and Unencoded-Digest, the SHA-256 of its body. Whoever holds a copy
can check that Tickerz sent it and that nothing changed. It does not say that a number is right.
Standard library only."""

from __future__ import annotations

import base64
import binascii
import datetime
import hashlib
import re
import urllib.parse
from typing import Any, Dict, List, Mapping, NamedTuple, Optional, Sequence, Tuple

from ._ed25519 import verify

# Where the public key is. Fetch it from here, or keep the one you fetched: a key that came with a copy proves nothing.
ANSWER_KEYS_URL = "https://tickerz.com/.well-known/http-message-signatures-directory"
ANSWER_HEADERS = ("content-location", "unencoded-digest", "signature-input", "signature")

_WORDS = {
    "unsigned": "the answer carries no Tickerz signature",
    "other_address": "the signature is for another address",
    "altered": "the body is not the one that was signed",
    "unknown_key": "the signature names a key that is not in the list",
    "bad_signature": "the signature does not match",
}

_INPUT = re.compile(r'(?:^|,\s*)tickerz=(\("content-location" "unencoded-digest"\);created=([0-9]{1,12});keyid="([A-Za-z0-9_-]+)";alg="ed25519";tag="tickerz-answer")(?=\s*(?:,|$))')
_SIGNATURE = re.compile(r"(?:^|,\s*)tickerz=:([A-Za-z0-9+/]{86}==):(?=\s*(?:,|$))")


class AnswerCheckError(Exception):
    """An answer that did not pass its check. reason is unsigned, other_address, altered, unknown_key or bad_signature."""

    def __init__(self, operation: str, reason: str) -> None:
        super().__init__(f"{operation}: {_WORDS[reason]}")
        self.operation = operation
        self.reason = reason


class AnswerCheck(NamedTuple):
    """What check_answer found. reason is None when ok; address, signed_at and key are None when not."""

    ok: bool
    reason: Optional[str] = None
    address: Optional[str] = None
    signed_at: Optional[str] = None
    key: Optional[Dict[str, str]] = None


class SignedAnswer(NamedTuple):
    """An answer that passed its check. Keep saved, and the key apart from it, to check the copy again with check_answer."""

    data: Any
    saved: Dict[str, Any]
    key: Dict[str, str]
    address: str
    signed_at: str


def _parts(address: str) -> Optional[Tuple[List[str], List[Tuple[str, str]]]]:
    """The parts of an address that say which answer it is. A version alias and the spelling of an escape do not."""
    try:
        u = urllib.parse.urlsplit(address)
        path = re.sub(r"^/api/v1(?=/|\Z)", "/api", u.path)
        if not path.startswith("/api/"):
            return None
        return [urllib.parse.unquote(s, errors="strict") for s in path.split("/")], urllib.parse.parse_qsl(u.query, keep_blank_values=True)
    except ValueError:
        return None


def check_answer(saved: Mapping[str, Any], keys: Sequence[Mapping[str, str]]) -> AnswerCheck:
    """Checks a copy (url, body, headers) against keys you trust. No request is made."""
    h = {str(k).lower(): str(v) for k, v in saved["headers"].items()}
    address, digest = h.get("content-location"), h.get("unencoded-digest")
    given = _INPUT.search(h.get("signature-input", ""))
    signature = _SIGNATURE.search(h.get("signature", ""))
    if not address or not digest or not given or not signature:
        return AnswerCheck(False, "unsigned")
    params, created, kid = given.groups()

    asked = _parts(saved["url"])
    if not address.startswith("https://tickerz.com/api/") or asked is None or asked != _parts(address):
        return AnswerCheck(False, "other_address")

    found = base64.b64encode(hashlib.sha256(saved["body"].encode("utf-8", errors="surrogatepass")).digest()).decode()
    if digest != f"sha-256=:{found}:":
        return AnswerCheck(False, "altered")

    key = next((k for k in keys if k["kid"] == kid), None)
    if key is None:
        return AnswerCheck(False, "unknown_key")
    base = f'"content-location": {address}\n"unencoded-digest": {digest}\n"@signature-params": {params}'
    try:
        public = base64.urlsafe_b64decode(key["x"] + "=" * (-len(key["x"]) % 4))
    except (binascii.Error, ValueError):
        return AnswerCheck(False, "bad_signature")
    if not verify(public, base.encode("utf-8"), base64.b64decode(signature.group(1))):
        return AnswerCheck(False, "bad_signature")
    signed_at = datetime.datetime.fromtimestamp(int(created), datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    return AnswerCheck(True, None, address, signed_at, {"kid": key["kid"], "x": key["x"]})
