"""Check a Tickerz receipt (schema tickerz-receipt/2, https://tickerz.com/spec) with the standard library only.

    from tickerz import check_receipt
    v = check_receipt(receipt)     # no request is made
    v.ok, v.checks

The keys are pinned below, so the server is not trusted for them. It gives the answer src/receipt.ts in
tickerzhq/tickerz-open gives on every check: cli/python/tests/test_receipt.py and cli/node/test/receipt.test.mjs hold
both to the same frozen receipts. Three checks need that repo's records and are "skip" here: source_tls,
first_published, and before_number when no seal here holds the number. A check that cannot run is never "pass".
"""

from __future__ import annotations

import base64
import datetime
import hashlib
import http.client
import json
import math
import re
from typing import Any, Callable, Dict, List, NamedTuple, Optional, Sequence, Tuple

from . import _ed25519, _mldsa

SCHEMA = "tickerz-receipt/2"
KINDS = ("print", "forecast", "factory_count")
PUBLISHER = "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE"
"""The key that signs every number, base58 (Ed25519). Also at https://tickerz.com/.well-known/tickerz-signer.json."""
MOST_COSIGNATURES = 16
"""More than anyone has given. A longer list is refused before any of it is checked."""
PQ_KEYS = ("d3d457fcf7cd83ed13a9654de4ea05c77ba78651b603b568675c54429c0c563f",)
"""SHA-256 of the publisher's ML-DSA-65 key."""
CLOSE_KEY = "c215a5f13466db6c07e299bad094ddff023ec57f63da21133fc8965deeae920a"
"""SHA-256 of the ML-DSA-65 key that signs a factory close."""
RECOUNT_KEYS = ("7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3",)
"""The public recount in tickerzhq/tickerz-open."""

REPORT_PREFIX, COSIGN_PREFIX, FORECAST_PREFIX = b"tickerz-report-v1:", b"tickerz-cosign-v1:", b"tickerz-virgil-receipt-v1:"
CLOSE_CONTEXT = "tickerz-factory-close-v1"
FORECASTS_FILE, FORECASTS_SCHEMA = "virgil-forecasts.json", "tickerz-virgil-forecasts/1"
STATUSES = ("provisional", "final", "corrected", "counted", "forecast")
SEALED_UNDER = {"GOON": "GOON.CRUX", "TILT": "TILT.NY", "MODELS": "MODELS.OR"}
"""Indexes a seal holds under another name. The bare name in a seal is a retired index."""
MAX_SAFE = 2**53 - 1
MAX_DEPTH = 100


class Check(NamedTuple):
    id: str
    status: str
    """pass, fail or skip."""
    detail: str


class Verdict(NamedTuple):
    ok: bool
    """No check failed, the publisher's signature passed, and so did every required check."""
    anchored: bool
    """A Bitcoin block that was read holds the number. Only confirm_receipt sets it."""
    checks: List[Check]


class Mirror(NamedTuple):
    """The copy of a daily seal kept in tickerzhq/tickerz-open: its digest, "" when it should be there and is not, or None
    when that day has none yet."""

    digest: Optional[str]


class _Missing:
    pass


MISSING = _Missing()


# JSON as JavaScript reads it, since that is what wrote it.


def _js(v: Any) -> Any:
    if isinstance(v, bool) or v is None or isinstance(v, str):
        return v
    if isinstance(v, int):
        return v if abs(v) <= MAX_SAFE else _whole(str(v))
    if isinstance(v, float):
        return int(v) if v.is_integer() and abs(v) <= MAX_SAFE else v
    if isinstance(v, (list, tuple)):
        return [_js(x) for x in v]
    if isinstance(v, dict):
        return {k: _js(x) for k, x in v.items()}
    raise TypeError(type(v).__name__)


def _no_constant(name: str) -> Any:
    raise ValueError(name)


def _whole(digits: str) -> Any:
    """A whole number as JavaScript holds it: exact to 2^53, the nearest float past that, infinite past the largest one."""
    if len(digits) <= 16:
        return int(digits)
    x = float(digits)
    return int(x) if abs(x) <= MAX_SAFE else x


def _shallow(v: Any, left: int = MAX_DEPTH) -> bool:
    if not isinstance(v, (dict, list, tuple)):
        return True
    return left > 0 and all(_shallow(x, left - 1) for x in (v.values() if isinstance(v, dict) else v))


def read_json(text: str) -> Any:
    """JSON no more than MAX_DEPTH levels deep, the same limit in the Node package. Raises ValueError on anything else. No real receipt is a tenth as deep."""
    try:
        v = json.loads(text, parse_constant=_no_constant, parse_int=_whole)
        if _shallow(v):
            return _js(v)
    except RecursionError:
        pass
    raise ValueError("nested too deeply")


_LONE = re.compile("[\ud800-\udfff]")


def text_json(v: Any, **options: Any) -> str:
    """json.dumps as JavaScript writes it: half of a surrogate pair is an escape, never a character no encoder takes."""
    return _LONE.sub(lambda m: f"\\u{ord(m[0]):04x}", json.dumps(_finite(v), ensure_ascii=False, **options))


def _finite(v: Any) -> Any:
    """1e400 is Infinity in JavaScript too, and written as null."""
    if isinstance(v, dict):
        return {k: _finite(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_finite(x) for x in v]
    return None if isinstance(v, float) and not math.isfinite(v) else v


def _utf8(s: str) -> bytes:
    return _LONE.sub("\ufffd", s).encode("utf-8")


def _obj(v: Any) -> bool:
    return isinstance(v, dict)


def _int(v: Any) -> bool:
    """Number.isInteger: 1e300 is one."""
    return isinstance(v, int) and not isinstance(v, bool) or isinstance(v, float) and v.is_integer()


def _num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _text(v: Any) -> bool:
    return isinstance(v, str) and len(v) > 0


def _text_or_null(v: Any) -> bool:
    return v is None or isinstance(v, str)


def _int_or_null(v: Any) -> bool:
    return v is None or _int(v)


def _hex64(v: Any) -> bool:
    return isinstance(v, str) and re.fullmatch(r"[0-9a-f]{64}", v) is not None


def _get(o: Any, k: str) -> Any:
    return o.get(k, MISSING) if isinstance(o, dict) else MISSING


def _same(a: Any, b: Any) -> bool:
    """=== on JSON values: True is not 1."""
    if isinstance(a, bool) or isinstance(b, bool):
        return a is b
    return a is b or (not isinstance(a, (dict, list)) and a == b)


def _same_json(a: Any, b: Any) -> bool:
    return _safe(lambda: json.dumps(_finite(a), sort_keys=True) == json.dumps(_finite(b), sort_keys=True)) is True


def _safe(fn: Callable[[], Any]) -> Any:
    """A function that raises on malformed input is a failed check, not a crash."""
    try:
        return fn()
    except (ArithmeticError, AttributeError, IndexError, KeyError, RecursionError, TypeError, ValueError):
        return None


def canonical_json(v: Any) -> str:
    """The one text of a value: sorted keys, no space, whole numbers only."""
    if v is None or isinstance(v, (str, bool)):
        return text_json(v)
    if _int(v) and abs(v) <= MAX_SAFE:
        return str(v)
    if isinstance(v, list):
        return "[" + ",".join(canonical_json(x) for x in v) + "]"
    if isinstance(v, dict):
        keys = sorted(v, key=lambda k: k.encode("utf-16-be", "surrogatepass"))
        return "{" + ",".join(f"{text_json(k)}:{canonical_json(v[k])}" for k in keys) + "}"
    raise ValueError("canonical_type")


def _sha(data: Any) -> str:
    return hashlib.sha256(_utf8(data) if isinstance(data, str) else data).hexdigest()


def _hash(v: Any) -> str:
    return _sha(canonical_json(v))


def scaled(value: float, decimals: int) -> str:
    """4.2 at 1 decimal is "42". Rounds half away from zero, as the rulebook does."""
    x = float(f"{abs(value) * 10.0**decimals:.15g}")
    n = math.floor(x + 0.5) if x < 2**52 else int(x)
    if n > MAX_SAFE:
        raise ValueError("scaled_too_large")
    return str(-n if value < 0 and n else n)


def _b64(s: str) -> bytes:
    return base64.b64decode(s, validate=True)


ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def _base58(s: str) -> bytes:
    n = 0
    for c in s:
        n = n * 58 + ALPHABET.index(c)
    zeros = len(s) - len(s.lstrip("1"))
    return bytes(zeros) + n.to_bytes((n.bit_length() + 7) // 8, "big")


def _signed(hash_hex: Any, sig: Any, prefix: bytes) -> bool:
    """Whether sig is the Ed25519 signature of the prefix and the hash's 32 bytes, by the key it names."""

    def test() -> bool:
        if not _hex64(hash_hex) or len(sig["signature"]) > 100 or len(sig["by"]) > 50:
            return False
        return _ed25519.verify(_base58(sig["by"]), prefix + bytes.fromhex(hash_hex), _base58(sig["signature"]))

    return _safe(test) is True


def _pq(pq: Any, hash_hex: Any, prefix: bytes) -> Optional[bool]:
    """Whether the ML-DSA-65 signature is the publisher's. None when there is none."""
    if pq is MISSING or not isinstance(pq, (dict, list)) and not pq:
        return None

    def test() -> bool:
        key = _b64(pq["public_key"])
        return pq.get("scheme") == "ml-dsa-65" and _sha(key) in PQ_KEYS and _hex64(hash_hex) and _mldsa.verify(key, prefix + bytes.fromhex(hash_hex), _b64(pq["signature"]))

    return _safe(test) is True


# The parts a receipt must have.


def _is_sealed(v: Any) -> bool:
    return _obj(v) and _text(_get(v, "seal_day")) and isinstance(_get(v, "seal_digest_sha256"), str) and _num(_get(v, "value"))


def shape_problem(r: Any) -> Optional[str]:
    """The first part that is missing or malformed, or None. Nothing else is read before this passes."""
    if not _obj(r):
        return "the receipt"
    if _get(r, "schema") != SCHEMA:
        return f"schema (this reads {SCHEMA})"
    kind = _get(r, "kind")
    if kind not in KINDS:
        return f"kind (this reads {', '.join(KINDS)})"
    s, v, rule, vin, src, proof, a = (_get(r, k) for k in ("subject", "value", "rule", "vintage", "source", "proof", "anchors"))
    if not _obj(s) or not all(_text(_get(s, k)) for k in ("ticker", "period", "cadence")):
        return "subject"
    if not _obj(v) or not isinstance(_get(v, "scaled"), str) or not re.fullmatch(r"-?[0-9]{1,19}", v["scaled"]) or not isinstance(_get(v, "unit"), str):
        return "value"
    if not _int(_get(v, "decimals")) or not 0 <= v["decimals"] <= 18:
        return "value.decimals"
    if not _obj(rule) or not _int(_get(rule, "version")) or not _hex64(_get(rule, "hash")):
        return "rule"
    if not _obj(vin) or _get(vin, "status") not in STATUSES or not _int(_get(vin, "revisions")) or vin["revisions"] < 0:
        return "vintage"
    if not _text_or_null(_get(vin, "corrects")) or not _text_or_null(_get(vin, "finalizes")):
        return "vintage"
    for k in ("first_published", "first_recorded"):
        if _get(vin, k) is not None and not _is_sealed(_get(vin, k)):
            return f"vintage.{k}"
    if not _obj(src) or not isinstance(_get(src, "reads"), list) or not _text_or_null(_get(src, "run_root")) or not _text_or_null(_get(src, "recount")):
        return "source"
    if not all(_obj(x) and _text(_get(x, "provider")) and isinstance(_get(x, "snapshot_sha256"), str) for x in src["reads"]):
        return "source.reads"
    if "tls" in src and (kind != "print" or not _obj(src["tls"])):
        return "source.tls"
    if not _obj(proof):
        return "proof"
    bad = _envelope_problem(_get(proof, "envelope")) if kind == "print" else _forecast_problem(_get(proof, "virgil")) if kind == "forecast" else _factory_problem(_get(proof, "factory"))
    if bad:
        return bad
    if not _obj(a):
        return "anchors"
    seal, fc = _get(a, "seal"), _get(a, "factory_close")
    if seal is not None and not (
        _obj(seal) and _text(_get(seal, "day")) and isinstance(_get(seal, "digest_sha256"), str) and isinstance(_get(seal, "canonical_json"), str)
        and _text_or_null(_get(seal, "ots_proof_base64")) and _int_or_null(_get(seal, "bitcoin_height"))
    ):
        return "anchors.seal"
    if _obj(seal) and "forecasts" in seal and (kind != "forecast" or not isinstance(seal["forecasts"], str)):
        return "anchors.seal.forecasts"
    if fc is not None and not (_obj(fc) and isinstance(_get(fc, "digest_sha256"), str) and _text_or_null(_get(fc, "opentimestamps")) and _int_or_null(_get(fc, "bitcoin_height"))):
        return "anchors.factory_close"
    return None


def _is_signature(v: Any) -> bool:
    return _obj(v) and isinstance(_get(v, "by"), str) and isinstance(_get(v, "signature"), str)


def _envelope_problem(env: Any) -> Optional[str]:
    if not _obj(env) or not _obj(_get(env, "report")) or not isinstance(_get(env, "hash"), str) or not _obj(_get(env, "signature")) or not isinstance(_get(env, "cosignatures"), list):
        return "proof.envelope"
    if "signature_pq" in env and not _obj(env["signature_pq"]):
        return "proof.envelope.signature_pq"
    if "provisional_at" in env and not isinstance(env["provisional_at"], str):
        return "proof.envelope.provisional_at"
    if len(env["cosignatures"]) > MOST_COSIGNATURES or not all(_is_signature(c) for c in env["cosignatures"]):
        return "proof.envelope.cosignatures"
    if "final_cosignature" in env and not _is_signature(env["final_cosignature"]):
        return "proof.envelope.final_cosignature"
    sources = _get(env["report"], "sources")
    if not isinstance(sources, list) or not all(_obj(x) and isinstance(_get(x, "snapshot_sha256"), str) for x in sources):
        return "proof.envelope.report.sources"
    return None


def _forecast_problem(v: Any) -> Optional[str]:
    f = _get(v, "receipt")
    ok = _obj(v) and _obj(f) and isinstance(_get(v, "hash"), str) and _obj(_get(v, "signature")) and _obj(_get(f, "output")) and _obj(_get(f, "inputs"))
    return None if ok else "proof.virgil"


def _factory_problem(f: Any) -> Optional[str]:
    ok = (
        _obj(f) and isinstance(_get(f, "canonical"), str) and (_get(f, "pq") is None or _obj(_get(f, "pq"))) and _obj(_get(f, "leaf")) and isinstance(_get(f, "proof"), list)
        and all(_obj(x) and isinstance(_get(x, "sibling"), str) and _get(x, "side") in ("left", "right") for x in f["proof"])
    )
    return None if ok else "proof.factory"


# The checks.


class _Checks:
    def __init__(self) -> None:
        self.all: List[Check] = []

    def add(self, id: str, status: str, detail: str) -> None:
        self.all.append(Check(id, status, detail))

    def test(self, id: str, ok: bool, yes: str, no: str) -> None:
        self.add(id, "pass" if ok else "fail", yes if ok else no)


def unmet(checks: Sequence[Check], require: Sequence[str]) -> List[str]:
    """The required checks that did not pass, each with why. One that was never made did not pass."""
    out = []
    for id in dict.fromkeys(require):
        named = [c for c in checks if c.id == id]
        if not named or any(c.status != "pass" for c in named):
            why = next((c.detail for c in named if c.status != "pass"), "no such check was run")
            out.append(f"{id} ({why})")
    return out


def check_receipt(receipt: Any, *, require: Sequence[str] = (), recount_keys: Sequence[str] = (), rule_hash: Optional[str] = None, close_key: str = CLOSE_KEY, mirror: Optional[Mirror] = None) -> Verdict:
    """Every check that needs no network, on a receipt as text or as parsed JSON. Never raises, whatever it holds.

    require: checks that must pass, by id. Without it a receipt with a part taken out can still be ok.
    recount_keys: keys whose co-signature counts, for example RECOUNT_KEYS.
    """
    v = _check(receipt, recount_keys, rule_hash, close_key, mirror)
    return v._replace(ok=v.ok and not unmet(v.checks, require))


def _parsed(receipt: Any) -> Any:
    return _safe(lambda: read_json(receipt) if isinstance(receipt, str) else _js(receipt) if _shallow(receipt) else None)


def _check(receipt: Any, recount_keys: Sequence[str], rule_hash: Optional[str], close_key: str, mirror: Optional[Mirror]) -> Verdict:
    r, c = _parsed(receipt), _Checks()
    bad = shape_problem(r)
    c.test("shape", not bad, "every part of the receipt is there", f"{bad} is missing or malformed")
    if not bad:
        kind, src, vin, a = r["kind"], r["source"], r["vintage"], r["anchors"]
        if kind == "print":
            _check_print(r, c, recount_keys, mirror)
        else:
            if kind == "forecast":
                _check_forecast(r, c, mirror)
            else:
                _check_factory(r, c, close_key)
            claims = len(src["reads"]) > 0 or (kind == "forecast" and (src["run_root"] is not None or src["recount"] is not None))
            c.test("sources_match", not claims, "the receipt claims no source its record does not sign", "the receipt claims a source its record does not sign")
            if vin["first_recorded"]:
                c.add("first_recorded", "fail", "only a print has a number first recorded in a seal")
            if vin["first_published"]:
                c.add("first_published", "fail", "only a print has a number as first published")
            right = vin["status"] == ("forecast" if kind == "forecast" else "counted") and vin["corrects"] is None and vin["finalizes"] is None
            c.test("vintage", right, f"status {vin['status']}", "the status is not one this kind of receipt has")
        dated = kind == "print" or (kind == "forecast" and "forecasts" in (a["seal"] or {}))
        if (a["seal"] and not dated) or (a["factory_close"] and kind != "factory_count"):
            c.add("foreign_anchor", "fail", "the receipt carries a timestamp that does not hold this kind of number")
        if rule_hash:
            c.test("rule_hash", rule_hash == r["rule"]["hash"], "the rule hash is the one you gave", "the rule hash is not the one you gave")
        else:
            c.add("rule_hash", "skip", "no rule hash was given to compare")
    ok = all(x.status != "fail" for x in c.all) and any(x.id == "signature" and x.status == "pass" for x in c.all)
    return Verdict(ok, False, c.all)


def _recount_is_of(env: Dict[str, Any]) -> bool:
    """Whether the provisional report the recount signed is this number: written again from this one, it has the hash the final names."""
    rep = env["report"]
    if rep.get("finalizes") is None:
        return True
    if not isinstance(env.get("provisional_at"), str):
        return False
    return _hash({**rep, "status": "provisional", "finalizes": None, "published_at": env["provisional_at"]}) == rep["finalizes"]


def _verify_envelope(env: Dict[str, Any], keys: Sequence[str]) -> Tuple[Optional[str], List[str], bool]:
    """Why the publisher did not sign it, or None; the known recount keys that signed it; whether ML-DSA-65 was checked."""
    rep, sig = env["report"], env["signature"]
    if sig.get("by") != PUBLISHER or rep.get("publisher") != PUBLISHER:
        return "not_the_publisher", [], False
    if not _signed(env["hash"], sig, REPORT_PREFIX):
        return "bad_signature", [], False
    pq = _pq(_get(env, "signature_pq"), env["hash"], REPORT_PREFIX)
    if pq is False:
        return "bad_pq_signature", [], False
    target = env["hash"] if rep.get("finalizes") is None else rep["finalizes"]
    tied = _safe(lambda: _recount_is_of(env)) is True
    return None, [c["by"] for c in env["cosignatures"] if c["by"] in keys and _signed(target, c, COSIGN_PREFIX)] if tied else [], pq is True


def _check_print(r: Dict[str, Any], c: _Checks, recount_keys: Sequence[str], mirror: Optional[Mirror]) -> None:
    vin, env, subject, value, rule = r["vintage"], r["proof"]["envelope"], r["subject"], r["value"], r["rule"]
    rep = env["report"]
    hash_ok = _safe(lambda: _hash(rep) == env["hash"]) is True
    c.test("report_hash", hash_ok, "the report hashes to its stated SHA-256", "the report does not hash to its stated SHA-256")
    fault, cosigned, pq = _verify_envelope(env, recount_keys) if hash_ok else ("hash_mismatch", [], False)
    signed = fault is None
    c.test("signature", signed, "the Tickerz publisher key signed the report (Ed25519)", f"refused: {fault}")
    c.add("pq_signature", "pass" if pq else "skip", "the publisher's ML-DSA-65 key signed it too" if pq else "no ML-DSA-65 signature was checked")

    tied = signed and _safe(lambda: _recount_is_of(env)) is True
    target = env["hash"] if rep.get("finalizes") is None else rep["finalizes"]
    if signed and any(not _signed(target, x, COSIGN_PREFIX) for x in env["cosignatures"]):
        c.add("cosignatures", "fail", "a co-signature on the report is not valid")
    elif signed and "final_cosignature" in env and not (rep.get("status") == "final" and _signed(env["hash"], env["final_cosignature"], COSIGN_PREFIX)):
        c.add("cosignatures", "fail", "the recount signature on the final report is not valid")
    elif signed and not tied and "provisional_at" in env:
        c.add("cosignatures", "fail", "the recount signature does not match this number")
    elif signed and not tied and env["cosignatures"]:
        c.add("cosignatures", "skip", "no provisional_at, so the recount signature was not checked")
    elif cosigned:
        c.add("cosignatures", "pass", f"co-signed by the public recount key {', '.join(cosigned)}")
    else:
        c.add("cosignatures", "skip", "no valid co-signature by a known recount key")

    pairs = [(rep, subject, ("ticker", "period", "cadence")), (rep, value, ("decimals", "unit")), (rep.get("rule"), rule, ("hash", "version")), (rep, vin, ("status", "corrects", "finalizes"))]
    same = _same(_get(rep, "value"), value["scaled"]) and all(_same(_get(x, k), _get(y, k)) for x, y, ks in pairs for k in ks)
    c.test("fields_match", same, "the number, unit, period, rule and status are the signed ones", "a field is not what the signed report says")
    src = r["source"]
    c.test("sources_match", _same_json(rep["sources"], src["reads"]) and src["run_root"] is None and src["recount"] is None, "the source reads and their hashes are the signed ones", "the source reads are not the signed ones, or the receipt adds a claim nobody signed")
    if "tls" not in src:
        c.add("source_tls", "skip", "no TLS proof of the source on this receipt")
    else:
        c.add("source_tls", "skip", "the TLS proof is compared only by npm run receipt in tickerzhq/tickerz-open, which holds them")
    if hash_ok:
        c.add("snapshots", "skip", "the raw source responses are not in the receipt, only their hashes")

    seal, fr = r["anchors"]["seal"], vin["first_recorded"]
    recorded = False
    if not seal:
        c.add("anchor", "skip", "no daily seal on this receipt")
        if fr:
            c.add("first_recorded", "fail", "the receipt says a number was first recorded but holds no seal to show it")
    else:
        digest_ok, unmirrored = _check_seal(seal, c, mirror)

        def test_recorded(ok: bool, no: str) -> bool:
            if ok and unmirrored:
                c.add("first_recorded", "skip", "the number first recorded is the one in this seal, but nothing here shows Tickerz made the seal")
            else:
                c.test("first_recorded", ok, "the number first recorded is the one in this seal, not revised by then", no)
            return ok

        day, rows = _rows(seal["canonical_json"])
        row = next((x for x in rows if _sealed_as(x["ticker"]) == subject["ticker"].upper() and x["period"] == subject["period"]), None)
        if digest_ok and seal["day"] != day:
            c.add("seal_entry", "fail", "the seal is for another day than its own text says")
        elif not digest_ok or row is None:
            c.add("seal_entry", "fail", "the seal has no row for this index and period" if digest_ok else "the seal is not its digest, so its rows show nothing")
        else:
            level = row.get("value")
            if _num(level) and same:
                equal = _safe(lambda: scaled(level, value["decimals"])) == value["scaled"]
                c.add("seal_entry", "pass" if equal else "skip", "the seal holds this number" if equal else "the seal holds another number for this period; nothing here shows who changed it")
                if fr:
                    right = _same(fr["seal_day"], day) and seal["day"] == day and fr["seal_digest_sha256"] == seal["digest_sha256"] and fr["value"] == level and _same(row.get("revisions"), 0)
                    recorded = test_recorded(right, "the number first recorded is not the seal's, or the seal says it was revised")
            else:
                c.add("seal_entry", "skip", "no value to compare with the seal's row")
                if fr:
                    test_recorded(False, "the number first recorded cannot be compared with the seal")
            c.test("revisions", _same(_get(row, "revisions"), vin["revisions"]), "the number of revisions is the seal's", "the number of revisions is not the seal's")
        _check_stamp(seal["digest_sha256"], seal["ots_proof_base64"], seal["bitcoin_height"], c)

    if vin["first_published"]:
        if not recorded or not _same_json(vin["first_published"], fr):
            c.add("first_published", "fail", "the number as first published is not the number first recorded")
        else:
            c.add("first_published", "skip", "the seals before this one were not read, so nothing shows the period was recorded as it came out")

    chain = (_hex64(vin["corrects"]) if vin["status"] == "corrected" else vin["corrects"] is None) and (_hex64(vin["finalizes"]) if vin["status"] == "final" else vin["finalizes"] is None)
    c.test("vintage", chain and vin["status"] not in ("forecast", "counted"), f"status {vin['status']} agrees with its report hashes", "the status and the report it finalizes or corrects do not agree")


def _rows(text: str) -> Tuple[Any, List[Dict[str, Any]]]:
    doc = _safe(lambda: read_json(text))
    if not _obj(doc):
        return MISSING, []
    rows = doc.get("rows")
    return _get(doc, "day"), [x for x in rows if _obj(x) and isinstance(x.get("ticker"), str) and isinstance(x.get("period"), str)] if isinstance(rows, list) else []


def _sealed_as(ticker: str) -> str:
    t = ticker.upper()
    if t in SEALED_UNDER:
        return f"{t}.RETIRED"
    return next((k for k, v in SEALED_UNDER.items() if v == t), t)


def _check_seal(seal: Dict[str, Any], c: _Checks, mirror: Optional[Mirror]) -> Tuple[bool, bool]:
    """A seal carries no signature, so its digest alone does not show Tickerz made it. The copy on GitHub does."""
    digest_ok = _hex64(seal["digest_sha256"]) and _safe(lambda: _sha(seal["canonical_json"])) == seal["digest_sha256"]
    c.test("seal_digest", digest_ok, "the seal hashes to its digest", "the seal does not hash to its digest")
    if mirror is None:
        return digest_ok, False
    if mirror.digest is None:
        c.add("seal_mirrored", "skip", "the seal was not compared: tickerzhq/tickerz-open has no copy for that day yet, or it was not read")
        return digest_ok, True
    c.test("seal_mirrored", mirror.digest == seal["digest_sha256"], "the seal is the one kept in tickerzhq/tickerz-open", "the seal is not the one kept in tickerzhq/tickerz-open for its day")
    return digest_ok, False


def _check_forecast(r: Dict[str, Any], c: _Checks, mirror: Optional[Mirror]) -> None:
    virgil, subject, value, vin = r["proof"]["virgil"], r["subject"], r["value"], r["vintage"]
    f, h = virgil["receipt"], virgil["hash"]
    hash_ok = _safe(lambda: _hash(f) == h) is True
    c.test("report_hash", hash_ok, "the forecast hashes to its stated SHA-256", "the forecast does not hash to its stated SHA-256")
    pq = _pq(_get(virgil, "signature_pq"), h, FORECAST_PREFIX)
    signed = hash_ok and f.get("publisher") == PUBLISHER and virgil["signature"].get("by") == PUBLISHER and _signed(h, virgil["signature"], FORECAST_PREFIX) and pq is not False
    c.test("signature", signed, "the Tickerz publisher key signed the forecast (Ed25519)", "the forecast is not signed by the Tickerz publisher keys")
    c.add("pq_signature", "pass" if signed and pq else "skip", "the publisher's ML-DSA-65 key signed it too" if signed and pq else "no ML-DSA-65 signature was checked")
    rule = _get(f["inputs"], "rule")
    same = (
        _same(_get(f, "ticker"), subject["ticker"]) and _same(_get(f, "period"), subject["period"]) and _same(_get(f, "period_kind"), subject["cadence"])
        and _same(_get(f["output"], "p50"), value["scaled"]) and _same(_get(f["output"], "decimals"), value["decimals"])
        and _same(_get(rule, "hash"), r["rule"]["hash"]) and _same(_get(rule, "version"), r["rule"]["version"])
        and vin["status"] == "forecast" and all(vin[k] is None for k in ("first_recorded", "first_published", "corrects", "finalizes")) and vin["revisions"] == 0
    )
    c.test("fields_match", same, "the median, period and rule are the signed ones; the unit is not part of what was signed", "a field is not what the signed forecast says")
    seal = r["anchors"]["seal"]
    if not seal or "forecasts" not in seal:
        return c.add("anchor", "skip", "no daily seal on this receipt, so nothing here dates the forecast")
    digest_ok, _ = _check_seal(seal, c, mirror)
    day, rows = _rows(seal["canonical_json"])
    held = digest_ok and seal["day"] == day and holds_forecast(seal, f)
    c.test("forecast_sealed", held, "the file this seal stamps holds this forecast", "the seal does not stamp a file that holds this forecast")
    known = any(_sealed_as(x["ticker"]) == subject["ticker"].upper() and x["period"] == subject["period"] for x in rows)
    if not held:
        c.add("before_number", "skip", "no seal here holds the forecast, so nothing dates it")
    elif known:
        c.add("before_number", "fail", "a seal up to this one already holds the number")
    else:
        c.add("before_number", "skip", "the seals up to this one were not read, so one of them may hold the number")
    _check_stamp(seal["digest_sha256"], seal["ots_proof_base64"], seal["bitcoin_height"], c)


def holds_forecast(seal: Dict[str, Any], f: Dict[str, Any]) -> bool:
    """Whether a seal stamps its forecasts file, once, and that file gives this forecast, once."""

    def test() -> bool:
        text = seal.get("forecasts") or ""
        doc = read_json(seal["canonical_json"])
        files = doc.get("files")
        stamps = [x for x in files if _obj(x) and x.get("name") == FORECASTS_FILE] if isinstance(files, list) else []
        if len(stamps) != 1 or stamps[0].get("sha256") != _sha(text) or not _same(stamps[0].get("bytes"), len(_utf8(text))):
            return False
        file = read_json(text)
        every = file.get("forecasts")
        if file.get("schema") != FORECASTS_SCHEMA or not isinstance(every, list) or not all(_obj(x) and isinstance(x.get("ticker"), str) for x in every) or canonical_json(file) != text:
            return False
        mine = [x for x in every if x["ticker"] == f["ticker"]]
        return len(mine) == 1 and _same_json(mine[0], {k: f[k] for k in ("ticker", "period", "period_kind", "inputs", "output")}) and all(_same(_get(file, k), _get(f, k)) for k in ("model", "model_version", "made_at"))

    return _safe(test) is True


def _check_factory(r: Dict[str, Any], c: _Checks, close_key: str) -> None:
    f, subject, value, vin, src = r["proof"]["factory"], r["subject"], r["value"], r["vintage"], r["source"]
    canonical, pq, leaf = f["canonical"], f["pq"], f["leaf"]
    doc = _safe(lambda: read_json(canonical))
    doc = doc if _obj(doc) else {}

    def fold() -> str:
        h = _hash(leaf)
        for s in f["proof"]:
            h = _sha(h + s["sibling"] if s["side"] == "right" else s["sibling"] + h)
        return h

    root = _safe(fold)
    c.test("leaf_in_root", root is not None and root == doc.get("series_root"), "the count is in the signed close, by its inclusion proof", "the count is not in the signed close")

    def test() -> bool:
        if not pq or not isinstance(pq.get("public_key"), str) or not isinstance(pq.get("signature"), str) or pq.get("alg") != "ML-DSA-65" or pq.get("context") != CLOSE_CONTEXT or pq.get("message_sha256") != _sha(canonical):
            return False
        key = _loose_b64(pq["public_key"])
        return _hex64(close_key) and _sha(key) == close_key and pq.get("public_key_sha256") == close_key and _mldsa.verify(key, canonical.encode("utf-8"), _loose_b64(pq["signature"]), CLOSE_CONTEXT.encode())

    c.test("signature", _safe(test) is True, "the Tickerz company key signed the close (ML-DSA-65)", "the close is not signed by the Tickerz company key")
    code = leaf.get("code")
    count = _get(leaf, "value")
    same = (
        (_get(leaf, "id") if code is None else code) == subject["ticker"] and _same(_get(leaf, "period"), subject["period"]) and subject["cadence"] == "day"
        and _num(count) and str(count) == value["scaled"] and value["decimals"] == 0 and value["unit"] == "rows"
        and _same(_get(leaf, "rule_sha256"), r["rule"]["hash"]) and r["rule"]["version"] == 1
        and vin["status"] == "counted" and vin["revisions"] == 0 and vin["corrects"] is None and vin["finalizes"] is None
    )
    c.test("fields_match", same, "the count, day and rule are the signed ones", "a field is not what the signed close says")
    c.test("recount", _text(_get(leaf, "recount")) and src["recount"] == leaf["recount"], "the query to count it again is the signed one", "the query to count it again is not the signed one")
    run = doc.get("run")
    run_root = run["root"] if _obj(run) and isinstance(run.get("root"), str) else None
    if run_root is None and src["run_root"] is None:
        c.add("run_root", "skip", "the close names no crawl run")
    else:
        c.test("run_root", src["run_root"] == run_root, "the crawl run is the signed one", "the crawl run is not the signed one")
    stamp = r["anchors"]["factory_close"]
    if not stamp:
        c.add("anchor", "skip", "no timestamp of the close on this receipt")
    else:
        c.test("seal_digest", _safe(lambda: _sha(canonical)) == stamp["digest_sha256"], "the timestamped digest is the signed close's", "the timestamped digest is not the signed close's")
        _check_stamp(stamp["digest_sha256"], stamp["opentimestamps"], stamp["bitcoin_height"], c)


# The OpenTimestamps proof (python-opentimestamps core/timestamp.py, op.py, notary.py, serialize.py).

_MAGIC = bytes.fromhex("004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294")
_PENDING, _BITCOIN = bytes.fromhex("83dfe30d2ef90c8e"), bytes.fromhex("0588960d73d71901")
_HASHES = {0x02: ("sha1", 20), 0x03: ("ripemd160", 20), 0x08: ("sha256", 32)}


class _Reader:
    def __init__(self, data: bytes) -> None:
        self.data, self.at = data, 0

    def bytes(self, n: int) -> bytes:
        if self.at + n > len(self.data):
            raise ValueError("ots_truncated")
        self.at += n
        return self.data[self.at - n : self.at]

    def varuint(self) -> int:
        n = 0
        for shift in range(0, 50, 7):
            b = self.bytes(1)[0]
            n |= (b & 0x7F) << shift
            if not b & 0x80:
                return n
        raise ValueError("ots_varuint_too_long")

    def varbytes(self, most: int, least: int = 0) -> bytes:
        n = self.varuint()
        if not least <= n <= most:
            raise ValueError("ots_bad_length")
        return self.bytes(n)

    def end(self) -> None:
        if self.at != len(self.data):
            raise ValueError("ots_trailing_bytes")


class Stamp(NamedTuple):
    digest: bytes
    blocks: List[Tuple[int, bytes]]
    """Each Bitcoin block the proof names, with the 32 bytes that must be its Merkle root."""
    pending: bool


def read_stamp(proof: bytes) -> Stamp:
    """Walks an .ots proof. Raises ValueError when it is not one."""
    r = _Reader(proof)
    if r.bytes(len(_MAGIC)) != _MAGIC or r.varuint() != 1:
        raise ValueError("ots_bad_magic")
    tag = r.bytes(1)[0]
    if tag not in _HASHES:
        raise ValueError("ots_bad_file_hash_op")
    digest, blocks, pending = r.bytes(_HASHES[tag][1]), [], []

    def attestation() -> Optional[int]:
        kind, p = r.bytes(8), _Reader(r.varbytes(8192))
        if kind == _PENDING:
            if not re.fullmatch(rb"[A-Za-z0-9\-._/:]*", p.varbytes(1000)):
                raise ValueError("ots_bad_calendar_uri")
            p.end()
            pending.append(True)
        elif kind == _BITCOIN:
            height = p.varuint()
            p.end()
            if height > 2**32 - 1:
                raise ValueError("ots_bad_block_height")
            return height
        return None

    def walk(msg: bytes, depth: int) -> None:
        if depth >= 256:
            raise ValueError("ots_too_deep")
        last: Optional[int] = None
        seen = set()

        def item(t: int) -> None:
            nonlocal last
            if t == 0x00:
                last = attestation()
                return
            arg = b""
            if t in (0xF0, 0xF1):
                arg = r.varbytes(4096, 1)
                out = msg + arg if t == 0xF0 else arg + msg
            elif t == 0xF2:
                out = msg[::-1]
            elif t in _HASHES:
                out = hashlib.new(_HASHES[t][0], msg).digest()
            else:
                raise ValueError("ots_unknown_op")
            if len(out) > 4096:
                raise ValueError("ots_message_too_long")
            if (t, arg) in seen:
                raise ValueError("ots_repeated_op")
            seen.add((t, arg))
            walk(out, depth + 1)

        t = r.bytes(1)[0]
        while t == 0xFF:
            item(r.bytes(1)[0])
            t = r.bytes(1)[0]
        item(t)
        if last is not None:
            blocks.append((last, msg))

    walk(digest, 0)
    r.end()
    return Stamp(digest, blocks, bool(pending))


def _check_stamp(digest: str, proof: Optional[str], height: Optional[int], c: _Checks) -> None:
    """The proof must start from the digest and name the block the receipt names. confirm_receipt reads the block."""
    if not proof:
        return c.add("bitcoin_stamp", "skip", "no OpenTimestamps proof on this receipt")
    stamp = _safe(lambda: read_stamp(_loose_b64(proof)))
    if stamp is None:
        return c.add("bitcoin_stamp", "fail", "the OpenTimestamps proof cannot be read")
    if stamp.digest.hex() != digest:
        return c.add("bitcoin_stamp", "fail", "the OpenTimestamps proof is for another digest")
    heights = sorted({h for h, _ in stamp.blocks})
    if height is not None and height not in heights:
        return c.add("bitcoin_stamp", "fail", f"the receipt names Bitcoin block {height} and the proof does not")
    if heights:
        return c.add("bitcoin_stamp", "skip", f"the proof names Bitcoin block {' and '.join(map(str, heights))}, which was not read")
    c.add("bitcoin_stamp", "skip", "the proof waits for a Bitcoin block" if stamp.pending else "the proof names no Bitcoin block")


def _loose_b64(s: str) -> bytes:
    """Base64 as Node's Buffer reads it, since the repo's checker does: other characters are skipped, "=" ends it."""
    kept = re.sub(r"[^A-Za-z0-9+/]", "", s.split("=")[0].translate({45: "+", 95: "/"}))
    kept = kept[: len(kept) - 1] if len(kept) % 4 == 1 else kept
    return base64.b64decode(kept + "=" * (-len(kept) % 4))


# The steps that use the network. The seal is compared with the copy on GitHub. A block is read as its 80 byte header,
# whose hash shows the work behind it, so the explorer is trusted only for which height that block has.

EXPLORERS = ("https://blockstream.info/api", "https://mempool.space/api")
"""Public explorers, asked in this order until one answers with a real block."""
_BROKEN = (OSError, ValueError, http.client.HTTPException)
MIRROR = "https://raw.githubusercontent.com/tickerzhq/tickerz-open/main/daily-proofs"
Read = Callable[[str], Tuple[int, bytes]]
"""GET a URL: (status, body). Raises OSError when nothing answers."""


def read_mirror(day: str, read: Read) -> Mirror:
    """The digest of that day's seal as tickerzhq/tickerz-open keeps it on GitHub, worked out from its text. "" for
    a day that has not come, or one over three days old with no file there: no real seal has such a day."""
    try:
        age = (datetime.datetime.now(datetime.timezone.utc).date() - datetime.datetime.strptime(day, "%Y-%m-%d").date()).days
    except ValueError:
        return Mirror("")
    if age < 0 or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", day) or day < "1970":
        return Mirror("")
    try:
        status, body = read(f"{MIRROR}/{day}.json")
        if status != 200:
            return Mirror("" if status == 404 and age > 3 else None)
        doc = read_json(body.decode("utf-8"))
        text = _get(doc, "canonical_json")
        return Mirror(_sha(text) if isinstance(text, str) else "")
    except _BROKEN:
        return Mirror(None)


def _header(id: str, text: str) -> Tuple[bytes, int]:
    """The Merkle root and time in a block's 80 byte header. Raises unless its hash is the id and shows the work of a
    block mined since late 2021: 76 zero bits."""
    if not re.fullmatch(r"[0-9a-f]{160}", text):
        raise ValueError("gave no block header")
    header = bytes.fromhex(text)
    if hashlib.sha256(hashlib.sha256(header).digest()).digest()[::-1].hex() != id or not id.startswith("0" * 19):
        raise ValueError("gave a header that is not a Bitcoin block's")
    return header[36:68], int.from_bytes(header[68:72], "little")


def _block(height: int, read: Read) -> Tuple[bytes, int, str]:
    failed = []
    for at in EXPLORERS:
        host = at.split("/")[2]

        def get(path: str) -> str:
            status, body = read(f"{at}/{path}")
            if status != 200:
                raise ValueError(f"answered {status}")
            return body.decode("utf-8", errors="replace").strip(" \t\r\n")

        try:
            id = get(f"block-height/{height}")
            if not _hex64(id):
                raise ValueError("gave no block hash")
            return (*_header(id, get(f"block/{id}/header")), host)
        except _BROKEN as e:
            failed.append(f"{host}: {e}")
    raise ValueError("; ".join(failed))


def confirm_receipt(receipt: Any, read: Read, *, require: Sequence[str] = (), **options: Any) -> Verdict:
    """check_receipt, then the two online steps: the seal against its copy on GitHub, and each Bitcoin block the proof names, read from a public explorer."""
    r = _parsed(receipt)
    whole = shape_problem(r) is None
    seal = r["anchors"]["seal"] if whole else None
    if seal and "mirror" not in options:
        options["mirror"] = read_mirror(seal["day"], read)
    v = check_receipt(r, **options)
    at = next((i for i, c in enumerate(v.checks) if c.id == "bitcoin_stamp"), None)
    proof = None if not whole else (r["anchors"]["factory_close"] or {}).get("opentimestamps") if r["kind"] == "factory_count" else (seal or {}).get("ots_proof_base64")
    if at is not None and v.checks[at].status != "fail" and proof:
        blocks = read_stamp(_loose_b64(proof)).blocks
        if blocks:
            v.checks[at] = _read_blocks(blocks, read)
    passed = {c.id for c in v.checks if c.status == "pass"}
    ok = v.ok and v.checks[at].status != "fail" if at is not None else v.ok
    ok = ok and not unmet(v.checks, require)
    entry = {"print": "seal_entry", "forecast": "forecast_sealed", "factory_count": "leaf_in_root"}.get(r["kind"]) if whole else None
    # A seal carries no signature. Without its copy on GitHub anyone could have made it, before the period even came.
    ours = whole and r["kind"] == "factory_count" or "seal_mirrored" in passed
    return Verdict(ok, bool(ok and ours and {"bitcoin_stamp", "seal_digest", entry} <= passed), v.checks)


def _read_blocks(blocks: List[Tuple[int, bytes]], read: Read) -> Check:
    times = []
    try:
        for height, msg in blocks[:16]:
            root, time, host = _block(height, read)
            if msg != root:
                return Check("bitcoin_stamp", "fail", "the Bitcoin block does not hold the digest")
            times.append((time, height, host))
    except _BROKEN as e:
        return Check("bitcoin_stamp", "skip", f"the Bitcoin block could not be read ({e})")
    time, height, host = min(times)
    when = datetime.datetime.fromtimestamp(time, datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    return Check("bitcoin_stamp", "pass", f"Bitcoin block {height}, timed {when}, holds the digest (its number by {host})")
