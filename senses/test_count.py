"""python senses/test_count.py: the rules, on made-up inputs. No network."""
import datetime as dt
import os
import tempfile

import numpy as np

import count as c

passed = 0


def check(name, ok):
    global passed
    assert ok, name
    passed += 1


# hum: a tone inside the band is read at its true size, and one outside it is not heard.
rate, t = 40.0, np.arange(2400) / 40.0
check("a 10 Hz tone of amplitude 100 reads 70.7", abs(c.minute_rms(100 * np.sin(2 * np.pi * 10 * t), rate) - 100 / 2**0.5) < 0.1)
check("a 1 Hz ocean wave is not heard", c.minute_rms(100 * np.sin(2 * np.pi * 1 * t), rate) < 0.1)
check("a constant offset is not heard", c.minute_rms(np.full(2400, 5000.0), rate) < 1e-6)

# london: only sure vehicles of a plausible size.
scores = np.zeros((6, 80))
scores[0, 2], scores[1, 7], scores[2, 0], scores[3, 2], scores[4, 5], scores[5, 3] = 0.9, 0.5, 0.99, 0.49, 0.9, 0.7
boxes = np.array([[0.5, 0.5, 0.1, 0.1]] * 4 + [[0.5, 0.5, 0.9, 0.9]] + [[0.5, 0.5, 0.1, 0.1]])
check("a car, a truck and a motorcycle count; a person, an unsure car and a box over the whole picture do not", c.vehicles(scores, boxes) == 3)
check("an old picture and a card shown on two cameras are left out", c.fresh([(b"a", 100), (b"b", 100), (b"b", 100), (b"c", -5000)], 200) == [b"a"])

look = lambda h, n=800, v=400: {"look": f"2026-12-26T{h}:00Z", "listed": "820", "pictures": str(n), "vehicles": str(v)}
check("five looks make a day", c.london_day("2026-12-26", [look(h) for h in range(11, 16)]) == ["2026-12-26", "50.0", 5, 4000, 2000])
check("three looks do not", c.london_day("2026-12-26", [look(h) for h in range(11, 14)]) is None)
check("a look with half the cameras is not used", c.london_day("2026-12-26", [look(h) for h in range(11, 14)] + [look(14, 400), look(15, 400)]) is None)

# files: a line is never changed.
c.HERE = tempfile.mkdtemp()
c.save("bolt", [["2026-12-02", 5, 4320]])
c.save("bolt", [["2026-12-02", 9, 4320], ["2026-12-01", 7, 4319]])
check("a day on file keeps its first number, in date order", [r["flashes"] for r in c.rows("bolt")] == ["7", "5"])

calls = []
c.bolt = lambda day: calls.append(day) or (None if day.day == 20 else 100, 4320)
check("an update reads the last ten finished days once", c.update("bolt", dt.datetime(2026, 12, 25, 3, tzinfo=dt.timezone.utc)) == 0 and calls[0] == dt.date(2026, 12, 24) and len(calls) == 10)
check("a day whose source is not whole is left out", "2026-12-20" not in {r["day"] for r in c.rows("bolt")})
check("before the source is whole the newest day waits", c.update("bolt", dt.datetime(2026, 12, 26, 1, tzinfo=dt.timezone.utc)) == 0 and dt.date(2026, 12, 25) not in calls)


# hum: a day with minutes missing waits; a station whose recorder changed stops the count.
c.hum_scale_holds = lambda: None
c.hum = lambda day: (1900, 450)
c.update("hum", dt.datetime(2026, 12, 25, 12, tzinfo=dt.timezone.utc))
check("a day with minutes missing waits three days", [r["day"] for r in c.rows("hum")][-1] == "2026-12-21")
c.hum = lambda day: (None, 0)
check("a source that has stopped fails the run", c.update("hum", dt.datetime(2026, 12, 31, 12, tzinfo=dt.timezone.utc)) == 1)

now = dt.datetime(2026, 12, 25, 3, tzinfo=dt.timezone.utc)
check("a day counted again matches its line", c.check("bolt", now) == 0)
c.bolt = lambda day: (101, 4320)
check("a day that no longer matches its line is an error", c.check("bolt", now) == 1)


def broken(day):
    raise OSError("down")


c.bolt = broken
check("a source that is down fails the run and writes nothing", c.update("bolt", dt.datetime(2026, 12, 26, 3, tzinfo=dt.timezone.utc)) == 1)

c.save("london-looks", [list(look(h).values()) for h in range(11, 15)])
c.close_london(dt.datetime(2026, 12, 26, 14, 30, tzinfo=dt.timezone.utc))
check("a day with a look still to come is not closed", c.rows("london") == [])
c.close_london(dt.datetime(2026, 12, 27, 3, tzinfo=dt.timezone.utc))
check("a last look that never came does not lose the day", [r["looks"] for r in c.rows("london")] == ["4"])

check("London is not late four days after its last line", c.london_stopped(dt.datetime(2026, 12, 30, 3, tzinfo=dt.timezone.utc)) == 0)
check("London with no line for longer fails the run", c.london_stopped(dt.datetime(2027, 1, 2, 3, tzinfo=dt.timezone.utc)) == 1)

for name in ("bolt", "hum", "london", "london-looks"):
    c.HERE = os.path.dirname(os.path.abspath(c.__file__))
    got = c.rows(name)
    keys = [r[c.HEADS[name][0]] for r in got]
    check(f"{name}.csv is in date order, each line once", keys == sorted(set(keys)))
print(f"{passed} passed")
