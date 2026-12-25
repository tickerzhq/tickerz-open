"""Counts from things that are not numbers: a camera in orbit, a seismometer and street cameras.

  bolt    lightning flashes GOES-19's lightning camera saw in a UTC day (NOAA, public domain)
  hum     how hard the ground under one Los Angeles station shook, 8 am to 4 pm, at the pitch people make (SCEDC)
  london  vehicles in view on London's traffic cameras, five looks a day (Powered by TfL Open Data)

Each writes one line a day to its CSV here. A line is never changed: a day is read once, after its source is whole.
A picture is held in memory while its vehicles are counted, then dropped. No plate, face or person is read or kept.

  python senses/count.py bolt 2026-12-23      print one day's count, write nothing
  python senses/count.py update bolt hum      add every finished day that is missing
  python senses/count.py check bolt hum       count a day from last week again: it must match its line
  python senses/count.py look                 one look at London's cameras now
"""
import csv
import datetime as dt
import hashlib
import io
import os
import re
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from zoneinfo import ZoneInfo

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
AGENT = {"User-Agent": "tickerz-agent/senses"}
DAY = dt.timedelta(days=1)
HEADS = {
    "bolt": ["day", "flashes", "files"],
    "hum": ["day", "nm_per_s", "minutes"],
    "london": ["day", "vehicles_per_100_pictures", "looks", "pictures", "vehicles"],
    "london-looks": ["look", "listed", "pictures", "vehicles"],
}


def get(url: str, timeout: int = 60, tries: int = 3):
    """The body and the headers. A failure is raised, never read as zero."""
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=timeout) as r:
                return r.read(), r.headers
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(1 + i)


# ---------------------------------------------------------------------------------------------------------------- bolt
GOES = "https://noaa-goes19.s3.amazonaws.com/"
#: One file every 20 seconds is 4,320 a day. A day missing more than 1 in 100 is left out, not guessed.
BOLT_MIN_FILES = 4277


def flashes(key: str) -> int:
    import h5py

    with h5py.File(io.BytesIO(get(GOES + key)[0]), "r") as f:
        return int(f["flash_id"].shape[0])


def bolt(day: dt.date):
    def hour(h: int):
        body = get(f"{GOES}?list-type=2&prefix=GLM-L2-LCFA/{day:%Y/%j}/{h:02d}/&max-keys=1000")[0].decode()
        if "<IsTruncated>false" not in body:
            raise RuntimeError(f"{day} hour {h}: the list is cut short")
        return re.findall(r"<Key>([^<]+\.nc)</Key>", body)

    with ThreadPoolExecutor(24) as ex:
        keys = sorted({k for ks in ex.map(hour, range(24)) for k in ks})
        if len(keys) < BOLT_MIN_FILES:
            return None, len(keys)
        return sum(ex.map(flashes, keys)), len(keys)


# ----------------------------------------------------------------------------------------------------------------- hum
SCEDC = "https://scedc-pds.s3.us-west-2.amazonaws.com/continuous_waveforms/"
LA = ZoneInfo("America/Los_Angeles")
#: Counts per metre a second, from the network's own station file, with the day each began.
HUM_SCALE = [("2010-01-01", 627372967.506232), ("2026-12-17", 632944166.081411)]
HUM_MINUTES = 480
HUM_MIN_MINUTES = 432
#: A day with minutes missing waits this many days for the rest, then stands as it is.
HUM_WAIT_DAYS = 3
#: The recorder was changed inside this day's eight hours.
HUM_CHANGED = "2026-12-16"
HUM_STATION = "https://service.scedc.caltech.edu/fdsnws/station/1/query?net=CI&sta=USC&cha=BHZ&level=channel&format=text&starttime=2023-01-01T00:00:00"
HUM_BAND = (4.0, 14.0)


def minute_rms(x: np.ndarray, rate: float) -> float:
    """Root mean square of one minute inside HUM_BAND, in the recorder's own counts."""
    w = np.hanning(len(x))
    power = np.abs(np.fft.rfft((x - x.mean()) * w)) ** 2
    hz = np.fft.rfftfreq(len(x), 1 / rate)
    band = (hz >= HUM_BAND[0]) & (hz < HUM_BAND[1])
    return float(np.sqrt(2 * power[band].sum() / (len(x) * (w**2).sum())))


def hum_scale_holds() -> None:
    """The network's station file must still give the scale used here, with no newer one."""
    newest = get(HUM_STATION)[0].decode().strip().splitlines()[-1].split("|")
    if float(newest[11]) != HUM_SCALE[-1][1] or newest[16] < f"{dt.date.today()}":
        raise RuntimeError(f"the station's recorder changed: {'|'.join(newest[10:])}")


def hum(day: dt.date):
    from obspy import read

    if day.isoformat() == HUM_CHANGED:
        return None, 0

    scale = [s for since, s in HUM_SCALE if since <= day.isoformat()][-1]
    body = get(f"{SCEDC}{day:%Y}/{day:%Y_%j}/CIUSC__BHZ___{day:%Y%j}.ms")[0]
    start = dt.datetime.combine(day, dt.time(8), LA).timestamp()
    seen = {}
    for tr in read(io.BytesIO(body), format="MSEED"):
        rate = tr.stats.sampling_rate
        n = round(rate * 60)
        for i in range(HUM_MINUTES):
            j = int(np.ceil((start + 60 * i - tr.stats.starttime.timestamp) * rate - 1e-6))
            if j >= 0 and j + n <= len(tr.data):
                seen[i] = minute_rms(tr.data[j : j + n].astype(float), rate)
    if len(seen) < HUM_MIN_MINUTES:
        return None, len(seen)
    return round(float(np.median(list(seen.values()))) / scale * 1e9), len(seen)


# -------------------------------------------------------------------------------------------------------------- london
CAMERAS = "https://api.tfl.gov.uk/Place/Type/JamCam"
MODEL = "https://huggingface.co/onnx-community/dfine_s_coco-ONNX/resolve/a3cf03147a9b86c78475139115c8ac142577352d/onnx/model.onnx"
MODEL_SHA = "cd8a49a945feda6d28c6304ae8ae85c2759ba1d78a5a83a22c5ce8db82ef7238"
#: car, motorcycle, bus and truck, as the model numbers them.
VEHICLES = {2, 3, 5, 7}
MIN_SCORE = 0.5
#: A box over this share of the picture is a mistake: no vehicle fills a street camera's view.
MAX_BOX = 0.25
#: A picture older than this is a camera that has stopped.
MAX_AGE_S = 20 * 60
LOOK_HOURS = (11, 12, 13, 14, 15)
#: A look that would start later than this in its hour is skipped: the sun sets just before 16:00 UTC in December.
LOOK_LAST_MINUTE = 40
MIN_LOOKS = 4
MIN_SHARE = 0.75


def vehicles(scores: np.ndarray, boxes: np.ndarray) -> int:
    """Vehicles in one picture, from the model's class scores and its boxes (centre, width, height, as shares)."""
    best = scores.argmax(1)
    sure = scores.max(1) >= MIN_SCORE
    small = boxes[:, 2] * boxes[:, 3] <= MAX_BOX
    return int(sum(1 for b, s, k in zip(best, sure, small) if s and k and int(b) in VEHICLES))


def detector():
    import onnxruntime as ort
    from PIL import Image

    path = os.path.join(os.environ.get("SENSES_CACHE", "/tmp"), MODEL_SHA + ".onnx")
    if not os.path.exists(path):
        with open(path + ".part", "wb") as f:
            f.write(get(MODEL, 300)[0])
        os.replace(path + ".part", path)
    with open(path, "rb") as f:
        if hashlib.sha256(f.read()).hexdigest() != MODEL_SHA:
            raise RuntimeError("the model file is not the one this count was tested with")
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 1
    net = ort.InferenceSession(path, opts, providers=["CPUExecutionProvider"])
    name = net.get_inputs()[0].name

    def count(body: bytes) -> int:
        im = Image.open(io.BytesIO(body)).convert("RGB").resize((640, 640), Image.BILINEAR)
        x = (np.asarray(im, np.float32) / 255).transpose(2, 0, 1)[None]
        logits, boxes = net.run(None, {name: x})[:2]
        return vehicles(1 / (1 + np.exp(-logits[0])), boxes[0])

    return count


def fresh(pictures, now: float):
    """The pictures worth counting: posted in the last 20 minutes, and not the same card on two cameras."""
    seen = {}
    for body, _ in pictures:
        h = hashlib.sha256(body).digest()
        seen[h] = seen.get(h, 0) + 1
    return [b for b, posted in pictures if now - posted <= MAX_AGE_S and seen[hashlib.sha256(b).digest()] == 1]


def look():
    """One look at every camera: how many are listed, how many had a new picture, how many vehicles were in view."""
    import json
    from email.utils import parsedate_to_datetime

    places = json.loads(get(CAMERAS)[0])
    facts = [{a["key"]: a["value"] for a in p["additionalProperties"]} for p in places]
    urls = sorted(a["imageUrl"] for a in facts if a.get("available") == "true" and a.get("imageUrl"))
    if len(urls) < 400:
        raise RuntimeError(f"only {len(urls)} cameras listed")

    def picture(url: str):
        try:
            body, headers = get(url, 20, 2)
            return body, parsedate_to_datetime(headers["last-modified"]).timestamp()
        except Exception as e:  # one camera down is not a failed look; the row says how many were counted
            print(f"{url}: {e}", file=sys.stderr)
            return None

    # Six at a time stays under TfL's 500 calls a minute.
    with ThreadPoolExecutor(6) as ex:
        got = [p for p in ex.map(picture, urls) if p]
    kept = fresh(got, time.time())
    count = detector()
    with ThreadPoolExecutor(os.cpu_count() or 2) as ex:
        return len(urls), len(kept), sum(ex.map(count, kept))


def london_day(day: str, looks):
    """A day's number from its looks, or None: at least 4 of 5 looks, each with most of the listed cameras."""
    whole = [r for r in looks if r["look"][:10] == day and int(r["pictures"]) >= MIN_SHARE * int(r["listed"])]
    if len({r["look"] for r in whole}) < MIN_LOOKS:
        return None
    pictures, seen = sum(int(r["pictures"]) for r in whole), sum(int(r["vehicles"]) for r in whole)
    return [day, f"{100 * seen / pictures:.1f}", len(whole), pictures, seen]


# --------------------------------------------------------------------------------------------------------------- files
def rows(name: str):
    path = os.path.join(HERE, name + ".csv")
    if not os.path.exists(path):
        return []
    with open(path, newline="") as f:
        return list(csv.DictReader(f))


def save(name: str, new) -> None:
    """Adds lines and keeps the file in date order. A key already there is left as it is."""
    head = HEADS[name]
    have = {r[head[0]]: [r[h] for h in head] for r in rows(name)}
    for r in new:
        have.setdefault(str(r[0]), [str(v) for v in r])
    with open(os.path.join(HERE, name + ".csv"), "w", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(head)
        w.writerows(have[k] for k in sorted(have))


#: The first day each count covers, and the hours after a UTC day ends before its source is whole.
SINCE = {"bolt": (dt.date(2026, 6, 1), 2), "hum": (dt.date(2023, 9, 11), 10)}
#: This many days in a row without a line means the source has stopped, and the run fails.
STOPPED_DAYS = 4


def close_london(now: dt.datetime) -> None:
    """Adds each London day whose five looks are over: after the last look, or on a later run if that one never came."""
    looks, done = rows("london-looks"), {r["day"] for r in rows("london")}
    for day in sorted({r["look"][:10] for r in looks} - done):
        if day < f"{now:%Y-%m-%d}" or f"{day}T{LOOK_HOURS[-1]}:00Z" in {r["look"] for r in looks}:
            row = london_day(day, looks)
            print("london", day, row)
            if row:
                save("london", [row])


def london_stopped(now: dt.datetime) -> int:
    """1 when London, first counted on December 25 2026, has gone more than STOPPED_DAYS finished days without a line."""
    newest = max((r["day"] for r in rows("london")), default="2026-12-25")
    if newest < (now.date() - DAY - STOPPED_DAYS * DAY).isoformat():
        print(f"::error::london has no line since {newest}")
        return 1
    return 0


def update(name: str, now: dt.datetime) -> int:
    """Adds the finished days of the last ten that are not on file. Returns how many could not be read."""
    count = {"bolt": bolt, "hum": hum}[name]
    since, wait = SINCE[name]
    have = {r["day"] for r in rows(name)}
    last = (now - dt.timedelta(hours=wait)).date() - DAY
    failed = 0
    if name == "hum":
        hum_scale_holds()
    for i in range(10):
        day = last - i * DAY
        if day < since or day.isoformat() in have:
            continue
        try:
            value, parts = count(day)
        except Exception as e:
            print(f"::warning::{name} {day}: {e}")
            failed += i == 0
            continue
        print(name, day, value, parts)
        waits = name == "hum" and parts < HUM_MINUTES and i < HUM_WAIT_DAYS
        if value is not None and not waits:
            save(name, [[day, value, parts]])
    newest = max((r["day"] for r in rows(name)), default="")
    if newest < (last - STOPPED_DAYS * DAY).isoformat():
        print(f"::error::{name} has no line since {newest}")
        failed += 1
    return failed


def check(name: str, now: dt.datetime) -> int:
    """Counts the day a week before the newest again, from the source. 1 when it no longer matches its line."""
    day = ((now - dt.timedelta(hours=SINCE[name][1])).date() - 8 * DAY).isoformat()
    line = next((r for r in rows(name) if r["day"] == day), None)
    if line is None:
        print(name, day, "has no line")
        return 0
    value, parts = {"bolt": bolt, "hum": hum}[name](dt.date.fromisoformat(day))
    same = [day, str(value), str(parts)] == [line[h] for h in HEADS[name]]
    print(name, day, "counts the same again:" if same else "::error::no longer matches its line:", value, parts)
    return 0 if same else 1


def main(argv) -> int:
    now = dt.datetime.now(dt.timezone.utc)
    if argv[:1] == ["update"]:
        close_london(now)
        return 1 if london_stopped(now) + sum(update(n, now) for n in argv[1:]) else 0
    if argv[:1] == ["check"]:
        return 1 if sum(check(n, now) for n in argv[1:]) else 0
    if argv[:1] == ["look"]:
        at = now.replace(minute=0, second=0, microsecond=0)
        if at.hour not in LOOK_HOURS or now.minute > LOOK_LAST_MINUTE:
            print(f"{now:%H:%M} UTC is not one of the five looks")
            return 0
        key = f"{at:%Y-%m-%dT%H:00Z}"
        if key in {r["look"] for r in rows("london-looks")}:
            return 0
        save("london-looks", [[key, *look()]])
        close_london(now)
        return 0
    if len(argv) == 2 and argv[0] in ("bolt", "hum"):
        print(*{"bolt": bolt, "hum": hum}[argv[0]](dt.date.fromisoformat(argv[1])))
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
