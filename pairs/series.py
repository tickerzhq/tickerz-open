"""The series behind the study: monthly changes, the season taken out, ranks. Read by run.py.

The matrix comes from the Rust reader: one row a series, one column a month from January 2015 to September 2026.
Everything learned from a series (its season, what a weekday is worth to it) is learned before 2023 only.
"""
import calendar
import datetime as dt

import numpy as np

T = 141
YEAR, MONTH = 2015 + np.arange(T) // 12, np.arange(T) % 12 + 1
YM, M12 = (YEAR * 100 + MONTH)[1:], MONTH[1:]
PANDEMIC = (YM >= 202003) & (YM <= 202106)
OPEN = (YM <= 202212) & ~PANDEMIC  # the months the search may see
HIDDEN = YM >= 202301  # the months it may not


def easter(y: int) -> dt.date:
    a, b, c = y % 19, y // 100, y % 100
    d = (19 * a + b - b // 4 - (b - (b + 8) // 25 + 1) // 3 + 15) % 30
    e = (32 + 2 * (b % 4) + 2 * (c // 4) - d - c % 4) % 7
    f = d + e - 7 * ((a + 11 * d + 22 * e) // 451) + 114
    return dt.date(y, f // 31, f % 31 + 1)


def weekdays() -> np.ndarray:
    """Weekdays in each month, less the holidays most of Europe shares."""
    off = set()
    for y in range(2015, 2027):
        e = easter(y)
        off |= {e - dt.timedelta(2), e + dt.timedelta(1), dt.date(y, 1, 1), dt.date(y, 5, 1), dt.date(y, 12, 25), dt.date(y, 12, 26)}
    days = lambda y, m: (dt.date(y, m, k) for k in range(1, calendar.monthrange(y, m)[1] + 1))
    return np.array([sum(d.weekday() < 5 and d not in off for d in days(int(y), int(m))) for y, m in zip(YEAR, MONTH)], float)


def changes(x: np.ndarray, calendar_out: bool):
    """Month to month change (of the logarithm, for a series always above zero) without its season, and which are usable."""
    x = np.array(x, "f8")
    for j in range(1, T):  # at most three missing months, filled with the month before
        gap = np.isnan(x[:, j])
        x[gap, j] = x[gap, j - 1]
    ok, above = ~np.isnan(x[:, 0]), (x > 0).all(1)
    with np.errstate(all="ignore"):
        d = np.where(above[:, None], np.diff(np.log(np.where(x > 0, x, 1)), axis=1), np.diff(x, axis=1))
    # A series that sits still says nothing: it has to move in nine months of ten, in both stretches.
    ok &= ((d[:, OPEN] != 0).mean(1) >= 0.9) & ((d[:, HIDDEN] != 0).mean(1) >= 0.9)
    c = np.diff(np.log(weekdays()))
    for m in range(1, 13):
        q = M12 == m
        # Center around an observed value first. Averaging identical nonbinary floats directly
        # can leave a month-dependent rounding residue in an exactly repeating calendar cycle.
        base = d[:, q & OPEN]
        anchor = base[:, :1]
        d[:, q] -= anchor + (base - anchor).mean(1, keepdims=True)
        c[q] -= c[q & OPEN].mean()
    if calendar_out:
        d -= ((d[:, OPEN] @ c[OPEN]) / (c[OPEN] @ c[OPEN]))[:, None] * c[None]
    return d, ok


def varies(d: np.ndarray) -> np.ndarray:
    """The comparison and next-month windows must each contain information."""
    ok = np.isfinite(d).all(1)
    for window in (OPEN, HIDDEN):
        ok &= np.ptp(d[:, window], axis=1) > 0
        mask = window[:-1] & window[1:]
        ok &= np.ptp(d[:, :-1][:, mask], axis=1) > 0
    return ok


def distinct(raw: np.ndarray, adjusted: np.ndarray) -> np.ndarray:
    """Keep the first copy, comparing the complete rows in both analyses, including held-out months."""
    both = np.ascontiguousarray(np.column_stack((raw, adjusted)))
    both[both == 0] = 0  # canonicalize negative zero before byte comparison
    keys = both.view(np.dtype((np.void, both.dtype.itemsize * both.shape[1]))).ravel()
    return np.sort(np.unique(keys, return_index=True)[1])


def ranks(d: np.ndarray) -> np.ndarray:
    """Centered, unit-length midranks. A constant subwindow contributes no correlation."""
    result = np.zeros_like(d, dtype="f4")
    # Bound scratch space when ranking the full matrix. Runs never cross a row boundary.
    for start in range(0, len(d), 8192):
        block = d[start:start + 8192]
        order = block.argsort(axis=1)
        values = np.take_along_axis(block, order, axis=1)
        beginnings = np.ones(values.shape, dtype=bool)
        beginnings[:, 1:] = values[:, 1:] != values[:, :-1]
        starts = np.flatnonzero(beginnings)
        lengths = np.diff(np.append(starts, values.size))
        mid = starts % d.shape[1] + (lengths - 1) / 2
        sorted_ranks = np.repeat(mid, lengths).reshape(values.shape)
        r = result[start:start + len(block)]
        np.put_along_axis(r, order, sorted_ranks, axis=1)
        r -= r.mean(1, keepdims=True)
        norm = np.sqrt((r * r).sum(1, keepdims=True))
        np.divide(r, norm, out=r, where=norm > 0)
    return result
