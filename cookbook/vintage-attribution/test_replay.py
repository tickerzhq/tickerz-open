import unittest
from replay import CELLS, Unavailable, effects, replay, synthetic

END = "2025-02-01T00:00:00Z"


class Controls(unittest.TestCase):
    def test_two_truths(self):
        result = replay(synthetic(), END)
        self.assertEqual(result[3]["scores"]["first"]["intervals80"], {})
        first = result[-1]["scores"]["first"]
        final = result[-1]["scores"]["final"]
        self.assertEqual(first["absolute_error"], dict(FF=0,FR=1,RF=3,RR=6))
        self.assertEqual(final["absolute_error"], dict(FF=6,FR=5,RF=3,RR=0))
        self.assertEqual(first["effects"], dict(input_only=3,label_only=1,interaction=2,total=6))
        self.assertEqual(final["effects"], dict(input_only=-3,label_only=-1,interaction=-2,total=-6))
        for score in (first,final):
            for c in CELLS:
                self.assertEqual(score["intervals80"][c],dict(radius=score["absolute_error"][c],covered=True))

    def test_exact_controls(self):
        for losses, expected in [((2,2,2,2),(0,0,0,0)), ((1,1,4,4),(3,0,0,3)),
                                 ((1,4,1,4),(0,3,0,3)), ((1,1,1,4),(0,0,3,3))]:
            self.assertEqual(tuple(effects(dict(zip(CELLS,losses))).values()),expected)

    def test_future_and_missing(self):
        for field in ("inputs","labels"):
            for stamp, error, reason in [("2025-01-03T12:00:01Z",ValueError,"future"),
                                          (None,Unavailable,"missing"),("2025-01-03",Unavailable,"ambiguous")]:
                rows = synthetic()
                rows[0][field]["R"]["observed"] = stamp
                with self.assertRaisesRegex(error,reason):
                    replay(rows,END)

    def test_publication_order_is_independent_of_collection(self):
        rows = synthetic()
        pair = rows[0]["inputs"]
        pair["F"]["observed"] = pair["R"]["observed"]
        rows[0]["first"]["observed"] = rows[2]["origin"]
        scores = replay(rows, END)[1]["scores"]
        self.assertEqual(scores["first"]["calibration_n"], 0)
        self.assertEqual(scores["final"]["calibration_n"], 1)
        pair["F"]["observed"] = rows[0]["origin"]
        replay(rows, END)
        pair["F"]["observed"] = rows[1]["origin"]
        with self.assertRaisesRegex(ValueError, "future"):
            replay(rows, END)

    def test_late_value_is_never_read(self):
        rows = synthetic()
        rows[-1]["final"]["value"] = float("nan")
        scores = replay(rows, "2025-01-21T12:00:00Z")[-1]["scores"]
        self.assertEqual(scores["first"]["value"], 10)
        self.assertEqual(scores["final"], {"unavailable": "after scoring cutoff"})
        with self.assertRaisesRegex(ValueError, "invalid value"):
            replay(rows, END)

    def test_delayed_truth(self):
        rows = synthetic()
        rows[0]["final"]["observed"] = "2025-01-19T12:00:01Z"
        scores = replay(rows,END)[-1]["scores"]
        self.assertEqual(scores["first"]["calibration_n"],4)
        self.assertEqual(scores["final"]["calibration_n"],3)
        self.assertFalse(scores["final"]["intervals80"])
        self.assertEqual(replay(rows,"2025-01-21T12:00:00Z")[-1]["scores"]["final"],
                         {"unavailable":"after scoring cutoff"})

    def test_cutoff_and_truth_availability(self):
        rows = synthetic()
        rows[0]["inputs"]["R"]["observed"] = rows[0]["origin"]
        rows[0]["final"]["observed"] = rows[1]["origin"]
        rows[2]["final"] = None
        scores = replay(rows, END)
        self.assertEqual(scores[1]["scores"]["final"]["calibration_n"], 1)
        self.assertEqual(scores[2]["scores"]["final"], {"unavailable": "missing timestamp"})
        self.assertEqual(scores[-1]["scores"]["final"]["calibration_n"], 3)
        self.assertEqual(scores[-1]["scores"]["first"]["calibration_n"], 4)

    def test_held_out_error_cannot_set_radius(self):
        rows = synthetic()
        rows[-1]["first"]["value"] = 99
        score = replay(rows, END)[-1]["scores"]["first"]
        self.assertEqual(score["intervals80"]["FF"], dict(radius=0, covered=False))

    def test_known_target_and_mismatched_cells(self):
        for mutate in (lambda r:r["forecasts"].pop(),
                       lambda r:r["forecasts"][0].update(label_id="wrong"),
                       lambda r:r["forecasts"][0].update(origin="wrong"),
                       lambda r:r["forecasts"][0].update(target="wrong"),
                       lambda r:r["forecasts"][0].update(horizon="2 days"),
                       lambda r:r["forecasts"][0].update(unit="percent"),
                       lambda r:r["forecasts"][0].update(model="another"),
                       lambda r:r["forecasts"].__setitem__(1,r["forecasts"][0]),
                       lambda r:r["forecasts"].append(r["forecasts"][0]),
                       lambda r:r["first"].update(published=r["origin"])):
            rows = synthetic()
            mutate(rows[0])
            with self.assertRaises(ValueError):
                replay(rows,END)


if __name__ == "__main__":
    unittest.main()
