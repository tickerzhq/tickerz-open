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


def call(argv, routes, color=False):
    seen, out, err = [], [], []

    def fetch(url):
        seen.append(url)
        assert url.startswith("https://tickerz.com/api/v1/indices"), url
        r = routes.get(url)
        if isinstance(r, Exception):
            raise r
        return (r or (404, {"error": "not_found"}))

    code = cli.run(argv, fetch, out.append, err.append, color)
    return code, "\n".join(out), "\n".join(err), seen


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
        self.assertIn("8 in 10: 39,363 to 48,206. A forecast, display only.", out)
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
        self.assertEqual(call(["mints"], {"https://tickerz.com/api/v1/indices/mints": (503, {"error": "halted"})})[0], 2)
        code, _, err, _ = call(["mints"], {"https://tickerz.com/api/v1/indices/mints": urllib.error.URLError("no network")})
        self.assertEqual(code, 2)
        self.assertIn("could not reach tickerz.com", err)
        self.assertEqual(call([], {})[0], 1)
        self.assertEqual(call(["--version"], {})[1], __version__)


if __name__ == "__main__":
    unittest.main()
