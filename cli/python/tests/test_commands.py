"""The cases in cli/fixtures/commands.json: a command, what each address answers, and the exact output and exit code. The
Node command runs the same file (cli/node/test/commands.mjs), so the two give one output. No network."""

import datetime
import json
import pathlib
import sys
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "cli" / "python" / "src"))

from tickerz import cli  # noqa: E402


class Today(datetime.datetime):
    """The day the cases are read on. A seal missing from GitHub is a failure once it is a few days old, so the answers
    hold for one day. commands.mjs has the same."""

    @classmethod
    def now(cls, tz=None):
        return cls(2026, 12, 30, 12, tzinfo=datetime.timezone.utc).astimezone(tz)


def receipt(name, sets=()):
    r = json.loads((ROOT / "test" / "fixtures" / f"receipt-{name}.json").read_text(encoding="utf-8"))["receipt"]
    if r["kind"] == "print":
        r["proof"]["envelope"]["provisional_at"] = "2026-12-27T15:10:12.400Z"
    for s in sets:
        at = r
        for k in s["path"][:-1]:
            at = at[k]
        at[s["path"][-1]] = s["value"]
    return r


def body(a):
    """What an address answers: text, JSON, or a part of a saved receipt in the API's own wrapper."""
    if "text" in a:
        return a["text"]
    if "json" in a:
        return json.dumps(a["json"])
    if "receipt" in a:
        return json.dumps({"receipt": receipt(a["receipt"], a.get("set", ()))})
    if "seal" in a:
        return json.dumps({"canonical_json": receipt(a["seal"])["anchors"]["seal"]["canonical_json"]})
    if "virgil" in a:
        return json.dumps(receipt(a["virgil"])["proof"]["virgil"])
    r = receipt(a["close"])
    return json.dumps({**r["proof"]["factory"], **r["anchors"]["factory_close"], "run": {"root": r["source"]["run_root"]}})


def ordered(url):
    """The two clients put a query's parts in their own order."""
    at, q, query = url.partition("?")
    return at + q + "&".join(sorted(query.split("&")))


def play(case):
    out, err, reads = [], [], {}
    routes = {ordered(url): a for url, a in case["routes"].items()}

    def send(method, url, headers, data, timeout):
        url = ordered(url)
        n = reads[url] = reads.get(url, 0) + 1
        a = routes.get(url) or {"status": 404, "json": {"error": "not_found"}}
        if isinstance(a, list):
            a = a[min(n, len(a)) - 1]
        return a.get("status", 200), {}, body(a).encode("utf-8")

    with mock.patch("datetime.datetime", Today):
        code = cli.run(case["argv"], send, out.append, err.append, False, stdin=lambda: body(case["stdin"]), sleep=lambda s: None)
    return {"code": code, "out": "\n".join(out), "err": "\n".join(err)}


class Commands(unittest.TestCase):
    maxDiff = None

    def test_every_case(self):
        cases = json.loads((ROOT / "cli" / "fixtures" / "commands.json").read_text(encoding="utf-8"))
        self.assertGreater(len(cases), 30)
        for case in cases:
            with self.subTest(case["name"]):
                self.assertEqual(play(case), {k: case[k] for k in ("code", "out", "err")})


if __name__ == "__main__":
    unittest.main()
