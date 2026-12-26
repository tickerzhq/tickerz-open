"""Makes hormuz-water.png, the water count.py counts ships on: python senses/hormuz_water.py

Water in ESA WorldCover 2021 (CC BY 4.0), at least 500 metres from any land, that two passes on each of the three
paths count.py uses all saw. Run once, on December 26 2026. It is kept so anyone can make the map again.
"""
import json
import os

import numpy as np
from PIL import Image
from scipy import ndimage

import count as c

LAND = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N24E054_Map.tif"
#: Two passes of each path, early and late.
SEEN_BY = ("2025-10-19", "2025-10-20", "2025-10-23", "2026-12-14", "2026-12-15", "2026-12-18")


def main() -> None:
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.transform import from_origin
    from rasterio.vrt import WarpedVRT

    west, south, east, north = c.STRAIT
    wide, high = round((east - west) / c.STEP[0]), round((north - south) / c.STEP[1])
    with rasterio.open(LAND) as src, WarpedVRT(src, crs="EPSG:4326", transform=from_origin(west, north, *c.STEP), width=wide,
                                               height=high, resampling=Resampling.nearest) as v:
        kind = v.read(1)
    # 80 is permanent water and 0 is open sea with no class.
    water = ndimage.binary_opening((kind == 80) | (kind == 0), iterations=2)
    # In metres, in a straight line: a degree of longitude is shorter than one of latitude.
    metres = (c.STEP[1] * 110_800, c.STEP[0] * 99_700)
    water = ndimage.distance_transform_edt(water, sampling=metres) >= 500
    shared = water.copy()
    paths = set()
    for day in SEEN_BY:
        d = c.dt.date.fromisoformat(day)
        for at, path, _, parts in c.passes(d, d):
            seen = c.ships_in(parts, json.loads(c.get(c.PASS_KEY)[0])["token"], water, seen_only=True)
            print(at, path, round(float(seen.sum() / water.sum()), 3))
            shared &= seen
            paths.add(path)
    assert paths == c.PATHS, paths
    shared = ndimage.binary_opening(shared, iterations=5)
    print("square kilometres", round(shared.sum() * 0.0004))
    Image.fromarray((shared * 255).astype("u1")).convert("1").save(os.path.join(c.HERE, "hormuz-water.png"), optimize=True)


if __name__ == "__main__":
    main()
