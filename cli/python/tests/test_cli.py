"""The tickerz command against fixtures of the public API. A fake fetch answers every request; nothing reaches
tickerz.com. Run: python3 -m unittest discover -s tests (from cli/python, with src on the path)."""

import json
import pathlib
import sys
import unittest
import urllib.error
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "src"))

from tickerz import __version__  # noqa: E402
from tickerz import cli  # noqa: E402

FIX = pathlib.Path(__file__).resolve().parents[2] / "node" / "test" / "fixtures"


def fixture(name):
    return json.loads((FIX / f"{name}.json").read_text(encoding="utf-8"))


def fake(routes):
    seen = []

    def send(method, url, headers, body, timeout):
        seen.append({"method": method, "url": url, "headers": headers, "body": body})
        assert url.startswith("https://tickerz.com/api/v1/"), url
        r = routes.get(url)
        if isinstance(r, Exception):
            raise r
        status, payload = (r[0], r[1]) if r else (404, {"error": "not_found", "detail": "no such route in the fixture"})
        rh = {}
        if len(r or ()) == 3:
            rh = r[2]
        raw = payload if isinstance(payload, bytes) else payload.encode("utf-8") if isinstance(payload, str) else json.dumps(payload).encode("utf-8")
        return status, rh, raw

    return send, seen


def call(argv, routes, color=False):
    send, seen = fake(routes)
    out, err = [], []
    code = cli.run(argv, send, out.append, err.append, color)
    return code, "\n".join(out), "\n".join(err), [c["url"] for c in seen]


MINTS = {"https://tickerz.com/api/v1/indices/mints": (200, fixture("mints"))}
LIST = {"https://tickerz.com/api/v1/indices": (200, fixture("list"))}


class Pieces(unittest.TestCase):
    def test_slug(self):
        self.assertEqual(cli.slug_of("$MINTS"), "mints")
        self.assertIsNone(cli.slug_of("../etc"))
        self.assertIsNone(cli.slug_of(""))

    def test_sparkline(self):
        self.assertEqual(cli.sparkline([1, 2, 3, 4, 5, 6, 7, 8]), "▁▂▃▄▅▆▇█")
        self.assertEqual(cli.sparkline([5, 5, 5]), "▄▄▄")
        self.assertEqual(cli.sparkline([5]), "")
        self.assertEqual(cli.sparkline([1, None, 3]), "▁█")

    def test_words(self):
        self.assertEqual(cli.num(43336), "43,336")
        self.assertEqual(cli.num(4.25), "4.25")
        self.assertEqual(cli.period_words("2026-12-01"), "Dec 1 2026")
        self.assertEqual(cli.period_words("2026-11-01", "month"), "Nov 2026")
        self.assertEqual(cli.change_words([{"value": 100}, {"value": 104.7}]), ("+4.7% on the period before", "up"))
        self.assertEqual(cli.change_words([{"value": -20}, {"value": 30}]), ("+50 on the period before", "up"))

    def test_user_agent(self):
        self.assertEqual(cli.USER_AGENT, f"tickerz-cli/{__version__}")
        seen = {}

        class Resp:
            status = 200

            def read(self):
                return b'{"ticker": "MINTS"}'

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

        def fake_open(req, timeout):
            seen["ua"] = req.get_header("User-agent")
            seen["url"] = req.full_url
            return Resp()

        with mock.patch("urllib.request.urlopen", fake_open):
            self.assertEqual(cli.fetch_json("https://tickerz.com/api/v1/indices/mints"), (200, {"ticker": "MINTS"}))
        self.assertEqual(seen["ua"], f"tickerz-cli/{__version__}")


class Commands(unittest.TestCase):
    def test_one_index(self):
        code, out, _, seen = call(["mints"], MINTS)
        self.assertEqual(code, 0)
        self.assertTrue(out.startswith("$MINTS  Memecoin launches"))
        self.assertIn("43,336 coins   Dec 1 2026\n", out)
        self.assertIn("▲ +4.7% on the day before", out)
        self.assertRegex(out, r"[▁▂▃▄▅▆▇█]{5}  last 5 days")
        self.assertIn("Next: likely 43,799 coins for Dec 2 2026", out)
        self.assertIn("8 in 10: 39,363 to 48,206. Display only.", out)
        self.assertTrue(out.endswith("https://tickerz.com/x/mints"))
        self.assertNotIn("\x1b[", out)
        self.assertNotRegex(out, "[–—]")
        self.assertEqual(seen, ["https://tickerz.com/api/v1/indices/mints"])

    def test_same_output_as_node(self):
        """The Python and Node commands print the same lines for the same record."""
        node = (FIX.parent / "expected-mints.txt")
        if node.exists():
            self.assertEqual(call(["mints"], MINTS)[1], node.read_text(encoding="utf-8").rstrip("\n"))

    def test_first_print(self):
        ix = fixture("mints")
        ix["first_print"] = {"period": "2026-12-01", "value": 43330}
        _, out, _, _ = call(["MINTS"], {"https://tickerz.com/api/v1/indices/mints": (200, ix)})
        self.assertIn("43,330 coins   Dec 1 2026, as first published", out)

    def test_withheld(self):
        ix = dict(fixture("mints"), latest_complete={"period": "2026-12-01", "value": None}, days=[], engine=None)
        _, out, _, _ = call(["mints"], {"https://tickerz.com/api/v1/indices/mints": (200, ix)})
        self.assertIn("keep this number off the API", out)
        self.assertNotIn("Next:", out)

    def test_color(self):
        _, out, _, _ = call(["mints"], MINTS, color=True)
        self.assertIn("\x1b[1;38;2;65;211;206m$MINTS", out)

    def test_json(self):
        _, out, _, _ = call(["mints", "--json"], MINTS)
        self.assertEqual(json.loads(out)["ticker"], "MINTS")

    def test_list(self):
        code, out, _, _ = call(["list"], LIST)
        self.assertEqual(code, 0)
        self.assertRegex(out, r"\$GOON\s+on tickerz\.com")
        self.assertRegex(out, r"\$MINTS\s+43,336 coins  Memecoin launches")
        self.assertIn("3 indexes.", out)
        self.assertEqual(len(json.loads(call(["list", "--json"], LIST)[1])["indices"]), 3)

    def test_errors(self):
        code, _, err, _ = call(["nope"], {})
        self.assertEqual(code, 1)
        self.assertIn("no index named NOPE", err)
        code, _, _, seen = call(["../x"], {})
        self.assertEqual((code, seen), (1, []))
        self.assertEqual(call(["mints"], {"https://tickerz.com/api/v1/indices/mints": (503, {"error": "halted"}, {"retry-after": "0"})})[0], 2)
        code, _, err, _ = call(["mints"], {"https://tickerz.com/api/v1/indices/mints": urllib.error.URLError("no network")})
        self.assertEqual(code, 2)
        self.assertIn("could not reach tickerz.com", err)
        self.assertEqual(call([], {})[0], 1)
        self.assertEqual(call(["--version"], {})[1], __version__)


B = "https://tickerz.com/api/v1"


class NewCommands(unittest.TestCase):
    def test_ask(self):
        code, out, _, _ = call(["ask", "how", "many", "memecoins"], {f"{B}/number?q=how+many+memecoins": (200, {"status": "answered", "ticker": "MINTS", "name": "Memecoin launches", "display": "43,336 coins", "value": 43336, "period": "2026-12-01", "period_kind": "day", "page": "https://tickerz.com/x/mints"})})
        self.assertEqual(code, 0)
        self.assertTrue(out.startswith("$MINTS  Memecoin launches\n43,336 coins   Dec 1 2026"), out)
        _, out, _, _ = call(["ask", "how many unicorns"], {f"{B}/number?q=how+many+unicorns": (200, {"status": "no_ticker", "note": "No ticker counts that yet."})})
        self.assertIn("No ticker counts that yet", out)

    def test_check(self):
        code, out, _, _ = call(["check", "$JOBS", "64k"], {f"{B}/check?claim=64k&ticker=JOBS": (200, {"ticker": "JOBS", "period": "2026-11-01", "verdict": "match_rounded", "matches": "first_print", "page": "https://tickerz.com/x/jobs"})})
        self.assertEqual(code, 0)
        self.assertIn("Matches once rounded  $JOBS 2026-11-01\nagainst the number first published", out)
        code, _, _, _ = call(["check", "jobs", "1", "--period", "2026-11-01"], {f"{B}/check?claim=1&ticker=jobs&period=2026-11-01": (200, {"ticker": "JOBS", "verdict": "no_match"})})
        self.assertEqual(code, 3)

    def test_search_board_status(self):
        _, out, _, _ = call(["search", "evictions"], {f"{B}/indices/search?q=evictions": (200, {"indices": [{"ticker": "EVICTED", "name": "NYC evictions", "counts": "evictions carried out"}]})})
        self.assertRegex(out, r"\$EVICTED\s+NYC evictions")
        assets = [{"symbol": "BTC", "name": "Bitcoin", "class": "crypto", "score": 41, "move_24h": 1.2, "vol_mult": 1.1}, {"symbol": "PEPE", "name": "Pepe", "class": "crypto", "score": 88, "move_24h": -12.5, "vol_mult": 4.2}, {"symbol": "NVDA", "name": "Nvidia", "class": "equity", "score": 95, "move_24h": 3, "vol_mult": 2}]
        _, out, _, _ = call(["board", "--class", "crypto"], {f"{B}/board": (200, {"updated_at": "2026-12-08T20:00:00Z", "assets": assets})})
        self.assertRegex(out, r"PEPE\s+88\s+-12\.5%\s+4\.2x vol  Pepe\nBTC")
        self.assertNotIn("NVDA", out)
        _, out, _, _ = call(["status"], {f"{B}/status": (200, {"state": "ok", "checked_at": "2026-12-08T20:00:00Z", "checks": [{"id": "board", "ok": True, "detail": "live"}]})})
        self.assertTrue(out.startswith("ok  checked 2026-12-08"))

    def test_api(self):
        _, out, _, seen = call(["ops"], {})
        self.assertRegex(out, r"(?m)^getHistory\s+GET\s+/history/\{symbol\}\s+\$0\.1 a call$")
        self.assertEqual(seen, [])
        _, out, _, _ = call(["api", "getIndexHistoryCsv", "ticker=jobs"], {f"{B}/indices/jobs/history.csv": (200, "ticker,period,value\nJOBS,2026-11-01,64000\n")})
        self.assertEqual(out, "ticker,period,value\nJOBS,2026-11-01,64000")
        send, seen = fake({f"{B}/number": (200, {"status": "no_ticker"})})
        cli.run(["api", "startNumber", "--body", '{"q":"how many robins"}'], send, lambda s: None, lambda s: None, False)
        self.assertEqual(seen[0]["method"], "POST")
        self.assertEqual(seen[0]["body"], b'{"q": "how many robins"}')
        code, _, err, _ = call(["api", "getHistory", "symbol=BTC"], {f"{B}/history/BTC": (402, {"x402Version": 2})})
        self.assertEqual(code, 4)
        self.assertIn("payment required ($0.1 a call over x402 or MPP", err)
        self.assertEqual(call(["api", "nope"], {})[0], 1)


class CliBinary(unittest.TestCase):
    def test_api_binary(self):
        proof = bytes([0, 255, 128, 10, 79, 84, 83])
        url = f"{B}/long-book/proof?edition=2026-11"
        send, _ = fake({url: (200, proof, {"content-type": "application/octet-stream"})})
        got = []
        code = cli.run(["api", "getLongBookProof", "edition=2026-11"], send, lambda s: None, lambda s: None, False, write_bytes=got.append)
        self.assertEqual((code, got), (0, [proof]))
        out = []
        cli.run(["api", "getLongBookProof", "edition=2026-11"], send, out.append, lambda s: None, False)
        import base64

        self.assertEqual(base64.b64decode(out[0]), proof)


class Transports(unittest.TestCase):
    def test_jsonl_and_binary(self):
        from tickerz import Tickerz

        send, _ = fake({f"{B}/gym?format=jsonl": (200, '{"id":1}\n{"id":2}\n', {"content-type": "application/x-ndjson"})})
        self.assertEqual(Tickerz(send=send).get_gym(format_="jsonl"), [{"id": 1}, {"id": 2}])
        proof = bytes([0, 255, 128, 10, 79, 84, 83])
        send, _ = fake({f"{B}/long-book/proof?edition=2026-11": (200, proof, {"content-type": "application/octet-stream"})})
        self.assertEqual(Tickerz(send=send).get_long_book_proof("2026-11"), proof)

    def test_response_formats_match_openapi(self):
        from tickerz import Tickerz, TickerzError

        csv = "ticker,period,value\nJOBS,2026-11-01,64000\n"
        proof = bytes([0, 255, 128, 10, 79, 84, 83])
        send, seen = fake({
            f"{B}/long-book/proof?edition=2026-11": (200, proof),
            f"{B}/indices/MINTS/history.csv": (200, csv),
            f"{B}/indices/proof": (200, {"day": "2026-12-08"}),
            f"{B}/indices/proof?format=ots": (200, proof),
            f"{B}/receipts/proof?event_id=example&horizon=24h&format=ots": (200, proof),
            f"{B}/receipts/dataset?format=csv": (200, csv),
            f"{B}/indices/proof?day=2026-12-01&format=ots": (404, {"title": "No proof on file", "error": "not_found"}),
        })
        tz = Tickerz(send=send)
        self.assertEqual(tz.request("getLongBookProof", query={"edition": "2026-11"}), proof)
        self.assertNotIn("Authorization", seen[0]["headers"])
        self.assertEqual(tz.request("getIndexHistoryCsv", path={"ticker": "MINTS"}), csv)
        self.assertEqual(tz.get_index_proof(), {"day": "2026-12-08"})
        self.assertEqual(tz.get_index_proof(format_="ots"), proof)
        self.assertEqual(tz.get_receipt_proof("example", "24h", format_="ots"), proof)
        self.assertEqual(tz.get_receipts_dataset(format_="csv"), csv)
        self.assertIn("application/octet-stream", seen[3]["headers"]["Accept"])
        with self.assertRaises(TickerzError) as caught:
            tz.get_index_proof(day="2026-12-01", format_="ots")
        self.assertEqual(caught.exception.problem["error"], "not_found")
        chunks = []
        code = cli.run(["api", "getIndexProof", "format=ots"], send, lambda s: None, lambda s: None, False, write_bytes=chunks.append)
        self.assertEqual((code, chunks), (0, [proof]))


class Client(unittest.TestCase):
    def test_new_public_reads(self):
        from tickerz import OPERATIONS, Tickerz

        spec = json.loads((FIX.parents[2] / "openapi.json").read_text(encoding="utf-8"))
        sample = spec["paths"]["/gym/sample"]["get"]["responses"]["200"]["content"]["application/json"]["examples"]["answer"]["value"]
        send, seen = fake({
            f"{B}/launch/usdcb": (200, {"ticker": "USDCB"}),
            f"{B}/cite/jobs/2026-10/165000": (200, {"ticker": "JOBS"}),
            f"{B}/cite/jobs/2026-10/165000/badge": (200, b"<svg/>"),
            f"{B}/observe/batch?day=2026-12-20": (200, {"count": 0}),
            f"{B}/sheet?since=2026-12-25T02%3A40%3A45Z": (200, "sheet\n"),
            f"{B}/revised?ticker=JOBS": (200, {"indexes": []}),
            f"{B}/gym/sample": (200, sample),
        })
        tz = Tickerz(send=send, api_key="", max_retries=0)
        self.assertEqual(tz.get_launched_ticker("usdcb")["ticker"], "USDCB")
        self.assertEqual(tz.get_cite("jobs", "2026-10", "165000")["ticker"], "JOBS")
        self.assertEqual(tz.get_cite_badge("jobs", "2026-10", "165000"), b"<svg/>")
        self.assertEqual(tz.get_observed_batch("2026-12-20")["count"], 0)
        self.assertEqual(tz.get_sheet(since="2026-12-25T02:40:45Z"), "sheet\n")
        self.assertEqual(tz.list_revised_numbers(ticker="JOBS"), {"indexes": []})
        self.assertEqual(tz.get_gym_sample(), sample)
        self.assertEqual([call["method"] for call in seen], ["GET"] * 7)
        self.assertEqual(sorted(key for key, op in OPERATIONS.items() if op["paid"]),
                         ["getBoardAt", "getGym", "getHistory", "getReceiptsFull"])

    def test_historical_reads(self):
        from tickerz import Tickerz, TickerzError

        spec = json.loads((FIX.parents[2] / "openapi.json").read_text(encoding="utf-8"))
        past = spec["paths"]["/number-at"]["get"]["responses"]["200"]["content"]["application/json"]["examples"]["sample"]["value"]
        unknown = {"kind": "observed", "series": {"key": "inhmfyjsau"}, "as_of": "2026-12-20",
                   "known": False, "reason": "not_on_record"}
        send, seen = fake({
            f"{B}/number-at?as_of=2026-11-20&ticker=%24JOBS&period=2026-10": (200, past),
            f"{B}/number-at?as_of=2026-12-20&series=inhmfyjsau": (200, unknown),
            f"{B}/observe/at?series=inhmfyjsau&as_of=2026-12-20": (200, unknown),
            f"{B}/observe/at?series=inhmfyjsau&as_of=2026-12-21": (503, {"error": "unavailable"}),
        })
        tz = Tickerz(send=send, api_key="", max_retries=0)
        self.assertEqual(tz.get_number_at("2026-11-20", ticker="$JOBS", period="2026-10"), past)
        self.assertEqual(tz.get_number_at("2026-12-20", series="inhmfyjsau"), unknown)
        self.assertEqual(tz.get_observed_at("inhmfyjsau", "2026-12-20"), unknown)
        with self.assertRaises(TickerzError) as caught:
            tz.get_observed_at("inhmfyjsau", "2026-12-21")
        self.assertEqual(caught.exception.status, 503)
        for call in seen:
            self.assertEqual(call["method"], "GET")
            self.assertIsNone(call["body"])
            self.assertNotIn("Authorization", call["headers"])

    def test_index_platforms(self):
        from tickerz import Tickerz, TickerzError

        spec = json.loads((FIX.parents[2] / "openapi.json").read_text(encoding="utf-8"))
        body = spec["paths"]["/indices/{ticker}/platforms"]["get"]["responses"]["200"]["content"]["application/json"]["examples"]["tiktok"]["value"]
        month = f"{B}/indices/MODBOT/platforms?month=2026-12&platform=tiktok"
        send, _ = fake({
            month: (200, body),
            f"{B}/indices/MODBOT/platforms": (200, body),
            f"{B}/indices/JOBS/platforms": (404, {"title": "No platforms", "error": "no_platforms"}),
        })
        tz = Tickerz(send=send, api_key="", max_retries=0)
        self.assertEqual(tz.get_index_platforms("$MODBOT", month="2026-12", platform="tiktok"), body)
        self.assertEqual(tz.get_index_platforms("MODBOT"), body)
        with self.assertRaises(TickerzError) as caught:
            tz.get_index_platforms("JOBS")
        self.assertEqual((caught.exception.status, caught.exception.problem["error"]), (404, "no_platforms"))
        code, out, _, _ = call(["api", "getIndexPlatforms", "ticker=MODBOT", "month=2026-12", "platform=tiktok"], {month: (200, body)})
        self.assertEqual((code, json.loads(out)), (0, body))

    def test_combined_schemas_keep_every_field(self):
        from typing import get_type_hints

        from tickerz import client

        index = get_type_hints(client.IndexDetailResponse)
        self.assertLessEqual(set(get_type_hints(client.IndexSummary)) | {"days", "platforms"}, set(index))
        self.assertLessEqual(set(get_type_hints(client.Question)) | {"proofs"}, set(get_type_hints(client.QuestionDetail)))

    def test_client(self):
        from tickerz import OPERATIONS, API_VERSION, PaymentRequiredError, Tickerz, TickerzError

        spec = json.loads((pathlib.Path(__file__).resolve().parents[2] / "openapi.json").read_text(encoding="utf-8"))
        ids = [op["operationId"] for path in spec["paths"].values() for op in path.values() if isinstance(op, dict) and "operationId" in op]
        self.assertCountEqual(OPERATIONS, ids)
        self.assertEqual(API_VERSION, spec["info"]["version"])
        candidates = {"ok": True, "q": "food permits", "state": "quiet", "count": 0, "series": []}
        send, _ = fake({f"{B}/crawler/series?q=food+permits&state=quiet": (200, candidates)})
        self.assertEqual(Tickerz(send=send).list_crawler_series(q="food permits", state="quiet"), candidates)
        send, seen = fake({f"{B}/indices/MINTS": (200, fixture("mints")), f"{B}/indices/nope": (404, {"title": "Not listed", "status": 404, "detail": "no index nope"})})
        tz = Tickerz(send=send)
        self.assertEqual(tz.base_url, B)
        self.assertEqual(tz.get_index("$MINTS")["ticker"], "MINTS")
        self.assertTrue(seen[0]["headers"]["User-Agent"].startswith("tickerz-python/"))
        with self.assertRaises(TickerzError) as ctx:
            tz.get_index("nope")
        self.assertEqual(ctx.exception.status, 404)
        self.assertEqual(ctx.exception.problem["detail"], "no index nope")
        send, _ = fake({f"{B}/board/at?ts=2026-12-01T00%3A00%3A00Z": (402, {})})
        with self.assertRaises(PaymentRequiredError) as p:
            Tickerz(send=send).get_board_at(ts="2026-12-01T00:00:00Z")
        self.assertEqual(p.exception.price, "0.05")
        send, seen = fake({f"{B}/status": (200, {"state": "ok"})})
        Tickerz(send=send, api_key="tk_test", headers={"PAYMENT-SIGNATURE": "sig"}).get_status()
        self.assertEqual(seen[0]["headers"]["Authorization"], "Bearer tk_test")
        self.assertEqual(seen[0]["headers"]["PAYMENT-SIGNATURE"], "sig")
        tries = []

        def flaky(method, url, headers, body, timeout):
            tries.append(1)
            return (503, {"retry-after": "0"}, b"{}") if len(tries) < 2 else (200, {}, b'{"state":"ok"}')

        self.assertEqual(Tickerz(send=flaky).get_status()["state"], "ok")
        self.assertEqual(len(tries), 2)

    def test_every_operation_is_a_method(self):
        import re as _re
        from tickerz import OPERATIONS, Tickerz

        for op in OPERATIONS:
            self.assertTrue(callable(getattr(Tickerz, _re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", op).lower(), None)), op)


if __name__ == "__main__":
    unittest.main()
