"""Every pair, then every number against next month's money. Usage: python3 run.py WORK OUT.json   (after tables.sh and the Rust reader)"""
import json
import sys
import time

import numba as nb
import numpy as np
from numba import njit, prange

from series import HIDDEN, OPEN, T, YM, changes, ranks

WORK, OUT = sys.argv[1], sys.argv[2]
FLOOR = 0.45  # a number "seems to predict" at this rank correlation or more; it holds with the same sign and size again
AREAS = ("EA", "EU", "EEA", "EFTA")


def load():
    keys = open(f"{WORK}/mat.keys").read().split("\n")[:-1]
    x = np.memmap(f"{WORK}/mat.f32", "f4", "r").reshape(-1, T)
    raw, out, names = [], [], []
    for a in range(0, len(keys), 40000):
        d, ok = changes(x[a : a + 40000], False)
        e, _ = changes(x[a : a + 40000], True)
        raw.append(d[ok].astype("f4"))
        out.append(e[ok].astype("f4"))
        names += [keys[a + i] for i in np.where(ok)[0]]
    raw, out = np.vstack(raw), np.vstack(out)
    # The same numbers under two names count once.
    _, first = np.unique(np.round(ranks(raw[:, OPEN])[:, :40] * 1e4).astype("i4"), axis=0, return_index=True)
    first.sort()
    return len(keys), len(names), raw[first], out[first], [names[i] for i in first]


@njit(parallel=True, fastmath=True)
def scan(r, i0, j0, b, kind, place, tally):
    same = i0 == j0
    for i in prange(r.shape[0]):
        t = nb.get_thread_id()
        for j in range(i + 1 if same else 0, r.shape[1]):
            a = abs(r[i, j])
            if a < 0.5:
                continue
            x, y, k = i0 + i, j0 + j, min(9, int((a - 0.5) * 20))
            tally[t, k, 0] += 1
            if kind[x] != kind[y] and place[x] >= 0 and place[y] >= 0 and place[x] != place[y]:
                q = np.float32(0)
                for m in range(b.shape[1]):
                    q += b[x, m] * b[y, m]
                if r[i, j] < 0:
                    q = -q
                tally[t, k, 1] += 1
                tally[t, k, 2] += q >= 0.5
                tally[t, k, 3] += q <= 0


def every_pair(d, names, shuffled=False):
    """By strength from 0.50 in steps of 0.05: pairs, pairs of unlike tables in two countries, held, wrong way."""
    a, b = ranks(d[:, OPEN]), ranks(d[:, HIDDEN])
    if shuffled:  # each series slid by its own number of months: its shape stays, its dates are wrong
        r = np.random.default_rng(1)
        for z in (a, b):
            s = r.integers(6, z.shape[1] - 6, len(z))
            z[:] = np.take_along_axis(z, (np.arange(z.shape[1])[None] + s[:, None]) % z.shape[1], 1)
    kinds, places = {}, {}
    kind = np.array([kinds.setdefault(n.split("_")[0], len(kinds)) for n in names])
    end = [n.split(",")[-1] for n in names]
    place = np.array([-1 if p.startswith(AREAS) or len(p) != 2 else places.setdefault(p, len(places)) for p in end])
    tally, step, t0 = np.zeros((nb.get_num_threads(), 10, 4), "i8"), 14000, time.time()
    for i in range(0, len(names), step):
        for j in range(i, len(names), step):
            scan(a[i : i + step] @ a[j : j + step].T, i, j, b, kind, place, tally)
    return {"seconds": round(time.time() - t0, 1), "bins": tally.sum(0).tolist()}


def ahead(d, y, own=False):
    """Each number's link with y a month later, in the open months and the hidden ones. own: y's own last move taken out."""
    out = []
    for m in (OPEN[:-1] & OPEN[1:], HIDDEN[:-1]):
        x, z = ranks(d[:, :-1][:, m]), ranks(y[1:][m][None])[0]
        r = x @ z
        if own:
            c = ranks(y[:-1][m][None])[0]
            rx, ry = x @ c, z @ c
            r = (r - rx * ry) / np.sqrt(np.clip((1 - rx**2) * (1 - ry**2), 1e-9, None))
        out.append(r)
    seems = np.abs(out[0]) >= FLOOR
    return out, seems, seems & (out[1] * np.sign(out[0]) >= FLOOR)


def luck(d, y, seemed):
    """How many numbers seem to lead y when its months are slid out of step: over every slide of six months or more."""
    m = OPEN[:-1] & OPEN[1:]
    x, z = ranks(d[:, :-1][:, m]), ranks(y[1:][m][None])[0]
    slid = np.stack([np.roll(z, k) for k in range(6, len(z) - 5)], 1)
    n = (np.abs(x @ slid) >= FLOOR).sum(0)
    return {"slides": len(n), "average": round(float(n.mean()), 1), "most": int(n.max()), "as_many": int((n >= seemed).sum())}


MONEY = [
    ("The dollar", "ert_bil_eur_m|M,AVG,NAC,USD"), ("The pound", "ert_bil_eur_m|M,AVG,NAC,GBP"), ("The yen", "ert_bil_eur_m|M,AVG,NAC,JPY"),
    ("The Swiss franc", "ert_bil_eur_m|M,AVG,NAC,CHF"), ("The yuan", "ert_bil_eur_m|M,AVG,NAC,CNY"),
    ("Germany's crude price", "nrg_ti_coifpm|M,TOTAL,AVGPRC_USD_BBL,DE"),
    ("The 10 year euro yield", "irt_euryld_m|M,SPOT_RT,CGB_EA,Y10,EA"), ("The 1 year euro yield", "irt_euryld_m|M,SPOT_RT,CGB_EA,Y1,EA"),
]
DOLLAR_GOODS = [
    ("Tobacco Greece sells to the rest of the euro area", "sts_inppnd_m|M,PRC_PRR_NDOM_EU,C12,NSA,I21,EL"),
    ("Leather and shoes Germany buys from outside the euro area", "sts_inpi_m|M,PRC_IMP_NEU,CPA_C15,NSA,I21,DE"),
    ("Furniture, toys and other goods Spain buys from outside the euro area", "sts_inpi_m|M,PRC_IMP_NEU,CPA_C31_32,NSA,I21,ES"),
    ("Clothes, shoes and cloth the EU imports", "sts_inpi_m|M,PRC_IMP,CPA_C13-15,NSA,I21,EU27_2020"),
    ("Electronics Finland imports", "sts_inpi_m|M,PRC_IMP,CPA_C26,NSA,I21,FI"),
]


def dollar(d, y):
    """The numbers that seemed to lead the dollar, how many still do without its own last move, and that move's own link with the next."""
    (r, q), seems, _ = ahead(d, y)
    (r2, q2), s2, h2 = ahead(d, y, own=True)
    fakes = sorted(([round(float(r[i]), 3), round(float(q[i]), 3)] for i in np.where(seems)[0]), key=lambda p: -abs(p[0]))
    (before, after), _, _ = ahead(y[None], y)
    return {"dollar_fakes": fakes, "dollar_still": int((seems & s2).sum()), "dollar_still_held": int((seems & h2).sum()),
            "dollar_own": [round(float(before[0]), 3), round(float(after[0]), 3)]}


def main():
    read, moving, raw, out, names = load()
    at = {n: i for i, n in enumerate(names)}
    n = len(names)
    money = []
    for name, key in MONEY:
        y = out[at[key]]
        (r, q), seems, held = ahead(out, y)
        _, s2, h2 = ahead(out, y, own=True)
        money.append({"name": name, "key": key, "seemed": int(seems.sum()), "held": int(held.sum()), "luck": luck(out, y, int(seems.sum())), "seemed_own_out": int(s2.sum()), "held_own_out": int(h2.sum()),
                      "held_keys": [names[i] for i in np.where(held)[0]]})
    leads = dollar(out, -out[at[MONEY[0][1]]])  # Eurostat gives dollars for a euro: minus is a stronger dollar
    usd, goods, m = -raw[at[MONEY[0][1]]], [], OPEN | HIDDEN
    for name, key in DOLLAR_GOODS:
        y = raw[at[key]]
        goods.append({"name": name, "key": key, "passes": round(float(np.polyfit(usd[m], y[m], 1)[0]), 3),
                      "open": round(float(ranks(usd[OPEN][None])[0] @ ranks(y[OPEN][None])[0]), 3), "hidden": round(float(ranks(usd[HIDDEN][None])[0] @ ranks(y[HIDDEN][None])[0]), 3)})
    g = raw[at[DOLLAR_GOODS[0][1]]]
    result = {"series_whole": read, "series_moving": moving, "series": n, "pairs": n * (n - 1) // 2, "open_months": int(OPEN.sum()), "hidden_months": int(HIDDEN.sum()),
              "floor": FLOOR, "money": money, **leads, "dollar_goods": goods,
              "tobacco": [[int(t), round(100 * float(a), 3), round(100 * float(b), 3)] for t, a, b in zip(YM[m], usd[m], g[m])],
              "as_published": every_pair(raw, names), "weekdays_out": every_pair(out, names), "shuffled": every_pair(raw, names, True)}
    json.dump(result, open(OUT, "w"), indent=1)
    for m in money:
        print(m["name"], m["seemed"], m["held"], m["seemed_own_out"], m["held_own_out"])
    print({k: v for k, v in result.items() if isinstance(v, int)}, [result[k]["seconds"] for k in ("as_published", "weekdays_out", "shuffled")], goods)


if __name__ == "__main__":
    main()
