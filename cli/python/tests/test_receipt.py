"""The receipt check on the frozen receipts in test/fixtures, which hold the answer Tickerz's own verifier gave to every
check. No network. Run: python3 -m unittest discover -s tests (from cli/python)."""

import copy
import datetime
import json
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "cli" / "python" / "src"))

from tickerz import _mldsa, receipt as rc  # noqa: E402

FIX = ROOT / "test" / "fixtures"


def load(name):
    return json.loads((FIX / f"receipt-{name}.json").read_text(encoding="utf-8"))


FILES = {n: load(n) for n in ("mints-2026-12-26", "forecast-mints-2026-12-28", "forecast-test-seal", "factory-test-key")}
# Saved before envelopes carried it, as test/receipt.test.ts says.
FILES["mints-2026-12-26"]["receipt"]["proof"]["envelope"]["provisional_at"] = "2026-12-27T15:10:12.400Z"


def changed(receipt, sets):
    r = copy.deepcopy(receipt)
    for s in sets:
        at = r
        for k in s["path"][:-1]:
            at = at[k]
        at[s["path"][-1]] = s["value"]
    return r


def swap(s):
    m = len(s) // 2
    return s[:m] + ("2" if s[m : m + 1] == "1" else "1") + s[m + 1 :]


def leaves(v, at=()):
    if isinstance(v, (dict, list)):
        for k, x in v.items() if isinstance(v, dict) else enumerate(v):
            yield from leaves(x, (*at, k))
    else:
        yield {"path": at, "value": swap(v) if isinstance(v, str) else (not v) if isinstance(v, bool) else v + 1 if isinstance(v, (int, float)) else "x"}


def options(f):
    return {"close_key": f["close_key"]} if "close_key" in f else {}


HEADER = "00c00620fdb05de17c5a9d94ac572ef9b67ffda2ee9fbd8a1c0500000000000000000000c13f2c845bc767eedc7f322be00924de8db61b0449770f2f16e66770a9ff95921209316bda380217dc18a678"


def explorer(header=HEADER, mirror=None):
    id = "00000000000000000001749aef2afd9ba337552c632e118fed7dbb020115c05b"

    def read(url):
        if url.startswith(rc.MIRROR):
            return (200, mirror.encode()) if mirror else (404, b"")
        if url.endswith("/block-height/981835"):
            return 200, id.encode()
        return 200, header.encode()

    return read


class Receipts(unittest.TestCase):
    def test_same_answers(self):
        n = 0
        for name, f in FILES.items():
            for case, r in [("genuine", f["receipt"]), *((a["name"], changed(f["receipt"], a["set"])) for a in f["altered"])]:
                v = rc.check_receipt(r, **options(f))
                self.assertEqual({"ok": v.ok, "checks": {c.id: c.status for c in v.checks}}, f["answers"][case], f"{name}: {case}")
                n += 1
        self.assertEqual(n, 61)

    def test_every_value_changed(self):
        for name, f in FILES.items():
            missed = [".".join(map(str, x["path"])) for x in leaves(f["receipt"]) if rc.check_receipt(changed(f["receipt"], [x]), **options(f)).ok]
            self.assertEqual(missed, f["not_refused"], name)

    def test_text_and_objects_agree(self):
        r = FILES["mints-2026-12-26"]["receipt"]
        self.assertEqual(rc.check_receipt(json.dumps(r)), rc.check_receipt(r))

    def test_other_keys(self):
        f = FILES["factory-test-key"]
        self.assertFalse(rc.check_receipt(f["receipt"]).ok, "a close signed by any key but Tickerz's")

    def test_never_raises(self):
        deep = "[" * 100_000 + "]" * 100_000
        for bad in (None, 1, "", "{", "[]", {}, [], deep, '{"schema":"tickerz-receipt/2","kind":[]}', '{"schema":"tickerz-receipt/1"}', "NaN", {"a": {1, 2}}):
            v = rc.check_receipt(bad)
            self.assertEqual([v.ok, v.checks[0].id, v.checks[0].status], [False, "shape", "fail"])
        for f in FILES.values():
            for x in leaves(f["receipt"]):
                for value in (None, [], {}, 0, True, "", "\ud800", "é" * 3, -1.5, 1e300):
                    rc.check_receipt(changed(f["receipt"], [{**x, "value": value}]), **options(f))
            break

    def test_require(self):
        r = FILES["mints-2026-12-26"]["receipt"]
        self.assertTrue(rc.check_receipt(r, require=["signature", "seal_entry"]).ok)
        self.assertFalse(rc.check_receipt(r, require=["bitcoin_stamp"]).ok, "a skipped check did not pass")
        self.assertFalse(rc.check_receipt(r, require=["no_such_check"]).ok)
        bare = changed(r, [{"path": ["anchors", "seal"], "value": None}, {"path": ["vintage", "first_recorded"], "value": None}, {"path": ["vintage", "first_published"], "value": None}])
        self.assertTrue(rc.check_receipt(bare).ok)
        self.assertFalse(rc.check_receipt(bare, require=["seal_entry"]).ok)

    def test_recount(self):
        r = FILES["mints-2026-12-26"]["receipt"]
        status = lambda v: next(c.status for c in v.checks if c.id == "cosignatures")  # noqa: E731
        self.assertEqual(status(rc.check_receipt(r, recount_keys=rc.RECOUNT_KEYS)), "pass")
        self.assertEqual(status(rc.check_receipt(r)), "skip")

    def test_bitcoin(self):
        r = FILES["mints-2026-12-26"]["receipt"]
        mirror = json.dumps({"canonical_json": r["anchors"]["seal"]["canonical_json"]})
        v = rc.confirm_receipt(r, explorer(mirror=mirror), require=["bitcoin_stamp", "seal_mirrored", "first_recorded"])
        self.assertEqual([v.ok, v.anchored], [True, True])
        self.assertIn("Bitcoin block 981835, timed 2026-12-27", next(c.detail for c in v.checks if c.id == "bitcoin_stamp"))
        for header in (HEADER[:72] + "ab" * 32 + HEADER[136:], HEADER[:136] + "00000000" + HEADER[144:], "x", HEADER[2:]):
            other = rc.confirm_receipt(r, explorer(header, mirror=mirror))
            self.assertEqual([other.ok, other.anchored], [True, False], "a block nobody mined shows nothing")
        forged = rc.confirm_receipt(r, explorer(mirror='{"canonical_json":"{}"}'))
        self.assertEqual([forged.ok, forged.anchored], [False, False], "a seal that is not the one on GitHub")

        def dead(url):
            raise OSError("no route")

        v = rc.confirm_receipt(r, dead)
        got = {c.id: c.status for c in v.checks}
        self.assertEqual([v.ok, v.anchored, got["bitcoin_stamp"], got["seal_mirrored"], got["first_recorded"]], [True, False, "skip", "skip", "skip"])

    def test_no_copy_on_github(self):
        today = datetime.datetime.now(datetime.timezone.utc).date()
        for day, want in ((9, ""), (1, None), (-2, ""), ("2026-13-45", ""), ("../x", "")):
            d = day if isinstance(day, str) else str(today - datetime.timedelta(days=day))
            self.assertEqual(rc.read_mirror(d, lambda url: (404, b"")).digest, want, d)

    def test_scaled(self):
        self.assertEqual([rc.scaled(4.2, 1), rc.scaled(0.005, 6), rc.scaled(-2.5, 0), rc.scaled(1.005, 2), rc.scaled(0, 3)], ["42", "5000", "-3", "101", "0"])


class MlDsa(unittest.TestCase):
    """Signatures made by @noble/post-quantum, whose answer is beside each. test/cliReceipt.test.ts compares many more."""

    def test_vectors(self):
        for v in json.loads((ROOT / "cli" / "fixtures" / "mldsa.json").read_text())["vectors"]:
            key, msg, sig, ctx = (bytes.fromhex(v[k]) for k in ("key", "message", "signature", "context"))
            self.assertEqual(_mldsa.verify(key, msg, sig, ctx), v["valid"], v["name"])


if __name__ == "__main__":
    unittest.main()
