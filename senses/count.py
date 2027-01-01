"""Counts from things that are not numbers: cameras in orbit, on rivers and on the night sky, a seismometer, a microphone and two robots.

  bolt    lightning flashes GOES-19's lightning camera saw in a UTC day (NOAA, public domain)
  hum     how hard the ground under one Los Angeles station shook, 8 am to 4 pm, at the pitch people make (SCEDC)
  london  vehicles in view on London's traffic cameras, five looks a day (Powered by TfL Open Data)
  snow    river cameras looking at snow or ice at noon, out of a fixed list (USGS, public domain)
  whale   how far blue whale song stands above the deep sea around it, off California (MBARI, CC BY 4.0)
  rover   metres NASA's two rovers drove on Mars in a month (NASA/JPL-Caltech)
  meteors shooting stars caught by the Global Meteor Network's cameras in a UTC day (CC BY 4.0)
  hormuz  large ships a radar satellite sees in the Strait of Hormuz (contains modified Copernicus Sentinel data)
  flares  places in southern Iraq where a satellite sees gas burning at oil and gas sites at night (NOAA, public domain)

Each writes one line a day to its CSV here. A line is never changed: a day is read once, after its source is whole.
A picture is held in memory while its vehicles are counted, then dropped. No plate, face or person is read or kept.

  python senses/count.py bolt 2026-12-23      print one day's count, write nothing
  python senses/count.py update bolt hum      add every finished day that is missing
  python senses/count.py check bolt hum       count a day from last week again: it must match its line
  python senses/count.py look                 one look at London's cameras now
  python senses/count.py days snow 2025-10-01 2025-10-31 out.csv    count a stretch of past days into a file
  python senses/count.py passes 2026-02-20 2026-03-07 out.csv       count the ships in every radar pass between two days
"""
import calendar
import csv
import datetime as dt
import functools
import hashlib
import io
import math
import os
import re
import sys
import time
import urllib.error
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
    "snow": ["day", "per_100_cameras", "cameras", "snowy"],
    "whale": ["day", "times_background", "minutes"],
    "whale-months": ["day", "times_background", "days"],
    "rover-months": ["day", "metres", "drives"],
    "rover-holds": ["seen", "missing"],
    "meteors": ["day", "meteors", "cameras", "longest_quiet_minutes"],
    "hormuz": ["pass", "large_ships", "path", "satellite", "widest"],
    "hormuz-months": ["day", "large_ships_in_view", "passes"],
    "flares": ["day", "places", "clear_pct", "fire_pixels", "megawatts"],
    "flares-months": ["day", "places_burning", "nights"],
}


def get(url: str, timeout: int = 60, tries: int = 3, extra=None):
    """The body and the headers. A failure is raised, never read as zero."""
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={**AGENT, **(extra or {})}), timeout=timeout) as r:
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

    path = model_file(MODEL, MODEL_SHA)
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


# ---------------------------------------------------------------------------------------------------------------- snow
RIVERS = "https://usgs-nims-images.s3.amazonaws.com/"
SIGHT = "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523/onnx/vision_model.onnx"
SIGHT_SHA = "fd6e1402a588279d1723c7534d4bcba5bc0b14b47dfab0e46f8c47b8270d7d40"
#: A picture this far along the line from "bare ground" to "snow" (snow-line.json) shows snow or ice.
SNOW_AT = 0.0069
#: The day stands when this share of the fixed list sent a picture in its own noon hour.
SNOW_MIN_SHARE = 0.75
#: More pictures than this that are there and cannot be read, and the day is tried again on a later run.
SNOW_MAX_FAILED = 10
ZONES = {"US/Central": "America/Chicago", "US/Eastern": "America/New_York", "US/Mountain": "America/Denver",
         "US/Alaska": "America/Anchorage", "US/Pacific": "America/Los_Angeles", "US/East-Indiana": "America/Indiana/Indianapolis"}


def river_cameras():
    """The fixed list: every camera USGS had put up by October 2025 that was still sending on December 25 2026."""
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "snow-cameras.csv"), newline="") as f:
        return [(r["camera"], ZoneInfo(ZONES.get(r["zone"], r["zone"]))) for r in csv.DictReader(f)]


def noon_prefix(camera: str, zone, day: dt.date) -> str:
    """The start of the names of a camera's pictures in its own noon hour. The names carry UTC."""
    at = dt.datetime.combine(day, dt.time(12), zone).astimezone(dt.timezone.utc)
    return f"720/{camera}/{camera}___{at:%Y-%m-%dT%H}-"


def snow_line() -> np.ndarray:
    import json

    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "snow-line.json")) as f:
        return np.array(json.load(f)["line"], np.float32)


def model_file(url: str, sha: str) -> str:
    path = os.path.join(os.environ.get("SENSES_CACHE", "/tmp"), sha + ".onnx")
    if not os.path.exists(path):
        with open(path + ".part", "wb") as f:
            f.write(get(url, 300)[0])
        os.replace(path + ".part", path)
    with open(path, "rb") as f:
        if hashlib.sha256(f.read()).hexdigest() != sha:
            raise RuntimeError("the model file is not the one this count was tested with")
    return path


def snow_scorer():
    """How snowy one picture looks: its place on the line, from an open vision model."""
    import onnxruntime as ort
    from PIL import Image

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 1
    net = ort.InferenceSession(model_file(SIGHT, SIGHT_SHA), opts, providers=["CPUExecutionProvider"])
    name, line = net.get_inputs()[0].name, snow_line()
    mean, sd = np.array([0.48145466, 0.4578275, 0.40821073]), np.array([0.26862954, 0.26130258, 0.27577711])

    def score(body: bytes) -> float:
        im = Image.open(io.BytesIO(body)).convert("RGB").resize((224, 224), Image.BICUBIC)
        x = ((np.asarray(im, np.float32) / 255 - mean) / sd).transpose(2, 0, 1)[None].astype(np.float32)
        v = net.run(None, {name: x})[0][0]
        return float(v @ line / np.linalg.norm(v))

    return score


def snow_day(day: dt.date, scores, listed: int):
    """A day's number from its pictures' scores, or None with too few cameras."""
    if len(scores) < SNOW_MIN_SHARE * listed:
        return None, len(scores), 0
    snowy = sum(s >= SNOW_AT for s in scores)
    return f"{100 * snowy / len(scores):.1f}", len(scores), snowy


def snow(day: dt.date):
    cameras, score = river_cameras(), snow_scorer()

    failed = []

    def one(c):
        try:
            keys = re.findall(r"<Key>([^<]+\.jpg)</Key>", get(f"{RIVERS}?list-type=2&prefix={noon_prefix(*c, day)}&max-keys=1", 30)[0].decode())
            return score(get(RIVERS + keys[0], 30)[0]) if keys else None
        except Exception as e:
            print(f"{c[0]}: {e}", file=sys.stderr)
            failed.append(c[0])
            return None

    with ThreadPoolExecutor(12) as ex:
        scores = [s for s in ex.map(one, cameras) if s is not None]
    # A camera that sent nothing is the day. Many that could not be read are a bad connection, and the line would be thin for good.
    if len(failed) > SNOW_MAX_FAILED:
        raise RuntimeError(f"{len(failed)} cameras could not be read")
    return snow_day(day, scores, len(cameras))


# --------------------------------------------------------------------------------------------------------------- whale
SEA = "https://pacific-sound-2khz.s3.amazonaws.com/"
#: The day is its median minute: one minute every quarter hour, so a passing ship cannot make or drown a day.
WHALE_EVERY = 15
WHALE_MIN_MINUTES = 48
WHALE_SINCE = dt.date(2015, 7, 28)
#: MBARI lists no microphone recording between these days (its second stopped, its third began). Files are there for some
#: of them: a frozen signal, or sound from nothing it names. They have a line and no number.
WHALE_OFF = (dt.date(2024, 8, 8), dt.date(2025, 4, 9))
#: A file that is posted and is not a sound file this count knows gets a line with no number after this many days.
WHALE_GIVE_UP_DAYS = 30
#: A month stands when this many of its days do. It closes when MBARI has posted a file for each of its days, or this
#: long after it ends: most files come in three days, some batches in three months.
WHALE_LAST_WAIT_DAYS = 120
WHALE_MIN_DAYS = 20


def whale_pitch(day: dt.date) -> float:
    """The pitch of the call's strongest part, in hertz. It falls every year: MBARI's line for this microphone, 2015 to 2026."""
    a, b = dt.date(day.year, 1, 1), dt.date(day.year + 1, 1, 1)
    return 43.72 - 0.222 * (day.year + (day - a) / (b - a) - 2016)


def loudness(raw: bytes) -> np.ndarray:
    """One minute of 24 bit sound at 2,000 samples a second as decibels every 0.1 hertz up to 70, in one second windows."""
    a = np.frombuffer(raw, np.uint8).reshape(-1, 3).astype(np.int32)
    x = ((a[:, 0] | a[:, 1] << 8 | a[:, 2] << 16) ^ 0x800000) - 0x800000
    x = x.reshape(-1, 2000) / 2**23
    x = (x - x.mean(1, keepdims=True)) * np.hanning(2000)
    return 10 * np.log10((np.abs(np.fft.rfft(x, n=20000, axis=1)) ** 2)[:, :701].mean(0) + 1e-20)


def song(db: np.ndarray, pitch: float) -> float:
    """Decibels by which the call's pitch stands above the sea 6.5 hertz either side of it (MBARI's call index)."""
    at = lambda hz: db[int(round(hz * 10))]
    return float(at(pitch - 0.5) + at(pitch + 0.5) - at(pitch - 6.5) - at(pitch + 6.5)) / 2


def dead(raw: bytes) -> bool:
    """A minute the microphone did not hear: mostly zeros, or one value over and over. Neither is a quiet sea."""
    return raw.count(0) > len(raw) / 2 or raw == raw[:3] * (len(raw) // 3)


def sound_shape(head: bytes):
    """Channels, samples a second, bits and the byte the sound starts at. The chunks are walked one by one: the file's own
    title holds the word "data", so looking for that word finds the title and not the sound."""
    import struct

    if head[:4] != b"RIFF" or head[8:12] != b"WAVE":
        raise RuntimeError("not a sound file")
    at, shape = 12, None
    while at + 8 <= len(head):
        kind, size = head[at : at + 4], struct.unpack("<I", head[at + 4 : at + 8])[0]
        if kind == b"fmt ":
            _, channels, rate, _, _, bits = struct.unpack("<HHIIHH", head[at + 8 : at + 24])
            shape = (channels, rate, bits)
        if kind == b"data":
            return shape, at + 8
        at += 8 + size + size % 2
    raise RuntimeError("the sound does not start in the first bytes")


def whale(day: dt.date):

    if WHALE_OFF[0] <= day <= WHALE_OFF[1]:
        return "", 0
    url = f"{SEA}{day:%Y/%m}/MARS-{day:%Y%m%d}T000000Z-2kHz.wav"
    head, headers = get(url, 60, 3, {"Range": "bytes=0-8191"})
    size = int(headers["content-range"].split("/")[1])
    shape, start = sound_shape(head)
    if shape != (1, 2000, 24):
        raise RuntimeError(f"{day}: the sound file changed shape")
    minute, pitch = 360000, whale_pitch(day)

    def one(i: int):
        a = start + i * minute
        if a + minute > size:
            return None
        raw = get(url, 60, 4, {"Range": f"bytes={a}-{a + minute - 1}"})[0]
        return None if dead(raw) else song(loudness(raw), pitch)

    with ThreadPoolExecutor(12) as ex:
        got = [s for s in ex.map(one, range(0, 1440, WHALE_EVERY)) if s is not None]
    if len(got) < WHALE_MIN_MINUTES:
        # The file is there and the microphone was off for most of it: a line with no number, so it is not read again.
        return "", len(got)
    return f"{10 ** (float(np.median(got)) / 10):.2f}", len(got)


def sound_files() -> dict:
    """Every day MBARI has posted a sound file for, and the day it was posted."""
    days, after = {}, ""
    while True:
        body = get(f"{SEA}?list-type=2&start-after={after}")[0].decode()
        keys = re.findall(r"<Key>([^<]+)</Key><LastModified>(\d{4}-\d\d-\d\d)", body)
        for k, posted in keys:
            m = re.search(r"MARS-(\d{4})(\d\d)(\d\d)T000000Z-2kHz\.wav$", k)
            if m:
                days["-".join(m.groups())] = posted
        if "<IsTruncated>true" not in body:
            return days
        after = keys[-1][0]


def whale_months(days, posted: set, today: dt.date):
    """Every finished month with enough days, as its median day."""
    by = {}
    for r in days:
        if r["times_background"]:
            by.setdefault(r["day"][:7], []).append(float(r["times_background"]))
    counted, out = {r["day"] for r in days}, []
    for m, v in sorted(by.items()):
        first = dt.date.fromisoformat(f"{m}-01")
        every = {f"{first + i * DAY}" for i in range(31) if f"{first + i * DAY}"[:7] == m}
        # Every file in, and every file counted. Without them all, only once the wait is over.
        ready = every <= posted and every <= counted if not closed(m, today, WHALE_LAST_WAIT_DAYS) else (every & posted) <= counted
        if len(v) >= WHALE_MIN_DAYS and closed(m, today, 0) and ready:
            out.append([f"{m}-01", f"{np.median(v):.1f}", len(v)])
    return out


def closed(month: str, today: dt.date, wait: int) -> bool:
    y, m = int(month[:4]), int(month[5:7])
    return today >= dt.date(y + m // 12, m % 12 + 1, 1) + wait * DAY


# --------------------------------------------------------------------------------------------------------------- rover
MARS = "https://mars.nasa.gov/mmgis-maps/{0}/Layers/json/{0}_waypoints.json"
#: Landing, UTC. A Mars day is 88,775.244 seconds, and NASA numbers them from the landing.
ROVERS = {"MSL": dt.datetime(2012, 8, 6, 5, 17), "M20": dt.datetime(2021, 2, 18, 20, 55)}
SOL_S = 88775.244
#: NASA posts a drive days after it happens, and some later. A month closes this long after it ends.
ROVER_WAIT_DAYS = 14
#: Drives gone from NASA's files hold every new month this long. The same ones still gone after it were taken out by NASA.
ROVER_HOLD_DAYS = 14
#: More drives gone than this is a broken file, however long it lasts. The busiest month on file holds 31.
ROVER_TAKEN_MAX = 20


def month_of(rover: str, sol: float) -> str:
    return f"{ROVERS[rover] + dt.timedelta(seconds=SOL_S * sol):%Y-%m}"


def next_month(m: str) -> str:
    return f"{dt.date(int(m[:4]) + int(m[5:]) // 12, int(m[5:]) % 12 + 1, 1):%Y-%m}"


def rover_months(files, today: dt.date):
    """Metres driven by both rovers in each finished month, by the UTC date of the Mars day, and how many drives.

    `files` holds each rover's drives and the day NASA last changed its file. A month needs each file to
    hold a drive from a later month, or to have changed two weeks after the month ended. Until then it waits: a stale file
    never prints a short month or a 0.
    """
    metres, drives, good = {}, {}, []
    for rover, (body, changed) in files.items():
        points = [f["properties"] for f in body["features"]]
        if not points:
            raise RuntimeError(f"{rover}: NASA's file holds no drives")
        for p in points:
            m, d = month_of(rover, p["sol"]), float(p["dist_m"])
            if d < 0:
                raise RuntimeError(f"{rover} sol {p['sol']}: a drive of {d} metres")
            metres[m] = metres.get(m, 0) + d
            drives[m] = drives.get(m, 0) + (d > 0)
        good.append((max(month_of(rover, p["sol"]) for p in points), changed))
    out, m = [], min(metres)
    while closed(m, today, ROVER_WAIT_DAYS) and all(last > m or closed(m, changed, ROVER_WAIT_DAYS) for last, changed in good):
        out.append([f"{m}-01", round(metres.get(m, 0)), drives.get(m, 0)])
        m = next_month(m)
    return out


# ------------------------------------------------------------------------------------------------------------- meteors
#: The first, third and last column of the two header lines.
METEOR_HEADS = [("Unique trajectory", "Beginning", "Participating"), ("identifier", "UTC Time", "stations")]
SKY = "https://globalmeteornetwork.org/data/traj_summary_data/daily/"
#: The network works out each night again for 14 days, as late cameras send theirs. After that a file changes only when
#: the network works its whole archive out again, as it did in October 2026.
METEOR_SETTLES_DAYS = 14
#: It is always night over some of the cameras. From 2024 to 2026 the longest wait on any day kept was 125 minutes;
#: on August 31 2024 the network was silent for 22 hours. Longer than this is the network, not the sky.
METEOR_MAX_QUIET_MINUTES = 240


@functools.lru_cache(maxsize=4)
def sky(name: str) -> str:
    """A file from the network, or its list for an empty name. A day shares a file with the next: volunteers pay for the
    server, so a stretch of days asks for each file once."""
    return get(SKY + name, timeout=60)[0].decode()


def sky_files(page: str, day: dt.date):
    """The files that hold a UTC day. A file is one degree of the Earth's way round the Sun, about 24 hours and 20
    minutes, named for the date it starts on, so some dates have two files and some have none. None when the files
    around the day do not follow on from one another."""
    names = {}
    for name, d, a, b in re.findall(r'href="(traj_summary_(\d{8})_solrange_(\d+)\.0-(\d+)\.0\.txt)"', page):
        names[name] = (dt.datetime.strptime(d, "%Y%m%d").date(), int(a) % 360, int(b) % 360)
    # Two on one date go in the order of the year. In March 359 comes before 0.
    order = lambda f: (f[0], (f[1] + 180) % 360 if f[0].month == 3 else f[1])
    near = sorted(((d, a, b, n) for n, (d, a, b) in names.items() if day - 3 * DAY <= d <= day + 2 * DAY), key=order)
    before = [f for f in near if f[0] < day][-1:]
    after = [f for f in near if f[0] > day][:1]
    chain = before + [f for f in near if f[0] == day] + after
    if not before or not after or any(x[2] != y[1] for x, y in zip(chain, chain[1:])):
        return None
    return [f[3] for f in chain[:-1]]


def meteor_lines(name: str, text: str, day: dt.date):
    """Each meteor's id, the minute of the UTC day it began and its cameras, for those that began on the day."""
    made = re.search(r"Summary generated on (\d{4}-\d{2}-\d{2})", text)
    starts = dt.datetime.strptime(name[13:21], "%Y%m%d").date()
    if not made or dt.date.fromisoformat(made[1]) < starts + METEOR_SETTLES_DAYS * DAY:
        raise RuntimeError("a meteor file is not settled yet")
    heads = [[c.strip(" #") for c in line.split(";")] for line in text.splitlines()[:8] if line.startswith("#") and ";" in line]
    if [(h[0], h[2], h[-1]) for h in heads[:2]] != METEOR_HEADS or {len(h) for h in heads[:2]} != {86}:
        raise RuntimeError("the meteor file's columns have moved")
    out = {}
    for line in text.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        c = [x.strip() for x in line.split(";")]
        if len(c) != 86 or not re.fullmatch(r"\d{4}-\d{2}-\d{2} [\d:.]+", c[2]):
            raise RuntimeError(f"a meteor line reads another way: {line[:60]}")
        if c[2][:10] == day.isoformat():
            hour, minute, second = c[2][11:].split(":")
            out[c[0]] = (int(hour) * 60 + int(minute) + float(second) / 60, c[85].split(","))
    return out


def meteors(day: dt.date):
    """Meteors two or more of the network's cameras caught on a UTC day, and the cameras that caught one."""
    files = sky_files(sky(""), day)
    if not files:
        return None, 0, 0
    seen = {}
    for f in files:
        seen.update(meteor_lines(f, sky(f), day))
    at = [0.0, *sorted(minute for minute, _ in seen.values()), 1440.0]
    quiet = math.ceil(max(b - a for a, b in zip(at, at[1:])))
    cameras = len({c for _, cs in seen.values() for c in cs})
    return (None if quiet > METEOR_MAX_QUIET_MINUTES else len(seen)), cameras, quiet


# --------------------------------------------------------------------------------------------------------------- ships
#: The Sentinel-1 radar satellites pass over the Strait of Hormuz every few days. Three of their paths see all of the
#: water counted here; a fourth, 130, sees only the west and is left out. Radar sees a steel ship
#: at night, through cloud, and whether or not the ship says where it is. Microsoft keeps a public copy of the pictures.
PASSES = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
PASS_KEY = "https://planetarycomputer.microsoft.com/api/sas/v1/token/sentinel-1-grd"
PATHS = {57, 93, 166}
#: West, south, east and north of hormuz-water.png, and one of its pixels in degrees: about 20 metres. White is water
#: that all three paths see, at least 500 metres from land. Land is from ESA WorldCover 2021.
STRAIT = (56.05, 26.05, 56.95, 26.85)
STEP = (0.0002, 0.00018)
#: How far a ship must stand above the sea around it, in each of the radar's two channels.
SHIP_OVER_SEA = (3.0, 2.0)
#: Pixels of 20 metres that shine. 25 is a large ship. Over 400 is no ship: the widest on file
#: is 280, glare included. A pass with one that wide is a storm on the water, and is left out.
LARGE_SHIP = 25
NO_SHIP = 400
#: The share of that water a pass must have seen.
STRAIT_MIN_SEEN = 0.97
#: The parts of a pass are posted hours to a day after it.
PASS_WAIT_DAYS = 3
MONTH_WAIT_DAYS = 5
MONTH_MIN_PASSES = 8
HORMUZ_SINCE = dt.date(2025, 10, 1)


def cubic(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    return np.stack([x**i * y**j for i in range(4) for j in range(4 - i)], -1)


def places(points):
    """From the picture's own tie points: column and row to longitude and latitude, and back."""
    col, row, lon, lat = (np.array([getattr(p, k) for p in points], float) for k in ("col", "row", "x", "y"))
    col, row, lon, lat = col / 2e4, row / 2e4, lon - 56.5, lat - 26.5
    there = np.linalg.lstsq(cubic(col, row), np.stack([lon, lat], 1), rcond=None)[0]
    back = np.linalg.lstsq(cubic(lon, lat), np.stack([col, row], 1), rcond=None)[0]
    return (lambda c, r: cubic(c / 2e4, r / 2e4) @ there + [56.5, 26.5]), (lambda x, y: cubic(x - 56.5, y - 26.5) @ back * 2e4)


def radar(href: str, key: str):
    """The part of one radar picture over the strait, at 20 metres, with where it begins. None when it is not there."""
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.windows import Window

    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MAX_RETRY="4", GDAL_HTTP_RETRY_DELAY="2",
                      GDAL_HTTP_TIMEOUT="60", GDAL_HTTP_USERAGENT=AGENT["User-Agent"]), rasterio.open(f"{href}?{key}") as pic:
        there, back = places(pic.gcps[0])
        west, south, east, north = STRAIT
        corners = back(np.array([west, west, east, east]), np.array([south, north, south, north]))
        c0, r0 = (int(max(0, v)) // 2 * 2 for v in corners.min(0))
        width, height = (int(min(full, v)) - at for full, v, at in zip((pic.width, pic.height), corners.max(0), (c0, r0)))
        if width < 400 or height < 400:
            return None
        shape = (height // 2, width // 2)
        a = pic.read(1, window=Window(c0, r0, shape[1] * 2, shape[0] * 2), out_shape=shape, resampling=Resampling.average)
        return a.astype("f4"), there, c0, r0


def over_sea(a: np.ndarray, sea: np.ndarray) -> np.ndarray:
    """Each pixel as a multiple of the sea around it: the middle of its 500 metre square and the 24 squares near it."""
    from scipy import ndimage

    k = 25
    high, wide = a.shape[0] // k, a.shape[1] // k
    squares = np.where(sea, a, np.nan)[: high * k, : wide * k].reshape(high, k, wide, k).transpose(0, 2, 1, 3).reshape(high, wide, -1)
    known = (~np.isnan(squares)).sum(2) >= 60
    if not known.any():
        return np.zeros_like(a)
    level = np.full((high, wide), np.nan)
    level[known] = np.nanmedian(squares[known], 1)
    near = ndimage.distance_transform_edt(~known, return_distances=False, return_indices=True)
    level = ndimage.median_filter(level[tuple(near)], 5)
    full = np.pad(np.kron(level, np.ones((k, k))), ((0, a.shape[0] - high * k), (0, a.shape[1] - wide * k)), mode="edge")
    return a / full


def bright(cross: np.ndarray, same: np.ndarray, sea: np.ndarray):
    """The things that stand out of the sea in both channels: the row, the column and the pixels of each."""
    from scipy import ndimage

    hot = sea & (over_sea(cross, sea) > SHIP_OVER_SEA[0]) & (over_sea(same, sea) > SHIP_OVER_SEA[1])
    lab, n = ndimage.label(ndimage.binary_dilation(hot, iterations=2))
    ids = range(1, n + 1)
    return [(int(p[0]), int(p[1]), int(a)) for p, a in zip(ndimage.center_of_mass(hot, lab, ids), ndimage.sum(hot, lab, ids))] if n else []


def strait_water() -> np.ndarray:
    from PIL import Image

    return np.array(Image.open(os.path.join(HERE, "hormuz-water.png")).convert("L")) > 0


def add_part(found, part):
    """The ships of one more part of a pass. A ship in the overlap of two parts can be cut by the edge of one, so the
    larger sighting is kept. Two ships side by side in the same part are two."""
    left, out = list(found), []
    for ship in part:
        same = [o for o in left if abs(ship[0] - o[0]) < 0.002 and abs(ship[1] - o[1]) < 0.002]
        if same:
            twin = min(same, key=lambda o: abs(ship[0] - o[0]) + abs(ship[1] - o[1]))
            left.remove(twin)
            ship = max(twin, ship, key=lambda o: o[2])
        out.append(ship)
    return left + out


def ships_in(parts, key: str, water: np.ndarray, seen_only: bool = False):
    """Every bright thing on the strait's water in one pass, and the share of the water the pass saw. seen_only: the water
    it saw, for hormuz_water.py."""
    from scipy import ndimage

    west, _, _, north = STRAIT
    seen, found = np.zeros_like(water), []
    for cross_href, same_href in parts:
        got, other = radar(cross_href, key), radar(same_href, key)
        if got is None or other is None:
            continue
        cross, there, c0, r0 = got
        same = other[0]
        # Where each pixel is, worked out every 20 pixels and filled in between.
        rows_, cols = np.mgrid[0 : cross.shape[0] + 20 : 20, 0 : cross.shape[1] + 20 : 20]
        grid = there(cols.ravel() * 2.0 + c0, rows_.ravel() * 2.0 + r0).reshape(*rows_.shape, 2)
        at = np.mgrid[0 : cross.shape[0], 0 : cross.shape[1]] / 20.0
        lon, lat = (ndimage.map_coordinates(grid[..., i], at, order=1) for i in (0, 1))
        x, y = np.floor((lon - west) / STEP[0]).astype(int), np.floor((north - lat) / STEP[1]).astype(int)
        inside = (x >= 0) & (x < water.shape[1]) & (y >= 0) & (y < water.shape[0])
        sea = np.zeros(cross.shape, bool)
        sea[inside] = water[y[inside], x[inside]]
        sea &= (cross > 0) & (same > 0)
        seen[y[sea], x[sea]] = True
        if not seen_only:
            found = add_part(found, [(lat[r, c], lon[r, c], area) for r, c, area in bright(cross, same, sea)])
    whole = ndimage.binary_closing(seen, iterations=2)
    if seen_only:
        return whole & water
    return found, float((whole & water).sum() / water.sum())


def passes(first: dt.date, last: dt.date):
    """Each pass between two days: when it began, its path, its satellite and its pictures."""
    import json

    ask = {"collections": ["sentinel-1-grd"], "bbox": list(STRAIT), "datetime": f"{first}T00:00:00Z/{last}T23:59:59Z", "limit": 250}
    body = urllib.request.Request(PASSES, json.dumps(ask).encode(), {**AGENT, "Content-Type": "application/json"})
    with urllib.request.urlopen(body, timeout=60) as r:
        answer = json.loads(r.read())
    if any(link.get("rel") == "next" for link in answer.get("links", [])) and len(answer["features"]) >= 250:
        raise RuntimeError("more radar pictures than one answer holds: ask for fewer days")
    out = {}
    for item in sorted(answer["features"], key=lambda f: f["properties"]["datetime"]):
        p = item["properties"]
        if p["sat:relative_orbit"] not in PATHS or not {"vv", "vh"} <= set(item["assets"]):
            continue
        name = (p["datetime"][:10], p["sat:relative_orbit"], p["platform"][-2:])
        one = out.setdefault(name, {"at": p["datetime"][:16] + "Z", "parts": []})
        one["parts"].append((item["assets"]["vh"]["href"], item["assets"]["vv"]["href"]))
    return [(v["at"], name[1], name[2], v["parts"]) for name, v in sorted(out.items(), key=lambda kv: kv[1]["at"])]


def pass_line(at: str, path: int, satellite: str, found, seen: float):
    """A pass's line. No number when a storm lit up the water. None when the pass did not see all of it."""
    if seen < STRAIT_MIN_SEEN:
        return None
    widest = max((area for *_, area in found), default=0)
    large = sum(area >= LARGE_SHIP for *_, area in found)
    return [at, "" if widest > NO_SHIP else large, path, satellite, widest]


def hormuz(first: dt.date, last: dt.date, have=frozenset()):
    """Each line of the passes between two days that are not on file, or the error that kept one from being counted."""
    import json

    water = strait_water()
    for at, path, satellite, parts in passes(first, last):
        if at in have:
            continue
        try:
            found, seen = ships_in(parts, json.loads(get(PASS_KEY)[0])["token"], water)
        except Exception as e:
            yield RuntimeError(f"pass {at} could not be read: {e}")
            continue
        line = pass_line(at, path, satellite, found, seen)
        print("hormuz", at, path, satellite, "large", line and line[1], "of", len(found), "seen", round(seen, 3), file=sys.stderr)
        if line:
            yield line


def hormuz_months(lines, today: dt.date):
    """Large ships in view in a pass, on average over a month's passes, for each month that is over."""
    months = {}
    for r in lines:
        if r["large_ships"] != "":
            months.setdefault(r["pass"][:7], []).append(int(r["large_ships"]))
    return [[f"{m}-01", f"{sum(v) / len(v):.1f}", len(v)] for m, v in sorted(months.items())
            if len(v) >= MONTH_MIN_PASSES and closed(m, today, MONTH_WAIT_DAYS)]


# -------------------------------------------------------------------------------------------------------------- flares
#: NOAA-20 crosses Iraq at about 1:30 in the morning there. NOAA finds every hot spot in its pictures and marks the ones
#: at known oil and gas flares. Counted here: the squares of 0.05 degrees, about 5 kilometres, with one or more of them.
#: The flames can be hotter or cooler from night to night and look larger from the side. Whether a place burns does not.
NOAA20 = "https://noaa-nesdis-n20-pds.s3.amazonaws.com/"
#: West and north of iraq-south.png and one of its squares, in degrees. White is Iraq, south of 33 and east of 46.
IRAQ, SQUARE = (46.0, 33.0), 0.05
#: Pictures begun between these times, UTC, hold at least one whole pass a night. A whole night has about 92.
FLARE_TIMES, FLARE_MIN_FILES = ("2120", "2330"), 88
#: A night counts when its clearest pass saw at least this share of the land without cloud.
FLARE_MIN_CLEAR = 95
#: A whole pass has 75 to 109 sampled points on the land. With fewer than this it saw only part of it.
FLARE_MIN_POINTS = 65
OIL_OR_GAS = 1
#: NOAA's marks for a point whose ground was not seen: not processed, a repeated line, glint, cloud, unclassified.
HIDDEN = (0, 1, 2, 4, 6)
FLARE_MONTH_MIN_NIGHTS = 5
#: The job looks for a missing night for ten days, then the month closes without it.
FLARE_MONTH_WAIT_DAYS = 12


def iraq_south() -> np.ndarray:
    from PIL import Image

    return np.array(Image.open(os.path.join(HERE, "iraq-south.png")).convert("L")) > 0


def squares(lat: np.ndarray, lon: np.ndarray, land: np.ndarray):
    """Whether each point is on the land counted, and the number of its square."""
    x = np.floor((lon - IRAQ[0]) / SQUARE + 1e-9).astype(int)
    y = np.floor((IRAQ[1] - lat) / SQUARE + 1e-9).astype(int)
    inside = (x >= 0) & (x < land.shape[1]) & (y >= 0) & (y < land.shape[0])
    inside[inside] = land[y[inside], x[inside]]
    return inside, y * land.shape[1] + x


def flare_picture(key: str, land: np.ndarray):
    """One picture: the sampled points on the land, those not seen for cloud, and the square and heat of each flare pixel."""
    import h5py

    with h5py.File(io.BytesIO(get(NOAA20 + key)[0]), "r") as f:
        lat, lon, mask, sun = (f["Sampled_" + x][:].ravel() for x in ("Latitude", "Longitude", "FireMask", "SolarZenith"))
        on, _ = squares(lat, lon, land)
        on &= sun > 90
        if not on.any():
            return None
        fires = []
        if f["FP_Latitude"].shape[0]:
            here, at = squares(f["FP_Latitude"][:], f["FP_Longitude"][:], land)
            here &= f["FP_PersistentAnomalyCategory"][:] == OIL_OR_GAS
            fires = list(zip(at[here].tolist(), f["FP_FireRadiativePower"][:][here].tolist()))
        return int(on.sum()), int(np.isin(mask[on], HIDDEN).sum()), fires


def clearest(pictures):
    """The pass of a night that counts, from its pictures in time order: [seconds, points, hidden points, fires]. It is the
    one that saw the most of the land, out of those clear enough. When none is, the clearest."""
    passes = []
    for at, points, cloudy, fires in pictures:
        if passes and at - passes[-1][0] < 400:
            last = passes[-1]
            passes[-1] = [at, last[1] + points, last[2] + cloudy, last[3] + fires]
        else:
            passes.append([at, points, cloudy, list(fires)])
    whole = [p for p in passes if p[1] >= FLARE_MIN_POINTS]
    clear = [p for p in whole if clear_pct(p) >= FLARE_MIN_CLEAR]
    return max(clear, key=lambda p: p[1], default=None) or max(whole, key=lambda p: 1 - p[2] / p[1], default=None)


def clear_pct(one) -> int:
    return 100 * (one[1] - one[2]) // one[1]


def flares(day: dt.date):
    """Places burning on the night that begins on a UTC day. No number when cloud hid some of the land."""
    keys = []
    for hour in ("21", "22", "23"):
        body = get(f"{NOAA20}?list-type=2&max-keys=1000&prefix=VIIRS_EFIRE_VIIRSI_EDR/{day:%Y/%m/%d}/EFIRE-VIIRSI_v1r3_n20_s{day:%Y%m%d}{hour}")[0].decode()
        if "<IsTruncated>false" not in body:
            raise RuntimeError(f"{day} hour {hour}: the list is cut short")
        keys += re.findall(r"<Key>([^<]+\.nc)</Key>", body)
    timed = sorted((m[1], k) for k in keys if (m := re.search(r"_s\d{8}(\d{6})", k)) and FLARE_TIMES[0] <= m[1][:4] <= FLARE_TIMES[1])
    if not keys and dt.datetime.now(dt.timezone.utc).date() - day > 3 * DAY:
        raise RuntimeError(f"{day}: NOAA has no v1r3 file of that night")
    if len(timed) < FLARE_MIN_FILES:
        return None, len(timed), 0, 0
    land = iraq_south()
    with ThreadPoolExecutor(12) as ex:
        seen = list(ex.map(lambda t: flare_picture(t[1], land), timed))
    best = clearest([(int(t[:2]) * 3600 + int(t[2:4]) * 60 + int(t[4:]), *p) for (t, _), p in zip(timed, seen) if p])
    if best is None:
        return "", 0, 0, 0
    clear = clear_pct(best)
    burning = {square for square, _ in best[3]}
    return ("" if clear < FLARE_MIN_CLEAR else len(burning)), clear, len(best[3]), round(sum(mw for _, mw in best[3]))


def flare_months(lines, today: dt.date):
    """Places burning on a month's middle clear night, for each month that is over. The middle and not the average, so a
    few nights of fog that NOAA took for clear cannot pull it down. Of two middle nights it is the lower.

    A month waits for every night to have a line, for as long as a late one can still come."""
    from statistics import median_low

    months, on_file = {}, {}
    for r in lines:
        m = r["day"][:7]
        on_file[m] = on_file.get(m, 0) + 1
        if r["places"] != "":
            months.setdefault(m, []).append(int(r["places"]))
    whole = {m for m in months if on_file[m] == calendar.monthrange(int(m[:4]), int(m[5:]))[1]}
    return [[f"{m}-01", median_low(v), len(v)] for m, v in sorted(months.items())
            if len(v) >= FLARE_MONTH_MIN_NIGHTS and closed(m, today, 2 if m in whole else FLARE_MONTH_WAIT_DAYS)]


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
    path = os.path.join(HERE, name + ".csv")
    # Written beside and moved into place, so a run that is cut off never leaves half a file.
    with open(path + ".part", "w", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(head)
        w.writerows(have[k] for k in sorted(have))
    os.replace(path + ".part", path)


#: The first day each count covers, and the hours after a UTC day ends before its source is whole.
SINCE = {
    "bolt": (dt.date(2026, 6, 1), 2),
    "hum": (dt.date(2023, 9, 11), 10),
    # Noon in Alaska is 21:00 UTC and a picture can be an hour late, so the day after is soon enough.
    "snow": (dt.date(2025, 10, 1), 1),
    "whale": (WHALE_SINCE, 48),
    # The second of a day's files starts on the day itself and settles two weeks later.
    "meteors": (dt.date(2024, 1, 1), 24 * (METEOR_SETTLES_DAYS + 2)),
    # NOAA posts a picture within hours of taking it.
    "flares": (dt.date(2024, 7, 1), 9),
}
#: How each day is counted, and how far a second count may sit from its line before the check fails. The vision model
#: can land a hair either side of its cutoff on another machine, so two cameras of about 690 may differ.
COUNTS = {"bolt": lambda d: bolt(d), "hum": lambda d: hum(d), "snow": lambda d: snow(d), "whale": lambda d: whale(d), "meteors": lambda d: meteors(d),
          "flares": lambda d: flares(d)}
SNOW_SLACK = 2
#: The microphone has stopped for months before. MBARI's files stopping is their news, not a broken count.
MAY_STOP = {"whale"}
#: Whale days one run counts, oldest first. MBARI sometimes posts a month at once, and a run has 35 minutes.
WHALE_DAYS_PER_RUN = 60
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
    count = COUNTS[name]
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
            value, *parts = count(day)
        except Exception as e:
            print(f"::warning::{name} {day}: {e}")
            # One station's file that is not posted is that station being out. STOPPED_DAYS below still fails the run.
            not_posted = name == "hum" and getattr(e, "code", None) == 404
            failed += i == 0 and not not_posted
            continue
        print(name, day, value, *parts)
        waits = name == "hum" and parts[0] < HUM_MINUTES and i < HUM_WAIT_DAYS
        if value is not None and not waits:
            save(name, [[day, value, *parts]])
    newest = max((r["day"] for r in rows(name)), default="")
    if newest < (last - STOPPED_DAYS * DAY).isoformat():
        print(f"::error::{name} has no line since {newest}")
        failed += 1
    return failed


def update_whale(now: dt.datetime) -> int:
    """Counts every day MBARI has posted that has no line, however late it came. Returns how many could not be read."""
    files, have = sound_files(), {r["day"] for r in rows("whale")}
    posted = set(files)
    new = sorted(d for d in posted - have if d >= WHALE_SINCE.isoformat())
    failed = 0
    for d in new[:WHALE_DAYS_PER_RUN]:
        try:
            value, minutes = whale(dt.date.fromisoformat(d))
        except RuntimeError as e:
            # The file came and is not one this count can read. MBARI has a month to post it again.
            print(f"::warning::whale {d}: {e}")
            if files[d] > (now.date() - WHALE_GIVE_UP_DAYS * DAY).isoformat():
                failed += 1
                continue
            value, minutes = "", 0
        except Exception as e:
            print(f"::warning::whale {d}: {e}")
            failed += 1
            continue
        print("whale", d, value or "too little sound", minutes)
        save("whale", [[d, value, minutes]])
    if len(new) > WHALE_DAYS_PER_RUN:
        print(f"whale: {len(new) - WHALE_DAYS_PER_RUN} more days wait for the next run")
    if posted and max(posted) < (now.date() - 14 * DAY).isoformat():
        print(f"::warning::MBARI has posted no sound since {max(posted)}")
    return failed + close_months("whale-months", whale_months(rows("whale"), posted, now.date()), now)


def rover_holds(new, reach: str, now: dt.datetime) -> bool:
    """True while drives that were counted are gone from NASA's files: nothing is added, and each month short is named.

    A file cut short comes back whole, and the count goes on. When the very same drives are still gone after
    ROVER_HOLD_DAYS, NASA took them out: close_months then writes the new count beside the month, whose line stays as it
    was first counted. rover-holds.csv keeps what was missing and since when: the month, how many drives, and the metres
    left, so another drive gone in place of the first starts the wait again. An empty line ends the hold. `reach` is the
    month both files' drives reach. Until it is past every short month, a file may have lost its end, so the hold stays.
    A rover that has stopped for good keeps it there, and then a person decides.
    """
    now_has = {r[0]: r[2] for r in new}
    metres = {r[0]: r[1] for r in new}
    settled = {r["day"]: int(r["now"].split("/")[1]) for r in rows("month-revisions") if r["file"] == "rover-months"}
    short = []
    for r in rows("rover-months"):
        want = settled.get(r["day"], int(r["drives"]))
        if now_has.get(r["day"], 0) < want:
            short.append(f"{r['day'][:7]}:{want - now_has.get(r['day'], 0)}:{metres.get(r['day'], '')}")
    missing = " ".join(short)
    last = (rows("rover-holds") or [{"seen": "", "missing": ""}])[-1]
    if missing != last["missing"]:
        with open(os.path.join(HERE, "rover-holds.csv"), "a", newline="") as f:
            w = csv.writer(f, lineterminator="\n")
            if f.tell() == 0:
                w.writerow(HEADS["rover-holds"])
            w.writerow([f"{now:%Y-%m-%d}", missing])
        last = {"seen": f"{now:%Y-%m-%d}", "missing": missing}
    if not missing:
        return False
    since = dt.date.fromisoformat(last["seen"])
    few = sum(int(s.split(":")[1]) for s in short) <= ROVER_TAKEN_MAX
    cut = reach <= short[-1][:7]
    if few and not cut and now.date() >= since + ROVER_HOLD_DAYS * DAY:
        print(f"::warning::the same drives have been gone from NASA's files since {since}, so NASA took them out: {missing}")
        return False
    print(f"::error::NASA's files have lacked drives already counted since {since}, by month: {missing}. Nothing is added")
    return True


def update_rover(now: dt.datetime) -> int:
    import json
    from email.utils import parsedate_to_datetime

    try:
        files = {}
        for r in ROVERS:
            body, headers = get(MARS.format(r))
            files[r] = (json.loads(body), parsedate_to_datetime(headers["last-modified"]).date())
        newest = min(changed for _, changed in files.values())
        if newest < now.date() - 45 * DAY:
            print(f"::warning::NASA has not changed one of its drive files since {newest}")
        new = rover_months(files, now.date())
        # A month on file before the files' first drive has none left in them.
        if new:
            new = [[r["day"], 0, 0] for r in rows("rover-months") if r["day"] < new[0][0]] + new
        reach = min(max((month_of(r, f["properties"]["sol"]) for f in body["features"] if float(f["properties"]["dist_m"]) > 0), default="") for r, (body, _) in files.items())
        if rover_holds(new, reach, now):
            return 1
        return close_months("rover-months", new, now)
    except Exception as e:
        print(f"::warning::rover: {e}")
        return 1


def update_hormuz(now: dt.datetime) -> int:
    """Adds the passes of the last three weeks that are not on file, then the months that are over."""
    try:
        last = now.date() - PASS_WAIT_DAYS * DAY
        broken = 0
        # Saved one by one: a picture that cannot be read costs its own pass and no other.
        for line in hormuz(max(HORMUZ_SINCE, last - 21 * DAY), last, {r["pass"] for r in rows("hormuz")}):
            if isinstance(line, Exception):
                print(f"::warning::hormuz: {line}")
                broken += 1
            else:
                save("hormuz", [line])
        newest = max((r["pass"][:10] for r in rows("hormuz")), default="")
        if newest < (last - 10 * DAY).isoformat():
            print(f"::error::no radar pass over the strait since {newest}")
            return 1
        # A month with a pass still to be read waits, unless that pass has been out of reach for three weeks.
        months = [] if broken else hormuz_months(rows("hormuz"), now.date())
        return close_months("hormuz-months", months, now) + broken
    except Exception as e:
        print(f"::warning::hormuz: {e}")
        return 1


def update_flares(now: dt.datetime) -> int:
    failed = update("flares", now)
    return failed + close_months("flares-months", flare_months(rows("flares"), now.date()), now)


def close_months(name: str, new, now: dt.datetime) -> int:
    """Adds the finished months. A month on file keeps its first count for good.

    When the source now gives another count, that is written beside it in month-revisions.csv, and the run fails once so
    a person reads it. No new month is added in that run: a source that has just moved is not one to print from.
    """
    have = {r["day"]: list(r.values())[1:] for r in rows(name)}
    last = {(r["file"], r["day"]): r["now"] for r in rows("month-revisions")}
    moved = 0
    for day, *v in new:
        says = "/".join(str(x) for x in v)
        if day in have and says != last.get((name, day), "/".join(have[day])):
            print(f"::error::{name} {day} is on file as {'/'.join(have[day])} and now counts {says}")
            add_revision([f"{now:%Y-%m-%dT%H:%M:%SZ}", name, day, "/".join(have[day]), says])
            moved += 1
    if not moved:
        save(name, [r for r in new if r[0] not in have])
    return moved


def add_revision(row) -> None:
    path = os.path.join(HERE, "month-revisions.csv")
    fresh = not os.path.exists(path)
    with open(path, "a", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        if fresh:
            w.writerow(["seen", "file", "day", "first", "now"])
        w.writerow(row)


def same_count(name: str, line, value, parts) -> bool:
    """Whether a second count agrees with the line on file."""
    if value is None:
        return False
    head = HEADS[name]
    if name == "snow":
        return abs(parts[0] - int(line["cameras"])) <= SNOW_SLACK and abs(parts[1] - int(line["snowy"])) <= SNOW_SLACK
    return [str(value), *map(str, parts)] == [line[h] for h in head[1:]]


def check_hormuz(now: dt.datetime) -> int:
    """Counts the newest pass at least eight days old again. A ship at the cutoff can fall either side on another machine."""
    old = [r for r in rows("hormuz") if r["pass"][:10] <= (now.date() - 8 * DAY).isoformat()]
    if not old:
        return 0
    line = old[-1]
    day = dt.date.fromisoformat(line["pass"][:10])
    again = next((r for r in hormuz(day, day) if isinstance(r, Exception) or r[0] == line["pass"]), None)
    if again is None or isinstance(again, Exception):
        print(f"::warning::hormuz {line['pass']} could not be counted again: {again}")
        return 1
    was, now_says = line["large_ships"], str(again[1])
    same = was == now_says if "" in (was, now_says) else abs(int(was) - int(now_says)) <= 1
    print("hormuz", line["pass"], "counts the same again:" if same else "::error::no longer matches its line:", was, now_says)
    return 0 if same else 1


def check(name: str, now: dt.datetime) -> int:
    """Counts the day a week before the newest again, from the source. 1 when it no longer matches its line."""
    if name == "hormuz":
        return check_hormuz(now)
    if name in MAY_STOP:
        # The newest line at least a week old, however long the source has been quiet.
        old = [r["day"] for r in rows(name) if r["day"] <= (now.date() - 8 * DAY).isoformat() and r["times_background"]]
        day = max(old, default="")
    else:
        day = ((now - dt.timedelta(hours=SINCE[name][1])).date() - 8 * DAY).isoformat()
    line = next((r for r in rows(name) if r["day"] == day), None)
    if line is None:
        print(name, day, "has no line")
        return 0
    value, *parts = COUNTS[name](dt.date.fromisoformat(day))
    same = same_count(name, line, value, parts)
    print(name, day, "counts the same again:" if same else "::error::no longer matches its line:", value, *parts)
    return 0 if same else 1


def checked(name: str, now: dt.datetime) -> int:
    """One source that cannot be read never costs the others their check."""
    try:
        return check(name, now)
    except Exception as e:
        print(f"::warning::{name} could not be counted again: {e}")
        return 1


def main(argv) -> int:
    now = dt.datetime.now(dt.timezone.utc)
    if argv[:1] == ["update"]:
        close_london(now)
        late = {"whale": update_whale, "rover": update_rover, "hormuz": update_hormuz, "flares": update_flares}
        failed = (london_stopped(now) if "bolt" in argv else 0) + sum(late[n](now) if n in late else update(n, now) for n in argv[1:])
        return 1 if failed else 0
    if argv[:1] == ["check"]:
        return 1 if sum(checked(n, now) for n in argv[1:]) else 0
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
    if argv[:1] == ["passes"] and len(argv) == 4:
        # The passes between two days into a file of their own, for a first count: first day, last day, file.
        with open(argv[3], "w", newline="") as f:
            lines = list(hormuz(dt.date.fromisoformat(argv[1]), dt.date.fromisoformat(argv[2])))
            broken = [e for e in lines if isinstance(e, Exception)]
            csv.writer(f, lineterminator="\n").writerows(r for r in lines if not isinstance(r, Exception))
        for e in broken:
            print(f"::error::{e}")
        return 1 if broken else 0
    if argv[:1] == ["days"] and len(argv) == 5:
        # A stretch of past days into a file of their own, for a first count: name, first day, last day, file.
        name, day, last = argv[1], dt.date.fromisoformat(argv[2]), dt.date.fromisoformat(argv[3])
        with open(argv[4], "w", newline="") as f:
            w = csv.writer(f, lineterminator="\n")
            broken = 0
            while day <= last:
                try:
                    value, *parts = COUNTS[name](day)
                    if value is not None:
                        w.writerow([day, value, *parts])
                except urllib.error.HTTPError as e:
                    # A day the source never posted has no line. Any other answer is a count that broke.
                    print(f"{name} {day}: {e}", file=sys.stderr)
                    broken += e.code != 404
                except Exception as e:
                    print(f"{name} {day}: {e}", file=sys.stderr)
                    broken += 1
                day += DAY
        if broken:
            print(f"::error::{name}: {broken} days could not be read. Count them again before the file is used")
        return 1 if broken else 0
    if len(argv) == 2 and argv[0] in COUNTS:
        print(*COUNTS[argv[0]](dt.date.fromisoformat(argv[1])))
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
