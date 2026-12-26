"""How far to trust the snow count: each camera's answer beside NOAA's daily snow map (IMS, 4 km, NSIDC G02156).

  python senses/grade_snow.py 2026-01-20 2026-07-15    writes a line a day to snow-grade.csv

Reads about 110 MB of map grid the first time, then a map and up to 697 pictures a day. A camera on water in the map
is left out. The map leaves out river ice, which the count takes as snow, so some of the difference is the map's.
"""
import csv
import datetime as dt
import gzip
import json
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np

import count as c

NSIDC = "https://noaadata.apps.nsidc.org/NOAA/G02156/"
CACHE = os.environ.get("SENSES_CACHE", "/tmp")
SIDE = 6144


def grid(kind: str) -> np.ndarray:
    path = os.path.join(CACHE, f"ims{kind}_4km.bin.gz")
    if not os.path.exists(path):
        with open(path, "wb") as f:
            f.write(c.get(f"{NSIDC}metadata/ims{kind}_4km.bin.gz", 300)[0])
    return np.frombuffer(gzip.open(path).read(), "<f4").reshape(SIDE, SIDE)


def snow_map(day: dt.date) -> np.ndarray:
    """2 is bare land and 4 is snow. The file named for a day holds the day before. Its rows run bottom to top, the grid's top to bottom."""
    n = day + c.DAY
    text = gzip.decompress(c.get(f"{NSIDC}4km/{n:%Y}/ims{n:%Y%j}_00UTC_4km_v1.3.asc.gz", 120)[0]).decode()
    lines = [x for x in text.splitlines() if len(x) == SIDE and not x.strip("01234")]
    return np.array([np.frombuffer(x.encode(), np.uint8) - 48 for x in lines])[::-1]


def cells(cameras) -> dict:
    """The map square nearest each camera, from the place USGS gives for it."""
    where = {x["camId"]: (float(x["lat"]), float(x["lng"])) for x in json.loads(c.get("https://api.waterdata.usgs.gov/nims/v0/cameras?limit=5000")[0]) if x.get("lat")}
    lat, lon = grid("lat"), grid("lon")
    lon = np.where(lon > 180, lon - 360, lon)
    row, col = np.nonzero((lat > 15) & (lat < 72) & (lon > -180) & (lon < -60))
    a, o = lat[row, col], lon[row, col]
    out = {}
    for cam, _ in cameras:
        if cam not in where:
            continue
        y, x = where[cam]
        near = np.nonzero(np.abs(a - y) < 0.06)[0]
        if len(near):
            far = (a[near] - y) ** 2 + ((o[near] - x) * np.cos(np.radians(y))) ** 2
            if far.min() < 0.004:
                out[cam] = (int(row[near[far.argmin()]]), int(col[near[far.argmin()]]))
    return out


def main(days) -> None:
    cameras, score = c.river_cameras(), c.snow_scorer()
    square = cells(cameras)
    path = os.path.join(c.HERE, "snow-grade.csv")
    fresh = not os.path.exists(path)
    with open(path, "a", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        if fresh:
            w.writerow(["day", "cameras", "agree", "snow_by_picture", "snow_by_map"])
        for day in map(dt.date.fromisoformat, days):
            land = snow_map(day)

            def one(x):
                try:
                    k = re.findall(r"<Key>([^<]+\.jpg)</Key>", c.get(f"{c.RIVERS}?list-type=2&prefix={c.noon_prefix(*x, day)}&max-keys=1", 30)[0].decode())
                    return (score(c.get(c.RIVERS + k[0], 30)[0]) >= c.SNOW_AT, land[square[x[0]]]) if k and x[0] in square else None
                except Exception as e:
                    print(x[0], e, file=sys.stderr)
                    return None

            with ThreadPoolExecutor(12) as ex:
                both = [(p, m == 4) for p, m in filter(None, ex.map(one, cameras)) if m in (2, 4)]
            row = [day, len(both), sum(p == m for p, m in both), sum(p for p, _ in both), sum(m for _, m in both)]
            print(*row, flush=True)
            w.writerow(row)


if __name__ == "__main__":
    main(sys.argv[1:])
