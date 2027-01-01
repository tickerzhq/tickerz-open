"""python senses/test_count.py: the rules, on made-up inputs. No network."""
import datetime as dt
import os
import tempfile
import types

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

# snow: each camera is read at its own noon, and a day needs most of the list.
from zoneinfo import ZoneInfo

check("noon in Chicago in winter is 18:00 UTC", c.noon_prefix("WI_X", ZoneInfo("America/Chicago"), dt.date(2026, 1, 20)) == "720/WI_X/WI_X___2026-01-20T18-")
check("and 17:00 in summer", c.noon_prefix("WI_X", ZoneInfo("America/Chicago"), dt.date(2026, 7, 20)) == "720/WI_X/WI_X___2026-07-20T17-")
check("one snowy picture in four is 25.0", c.snow_day(dt.date(2026, 1, 1), [c.SNOW_AT, -1, -1, -1], 4) == ("25.0", 4, 1))
check("a day with too few cameras has no number", c.snow_day(dt.date(2026, 1, 1), [1, 1], 4)[0] is None)
check("every camera on the list has a time zone", len(c.river_cameras()) == 697)
check("the line from bare ground to snow has the model's 512 parts", c.snow_line().shape == (512,))

# whale: a tone at the call's pitch is heard, one either side of it is not, and the pitch falls.
sec = np.arange(120000) / 2000.0
sea = np.random.default_rng(1).normal(0, 1e-3, 120000)
def sound(x):
    n = np.round(np.clip(x, -1, 1) * (2**23 - 1)).astype(np.int32)
    return np.stack([n & 255, n >> 8 & 255, n >> 16 & 255], 1).astype(np.uint8).tobytes()
pitch = c.whale_pitch(dt.date(2026, 11, 5))
check("the call was at 43.7 hertz in 2016 and near 41.3 in late 2026", abs(c.whale_pitch(dt.date(2016, 1, 1)) - 43.72) < 1e-9 and abs(pitch - 41.31) < 0.02)
check("a tone at the pitch stands out", c.song(c.loudness(sound(sea + 1e-2 * np.sin(2 * np.pi * (pitch + 0.5) * sec))), pitch) > 10)
check("plain noise does not", abs(c.song(c.loudness(sound(sea)), pitch)) < 1.5)
check("a tone beside the pitch does not", c.song(c.loudness(sound(sea + 1e-2 * np.sin(2 * np.pi * (pitch - 6.5) * sec))), pitch) < 0)
check("zeros are a dead microphone", c.dead(bytes(360000)))
check("so is one value over and over", c.dead(b"\x12\x34\x56" * 120000))
check("a quiet sea is not", not c.dead(sound(sea)))
check("a day MBARI lists no microphone for has no number, whatever its file holds", c.whale(dt.date(2024, 11, 20)) == ("", 0))
import struct
title = b"INFOINAM" + struct.pack("<I", 50) + b"MBARI ocean audio data, start 20261105T000000 UTC\0"
wav = b"RIFF" + struct.pack("<I", 0) + b"WAVE" + b"fmt " + struct.pack("<IHHIIHH", 16, 1, 1, 2000, 6000, 3, 24) + b"LIST" + struct.pack("<I", len(title)) + title + b"data" + struct.pack("<I", 9)
check("the word data in a file's title is not the sound", c.sound_shape(wav + b"abc" * 3) == ((1, 2000, 24), len(wav)))
try:
    c.sound_shape(b"RIFF\0\0\0\0WAVE" + b"LIST" + struct.pack("<I", len(title)) + title); check("a file with no sound is refused", False)
except RuntimeError:
    check("a file with no sound is refused", True)

nov = [{"day": f"2026-11-{d:02d}", "times_background": str(d)} for d in range(1, 31)]
every = {r["day"] for r in nov}
check("a month is its median day, once every day is posted and counted", c.whale_months(nov, every, dt.date(2026, 12, 3)) == [["2026-11-01", "15.5", 30]])
check("not before it ends", c.whale_months(nov, every, dt.date(2026, 11, 30)) == [])
check("not while a day is still to be posted", c.whale_months(nov[:29], every - {"2026-11-30"}, dt.date(2026, 12, 20)) == [])
check("nor while a posted day is still to be counted", c.whale_months(nov[:29], every, dt.date(2027, 6, 1)) == [])
check("a day never posted stops holding the month after the long wait", c.whale_months(nov[:29], every - {"2026-11-30"}, dt.date(2027, 3, 31)) == [["2026-11-01", "15.0", 29]])
quiet = [{**r, "times_background": ""} if int(r["day"][8:]) > 19 else r for r in nov]
check("nineteen days with sound are not a month", c.whale_months(quiet, every, dt.date(2027, 6, 1)) == [])

# rover: metres by the month of the Mars day, both rovers together, and a month with no drive is 0.
drive = lambda sol, m: {"properties": {"sol": sol, "dist_m": m}}
new_file = dt.date(2027, 3, 15)
msl, m20 = {"features": [drive(5100, 10.4), drive(5160, 5)]}, {"features": [drive(2060, 20), drive(2060, 0.0)]}
mars = c.rover_months({"MSL": (msl, new_file), "M20": (m20, new_file)}, dt.date(2027, 3, 15))
check("drives land in their month, and a month with none is 0", [r[1] for r in mars] == [30, 0, 5] and mars[0][2] == 2)
check("a file from two days after February does not close February", [r[0] for r in c.rover_months({"MSL": (msl, dt.date(2027, 3, 2)), "M20": (m20, dt.date(2027, 3, 2))}, dt.date(2027, 3, 15))][-1] == "2027-01-01")
check("a month closes two weeks after it ends", c.closed("2026-12", dt.date(2027, 1, 15), 14) and not c.closed("2026-12", dt.date(2027, 1, 14), 14))
check("a file NASA stopped changing never prints a later month", [r[0] for r in c.rover_months({"MSL": (msl, new_file), "M20": (m20, dt.date(2027, 1, 20))}, dt.date(2027, 3, 15))] == ["2026-12-01"])
check("a file last changed just after a month ends does not close it", c.rover_months({"MSL": (msl, new_file), "M20": (m20, dt.date(2027, 1, 14))}, dt.date(2027, 3, 15)) == [])
for name, bad in (("a negative drive", {"features": [drive(5100, -1)]}), ("a file with no drives", {"features": []})):
    try:
        c.rover_months({"MSL": (bad, new_file)}, dt.date(2027, 3, 15)); check(name + " is refused", False)
    except RuntimeError:
        check(name + " is refused", True)

# check: a second snow count may differ by two cameras, never by three. The others must match exactly.
line = {"day": "2026-01-01", "per_100_cameras": "50.0", "cameras": "600", "snowy": "300"}
check("two cameras of slack", c.same_count("snow", line, "50.3", [600, 302]) and not c.same_count("snow", line, "50.5", [600, 303]))
check("none for sound", not c.same_count("whale", {"day": "d", "times_background": "1.00", "minutes": "96"}, "1.01", [96]))

# months: a closed month keeps its first count. A source that moved is an error once, kept beside it, and prints nothing that run.
c.HERE = tempfile.mkdtemp()
at = dt.datetime(2027, 1, 20, tzinfo=dt.timezone.utc)
check("a new month is added", c.close_months("rover-months", [["2026-11-01", 210, 5]], at) == 0)
check("the same month again is nothing", c.close_months("rover-months", [["2026-11-01", 210, 5]], at) == 0)
moved = [["2026-11-01", 250, 6], ["2026-12-01", 90, 2]]
check("a month NASA corrected is an error", c.close_months("rover-months", moved, at) == 1)
check("its line stays and nothing new is printed", c.rows("rover-months") == [{"day": "2026-11-01", "metres": "210", "drives": "5"}])
check("what it says now is kept", [r["now"] for r in c.rows("month-revisions")] == ["250/6"])
check("a month that goes back is written too", c.close_months("rover-months", [["2026-11-01", 210, 5]], at) == 1 and c.rows("month-revisions")[-1]["now"] == "210/5")
check("and that it moved again", c.close_months("rover-months", moved, at) == 1)
check("the next run is quiet and goes on", c.close_months("rover-months", moved, at) == 0 and len(c.rows("rover-months")) == 2)

# days: a day the source never posted has no line, and a day that broke fails the run.
import urllib.error

def day_of(d):
    if d.day == 2:
        raise urllib.error.HTTPError("u", 404, "not found", None, None)
    if d.day == 3:
        raise TimeoutError("slow")
    return "1.00", 96
real, c.whale = c.whale, day_of
out = os.path.join(tempfile.mkdtemp(), "out.csv")
check("a missing day is a gap", c.main(["days", "whale", "2026-01-01", "2026-01-02", out]) == 0 and open(out).read() == "2026-01-01,1.00,96\n")
check("a broken day fails", c.main(["days", "whale", "2026-01-01", "2026-01-03", out]) == 1)
# whale: every day posted and not on file is counted, however late it came.
c.HERE = tempfile.mkdtemp()
c.sound_files = lambda: {"2026-01-01": "2026-01-03", "2026-03-30": "2026-06-29", "2026-04-01": "2026-06-29"}
c.whale = lambda d: ("", 3) if d.month == 3 else ("2.00", 96)
late = dt.datetime(2026, 7, 1, tzinfo=dt.timezone.utc)
check("late days are counted", c.update_whale(late) == 0 and [r["times_background"] for r in c.rows("whale")] == ["2.00", "", "2.00"])
def broken_day(d):
    raise RuntimeError("the sound file changed shape")
c.whale = broken_day
check("days on file are not read again", c.update_whale(late) == 0)
c.sound_files = lambda: {"2026-04-02": "2026-06-20"}
check("a file that cannot be read fails the run", c.update_whale(late) == 1)
check("for a month, then its day has no number", c.update_whale(late + dt.timedelta(30)) == 0 and c.rows("whale")[-1] == {"day": "2026-04-02", "times_background": "", "minutes": "0"})
def slow_day(d):
    raise TimeoutError("slow")
c.whale, c.sound_files = slow_day, lambda: {"2026-04-03": "2026-04-05"}
check("a slow source is never given up on", c.update_whale(late) == 1 and len(c.rows("whale")) == 4)

# rover: a file cut short adds nothing, on any run, however new its date.
import json
c.HERE = tempfile.mkdtemp()
c.save("rover-months", [["2026-11-01", 30, 2], ["2026-12-01", 0, 0]])
real_get, c.ROVERS = c.get, {"MSL": c.ROVERS["MSL"]}
c.get = lambda url, *a: (json.dumps({"features": [drive(5100, 10.4), drive(5220, 5)]}).encode(), {"last-modified": "Tue, 20 Apr 2027 00:00:00 GMT"})
for run in (1, 2):
    check(f"a short file adds nothing, run {run}", c.update_rover(dt.datetime(2027, 4, 21, tzinfo=dt.timezone.utc)) == 1 and len(c.rows("rover-months")) == 2)
# rover: a drive NASA takes out holds the count for two weeks, by name, then its month keeps its line and the count goes on.
c.HERE = tempfile.mkdtemp()
c.save("rover-months", [["2026-12-01", 30, 3], ["2027-01-01", 0, 0]])
points = [drive(5100, 10.4), drive(5100, 20), drive(5220, 5)]
c.get = lambda url, *a: (json.dumps({"features": points}).encode(), {"last-modified": "Tue, 20 Apr 2027 00:00:00 GMT"})
on = lambda d: c.update_rover(dt.datetime(2027, 4, d, tzinfo=dt.timezone.utc))
held = lambda: [(r["seen"], r["missing"]) for r in c.rows("rover-holds")]
check("one drive gone holds the count and is named", on(1) == 1 and held() == [("2027-04-01", "2026-12:1:30")])
check("the same drive gone the next day is one line", on(2) == 1 and len(held()) == 1 and len(c.rows("rover-months")) == 2)
points.append(drive(5100, 0.05))
check("the file whole again goes on by itself", on(3) == 0 and [r["day"] for r in c.rows("rover-months")][-1] == "2027-02-01")
check("and that is kept too", held()[-1] == ("2027-04-03", ""))
points.pop()
check("gone again starts the two weeks again", on(4) == 1 and held()[-1] == ("2027-04-04", "2026-12:1:30"))
check("still held on day thirteen", on(17) == 1 and len(held()) == 3)
c.HERE = tempfile.mkdtemp()
c.save("rover-months", [["2026-12-01", 30, 3], ["2027-01-01", 0, 0]])
on(1)
check("after two weeks NASA's count is written beside the month", on(15) == 1 and [(r["day"], r["first"], r["now"]) for r in c.rows("month-revisions")] == [("2026-12-01", "30/3", "30/2")])
check("the next run is quiet and adds the new months", on(16) == 0 and [r["day"] for r in c.rows("rover-months")][-1] == "2027-03-01")
check("the month keeps the number it was published with", c.rows("rover-months")[0] == {"day": "2026-12-01", "metres": "30", "drives": "3"})
check("and the runs after stay quiet", on(17) == 0 and on(29) == 0)
c.HERE = tempfile.mkdtemp()
c.save("rover-months", [["2026-12-01", 300, 30], ["2027-01-01", 0, 0]])
check("many drives gone is a broken file, however long it lasts", on(1) == 1 and on(30) == 1 and c.rows("month-revisions") == [])
c.HERE = tempfile.mkdtemp()
c.save("rover-months", [["2026-12-01", 30, 3], ["2027-01-01", 0, 0]])
on(1)
points[1] = drive(5100, 12)
check("another drive gone in place of the first starts the two weeks again", on(15) == 1 and held()[-1] == ("2027-04-15", "2026-12:1:22") and c.rows("month-revisions") == [])
check("and is accepted two weeks after that", on(29) == 1 and c.rows("month-revisions")[-1]["now"] == "22/2")
c.HERE = tempfile.mkdtemp()
c.save("rover-months", [["2026-11-01", 8, 1], ["2026-12-01", 22, 2], ["2027-01-01", 0, 0]])
check("the first month's only drive gone is named", on(1) == 1 and held() == [("2027-04-01", "2026-11:1:0")])
check("after two weeks its new count is 0", on(15) == 1 and [(r["day"], r["first"], r["now"]) for r in c.rows("month-revisions")] == [("2026-11-01", "8/1", "0/0")])
check("and the count goes on", on(16) == 0 and [r["day"] for r in c.rows("rover-months")][-1] == "2027-03-01")
c.HERE = tempfile.mkdtemp()
c.save("rover-months", [["2026-12-01", 22, 2], ["2027-01-01", 0, 0], ["2027-02-01", 5, 1]])
points[:] = [drive(5100, 10), drive(5100, 12)]
c.get = lambda url, *a: (json.dumps({"features": points}).encode(), {"last-modified": "Wed, 20 Jan 2027 00:00:00 GMT"})
check("an old file is never read as drives taken out", on(1) == 1 and on(30) == 1 and c.rows("month-revisions") == [])
# rover: one file loses its newest drives, for good and under a fresh date. The other rover's alone never make a month.
c.HERE, c.ROVERS = tempfile.mkdtemp(), {"MSL": c.ROVERS["MSL"], "M20": dt.datetime(2012, 8, 6, 5, 17)}
c.save("rover-months", [["2026-12-01", 32, 3], ["2027-01-01", 0, 0]])
one, two = [drive(5100, 10), drive(5220, 5)], [drive(5070, 7)]
c.get = lambda url, *a: (json.dumps({"features": one if "MSL" in url else two}).encode(), {"last-modified": "Tue, 20 Apr 2027 00:00:00 GMT"})
check("a file that lost its end holds however long it lasts", on(1) == 1 and on(30) == 1 and len(c.rows("rover-months")) == 2 and c.rows("month-revisions") == [])
two.append(drive(5220, 0))
check("a point it did not drive to does not end that", on(30) == 1 and c.rows("month-revisions") == [])
two[-1] = drive(5220, 6)
check("once that rover drives on, the gap is taken as NASA's", on(30) == 1 and [r["day"] for r in c.rows("month-revisions")] == ["2026-12-01"])
c.get = real_get
c.whale = real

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


def hum_error(code):
    def read(day):
        raise c.urllib.error.HTTPError("", code, "", {}, None)

    return read


c.hum = hum_error(404)
check("a station's file not posted yet does not fail the run", c.update("hum", dt.datetime(2026, 12, 26, 12, tzinfo=dt.timezone.utc)) == 0)
check("a station out for days does", c.update("hum", dt.datetime(2026, 12, 31, 12, tzinfo=dt.timezone.utc)) == 1)
c.hum = hum_error(503)
check("a server that refuses fails the run at once", c.update("hum", dt.datetime(2026, 12, 26, 12, tzinfo=dt.timezone.utc)) == 1)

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

# -- meteors
D = dt.date
link = lambda d, a, b: f'<a href="traj_summary_{d}_solrange_{a}.0-{b}.0.txt">'
page = link("20261206", 254, 255) + link("20261207", 255, 256) + link("20261208", 256, 257) + link("20261209", 257, 258)
names = lambda got: [n[13:21] + n[31:34] for n in got]
check("a day is in the file that starts on it and the one before", names(c.sky_files(page, D(2026, 12, 8))) == ["20261207255", "20261208256"])
check("a day whose next file is not posted is not counted", c.sky_files(page, D(2026, 12, 9)) is None)
check("a day with a file missing beside it is not counted", c.sky_files(page.replace("20261208_solrange_256.0-257.0", "gone"), D(2026, 12, 8)) is None)
skip = link("20260418", 28, 29) + link("20260419", 29, 30) + link("20260421", 30, 31)
check("a date with no file of its own is in the one before", names(c.sky_files(skip, D(2026, 4, 20))) == ["20260419029"[:8] + "29."])
two = link("20260318", 357, 358) + link("20260322", 2, 3) + link("20260319", 358, 359) + link("20260320", 0, 1) + link("20260320", 359, 360) + link("20260321", 1, 2)
check("two files on one date, either side of 360, are both read in order", [n[31:34] for n in c.sky_files(two, D(2026, 3, 20))] == ["358", "359", "0.0"])
check("and so are the days on either side of it", [len(c.sky_files(two, D(2026, 3, d))) for d in (19, 21)] == [2, 2])
row = lambda i, at, cams: ";".join([i, "0", at] + ["x"] * 82 + [cams])
name = "traj_summary_20261207_solrange_255.0-256.0.txt"
head = lambda first, third, last: "#  " + ";".join([first, "x", third] + ["x"] * 82 + [last]) + "\n"
made = lambda d: f"# Summary generated on {d} 05:50:00.1+00:00 UTC\n\r\n" + head("Unique trajectory", "Beginning", "Participating") + head("identifier", "UTC Time", "stations") + "\n"
text = made("2026-12-21") + row("a", "2026-12-07 23:59:59.9", "US0001,US0002") + "\n" + row("b", "2026-12-08 00:00:00.1", "US0001,US0003") + "\n"
check("a meteor counts on the UTC day it began", c.meteor_lines(name, text, D(2026, 12, 8)) == {"b": (0.1 / 60, ["US0001", "US0003"])})
for what, bad in (("a file still being worked on", text.replace("2026-12-21", "2026-12-20")), ("a line with a column gone", text + "c;0;2026-12-08 00:00:01\n"), ("a file whose columns changed places", text.replace("UTC Time", "Duration"))):
    try:
        c.meteor_lines(name, bad, D(2026, 12, 8))
        check(what + " is refused", False)
    except RuntimeError:
        check(what + " is refused", True)

whole = made("2026-12-22") + "".join(row(str(h), f"2026-12-08 {h:02}:30:00.0", "US0001,US0002") + "\n" for h in range(24))
real, c.sky = c.sky, lambda name: whole if name else page
check("a day is its meteors, its cameras and its longest silence", c.meteors(D(2026, 12, 8)) == (24, 2, 60))
whole = "".join(line + "\n" for line in whole.split("\n") if not any(f" {h:02}:30" in line for h in range(3, 8)))
check("a day with a silence of over four hours is not counted", c.meteors(D(2026, 12, 8)) == (None, 2, 360))
c.sky = real

# -- ships
points = [types.SimpleNamespace(col=x * 5000, row=y * 4000, x=55.6 + x * 0.5 - y * 0.05, y=27.4 - y * 0.35 - x * 0.02) for x in range(6) for y in range(6)]
there, back = c.places(points)
check("a place in the picture and its longitude and latitude agree both ways", np.abs(back(*there(np.array([9000.0]), np.array([7000.0])).T) - [9000, 7000]).max() < 1)
sea = np.random.default_rng(1).normal(30, 3, (400, 500)).astype("f4")
water = np.ones(sea.shape, bool)
check("open sea has no ships", c.bright(sea, sea, water) == [])
ship = sea.copy()
ship[100:106, 200:206] = 400
ship[300:302, 50:53] = 400
check("a large ship and a small one are two things, with their sizes", sorted(a for *_, a in c.bright(ship, ship, water)) == [6, 36])
check("something bright in one channel only is not a ship", c.bright(ship, sea, water) == [])
water[90:120, 190:220] = False
check("nothing outside the water counts", [a for *_, a in c.bright(ship, ship, water)] == [6])
one = [(26.5, 56.5, 30), (26.6, 56.5, 24)]
check("a pass's line is its large ships", c.pass_line("2026-03-01T02:06Z", 93, "1c", one, 0.99) == ["2026-03-01T02:06Z", 1, 93, "1c", 30])
check("a pass with something wider than any ship has no number", c.pass_line("2026-05-30T02:14Z", 166, "1d", [*one, (26.4, 56.5, 1963)], 1.0)[1] == "")
check("a pass that missed part of the water has no line", c.pass_line("2026-03-01T02:06Z", 93, "1c", one, 0.9) is None)
lines = [{"pass": f"2026-11-{d:02}T02:06Z", "large_ships": str(n)} for d, n in zip(range(1, 10), [2, 3, 1, 2, "", 4, 2, 3, 2])]
cut, whole_ship, beside = (26.5, 56.5, 12), (26.5005, 56.5005, 36), (26.5018, 56.5, 25)
check("a ship cut by the edge of one part keeps its whole size from the other", c.add_part([cut], [whole_ship]) == [whole_ship] and c.add_part([whole_ship], [cut]) == [whole_ship])
check("two ships side by side in one part stay two, and in the next part too", len(c.add_part([], [whole_ship, beside])) == 2 and len(c.add_part([whole_ship, beside], [whole_ship, beside])) == 2)
kept = [["2026-12-20T02:06Z", 2, 93, "1c", 30], RuntimeError("bad picture"), ["2026-12-22T02:06Z", 3, 93, "1c", 30]]
real, c.hormuz = c.hormuz, lambda *a: iter(kept)
check("a picture that cannot be read fails the run and costs no other pass", c.update_hormuz(dt.datetime(2026, 12, 26, 3, tzinfo=dt.timezone.utc)) == 1 and [r["large_ships"] for r in c.rows("hormuz")] == ["2", "3"])
c.hormuz = lambda *a: iter([["2026-12-20T02:06Z", 5, 93, "1c", 30]])
check("a pass counted again that moved is an error", c.check_hormuz(dt.datetime(2026, 12, 29, 3, tzinfo=dt.timezone.utc)) == 1)
c.hormuz = real
check("a month is the average of its passes, storms left out", c.hormuz_months(lines, D(2026, 12, 6)) == [["2026-11-01", "2.4", 8]])
check("a month waits five days", c.hormuz_months(lines, D(2026, 12, 5)) == [])
check("a month with too few passes has no line", c.hormuz_months(lines[:7], D(2026, 12, 9)) == [])

# -- flares
held, c.HERE = c.HERE, os.path.dirname(os.path.abspath(c.__file__))
land = c.iraq_south()
c.HERE = held
check("Rumaila is on the map; Kuwait, Iran and Baghdad are not", [bool(v) for v in c.squares(np.array([30.40, 29.05, 31.0, 33.3]), np.array([47.30, 47.6, 48.55, 44.4]), land)[0]] == [True, False, False, False])
same_place = c.squares(np.array([30.401, 30.404, 30.451]), np.array([47.301, 47.304, 47.301]), land)[1]
check("two flames in one square are one place, and the next square is another", len(set(same_place.tolist())) == 2)
first, again = (0, 40, 0, [(1, 5.0)]), (85, 60, 5, [(1, 4.0), (2, 3.0)])
joined = [85, 100, 5, [(1, 5.0), (1, 4.0), (2, 3.0)]]
check("pictures taken one after the other are one pass", c.clearest([first, again]) == joined)
check("of two clear passes, the one that saw more land counts", c.clearest([first, again, (6100, 80, 0, [(3, 1.0)])]) == joined)
check("a pass under cloud gives way to a clear one", c.clearest([(0, 100, 6, []), (6100, 80, 0, [(3, 1.0)])]) == [6100, 80, 0, [(3, 1.0)]])
check("with no clear pass, the clearest", c.clearest([(0, 100, 60, []), (6100, 80, 8, [])])[2] == 8)
check("points NOAA never processed are not clear land", 0 in c.HIDDEN and 1 in c.HIDDEN and 5 not in c.HIDDEN)
check("a pass that saw only an edge is not", c.clearest([(0, 40, 0, [])]) is None)
nights = [{"day": f"2026-11-{d:02}", "places": str(n)} for d, n in zip(range(1, 31), [40, 42, "", 41, 14, "", 44, 40, *[""] * 22])]
check("a month is its middle clear night, whatever one foggy night says", c.flare_months(nights, D(2026, 12, 3)) == [["2026-11-01", 40, 6]])
check("a month with a night still to come waits for it", c.flare_months(nights[:-1], D(2026, 12, 12)) == [])
check("a night that never came is given up", c.flare_months(nights[:-1], D(2026, 12, 13)) == [["2026-11-01", 40, 6]])
check("a month with too few clear nights has no line", c.flare_months([{**n, "places": ""} if i > 4 else n for i, n in enumerate(nights)], D(2026, 12, 13)) == [])
real, c.flares = c.flares, lambda day: ("", 31, 4, 9)
check("a cloudy night is on file without a number", c.update_flares(dt.datetime(2026, 12, 26, 10, 20, tzinfo=dt.timezone.utc)) == 0 and c.rows("flares")[-1] == {"day": "2026-12-25", "places": "", "clear_pct": "31", "fire_pixels": "4", "megawatts": "9"})
c.flares = lambda day: (None, 12, 0, 0)
check("a night still being posted has no line", c.update("flares", dt.datetime(2026, 12, 27, 10, 20, tzinfo=dt.timezone.utc)) == 0 and c.rows("flares")[-1]["day"] == "2026-12-25")
c.flares = real

for name in ("bolt", "hum", "london", "london-looks", "meteors", "hormuz", "flares"):
    c.HERE = os.path.dirname(os.path.abspath(c.__file__))
    got = c.rows(name)
    keys = [r[c.HEADS[name][0]] for r in got]
    check(f"{name}.csv is in date order, each line once", keys == sorted(set(keys)))
check("the water is the strait's own map", c.strait_water().shape == (4444, 4500))
print(f"{passed} passed")
