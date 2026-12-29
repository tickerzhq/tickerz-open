"""Signed answers: the Ed25519 check against Wycheproof, every shared example, then the client. No network."""

import json
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "src"))

from tickerz import ANSWER_KEYS_URL, AnswerCheckError, Tickerz, check_answer  # noqa: E402
from tickerz._ed25519 import verify  # noqa: E402

FIX = pathlib.Path(__file__).resolve().parents[2] / "fixtures"
FILE = json.loads((FIX / "signed-answers.json").read_text(encoding="utf-8"))
KEY, GOOD = FILE["key"], FILE["cases"][0]["saved"]
QUERY = {"q": "initial jobless claims", "period": "2026-12"}


class Signatures(unittest.TestCase):
    def test_wycheproof(self):
        cases = json.loads((FIX / "ed25519-wycheproof.json").read_text(encoding="utf-8"))["cases"]
        self.assertEqual(len(cases), 210)
        for case, verifies, key, message, signature in cases:
            with self.subTest(case=case):
                self.assertEqual(verify(bytes.fromhex(key), bytes.fromhex(message), bytes.fromhex(signature)), verifies)

    def test_a_key_that_is_not_a_point(self):
        for key in (b"", b"\x02" + b"\x00" * 31, b"\xff" * 32, b"\x01" + b"\x00" * 30 + b"\x80"):
            self.assertFalse(verify(key, b"", b"\x00" * 64))


class Copies(unittest.TestCase):
    def test_every_shared_example(self):
        for case in FILE["cases"]:
            with self.subTest(case["name"]):
                r = check_answer(case["saved"], [KEY])
                self.assertEqual((r.ok, r.reason), (case.get("ok", False), case.get("reason")))
                if r.ok:
                    self.assertEqual(r.signed_at, FILE["signedAt"])


class Asking(unittest.TestCase):
    def client(self, body, signed, key_sets, **options):
        calls = []

        def send(method, url, sent, data, timeout):
            calls.append((url, sent))
            if url == ANSWER_KEYS_URL:
                keys = key_sets.pop(0) if len(key_sets) > 1 else key_sets[0]
                return 200, {}, json.dumps({"keys": keys}).encode()
            return 200, {"content-type": "application/json", **signed}, body.encode()

        return Tickerz(send=send, max_retries=0, **options), calls

    def test_asks_checks_and_keeps(self):
        tz, calls = self.client(GOOD["body"], GOOD["headers"], [[KEY]], api_key="k", headers={"PAYMENT-SIGNATURE": "p"})
        a = tz.request_signed("getNumber", query=QUERY)
        self.assertEqual(a.data, json.loads(GOOD["body"]))
        self.assertEqual((a.address, a.signed_at), (FILE["address"], FILE["signedAt"]))
        self.assertTrue(check_answer(json.loads(json.dumps(a.saved)), [a.key]).ok)
        tz.request_signed("getNumber", query=QUERY)
        asked = [sent for url, sent in calls if url == ANSWER_KEYS_URL]
        self.assertEqual([list(sent) for sent in asked], [["User-Agent"]])

    def test_a_key_that_changed_is_read_again_once(self):
        tz, calls = self.client(GOOD["body"], GOOD["headers"], [[{"kid": "old", "x": KEY["x"]}], [KEY]])
        tz.answer_keys()
        self.assertEqual(tz.request_signed("getNumber", query=QUERY).address, FILE["address"])
        self.assertEqual(sum(url == ANSWER_KEYS_URL for url, _ in calls), 2)

    def test_refuses(self):
        changed = GOOD["body"].replace(":1}", ":2}")
        for body, headers, query, keys, reason in (
            (GOOD["body"], {}, QUERY, [KEY], "unsigned"),
            (changed, GOOD["headers"], QUERY, [KEY], "altered"),
            (GOOD["body"], GOOD["headers"], {**QUERY, "period": "2026-11"}, [KEY], "other_address"),
            (GOOD["body"], GOOD["headers"], QUERY, [], "unknown_key"),
        ):
            with self.subTest(reason), self.assertRaises(AnswerCheckError) as caught:
                self.client(body, headers, [keys])[0].request_signed("getNumber", query=query)
            self.assertEqual(caught.exception.reason, reason)
        with self.assertRaises(TypeError):
            self.client(GOOD["body"], GOOD["headers"], [[KEY]])[0].request_signed("checkDraft")


if __name__ == "__main__":
    unittest.main()
