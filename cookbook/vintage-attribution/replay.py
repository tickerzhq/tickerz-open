"""Score four frozen predictions per origin. Standard library, no fitting."""
from datetime import date, datetime
from math import isfinite
import json
import re

CELLS = ("FF", "FR", "RF", "RR")  # input then training label


class Unavailable(ValueError):
    """A missing clock is different from evidence of lookahead."""


def clock(text):
    if not text:
        raise Unavailable("missing timestamp")
    if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:[0-5]\d)", text) or text.endswith("-00:00"):
        raise Unavailable("ambiguous timestamp")
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


def ready(record):
    published = clock(record.get("published"))
    observed = clock(record.get("observed"))
    if observed < published:
        raise ValueError("observation before publication")
    return observed


def check_pair(pair, origin):
    first, revision = pair["F"], pair["R"]
    # One poll may collect both releases or retrieve the older one last.
    available = max(ready(first), ready(revision))
    if clock(first["published"]) >= clock(revision["published"]):
        raise ValueError("unordered releases")
    if available > origin:
        raise ValueError("future vintage")
    if first["id"] == revision["id"] or not first["id"] or not revision["id"]:
        raise ValueError("invalid vintage ids")


def effects(loss):
    x = loss["RF"] - loss["FF"]
    y = loss["FR"] - loss["FF"]
    total = loss["RR"] - loss["FF"]
    return dict(input_only=x, label_only=y, interaction=total-x-y, total=total)


def replay(rows, as_of):
    end = clock(as_of)
    if not 1 <= len(rows) <= 128:
        raise ValueError("expected 1 to 128 origins")
    panel = ("series", "unit", "model", "horizon")
    previous, output = [], []
    for row in rows:
        origin = clock(row["origin"])
        target = date.fromisoformat(row["target"])
        if origin > end or (previous and (origin <= previous[-1][0] or target <= previous[-1][1])):
            raise ValueError("origins and targets must increase")
        check_pair(row["inputs"], origin)
        check_pair(row["labels"], origin)
        if any(not row[k] or row[k] != rows[0][k] for k in panel):
            raise ValueError("mixed panels")
        predictions = {}
        if len(row["forecasts"]) != 4:
            raise ValueError("incomplete quartet")
        for p in row["forecasts"]:
            if any(p[k] != row[k] for k in (*panel, "target", "origin")):
                raise ValueError("unmatched forecast")
            cell = p["cell"]
            if cell not in CELLS or cell in predictions:
                raise ValueError("unknown or duplicate cell")
            if (p["input_id"], p["label_id"]) != (row["inputs"][cell[0]]["id"], row["labels"][cell[1]]["id"]):
                raise ValueError("unmatched vintage")
            if not isfinite(p["point"]):
                raise ValueError("invalid forecast")
            predictions[cell] = p["point"]
        truths, report = {}, {}
        for name in ("first", "final"):
            truth = row.get(name)
            try:
                if clock((truth or {}).get("published")) <= origin:
                    raise ValueError("known target")
                when = ready(truth)
            except Unavailable as exc:
                report[name] = {"unavailable": str(exc)}
                continue
            if when > end:
                report[name] = {"unavailable": "after scoring cutoff"}
                continue
            if not isfinite(truth["value"]):
                raise ValueError("invalid value")
            loss = {c: abs(truth["value"]-predictions[c]) for c in CELLS}
            past = [errors[name] for _, _, errors in previous if name in errors and errors[name][0] <= origin]
            intervals = {}
            for c in CELLS:
                # Finite-sample 80% rank. Abstain when the rank exceeds n.
                rank = (4*(len(past)+1)+4)//5
                if rank <= len(past):
                    radius = sorted(errors[c] for _, errors in past)[rank-1]
                    intervals[c] = dict(radius=radius, covered=loss[c] <= radius)
            report[name] = dict(value=truth["value"], available=when.isoformat(), absolute_error=loss,
                                effects=effects(loss), calibration_n=len(past), intervals80=intervals)
            truths[name] = (when, loss)
        if len(truths) == 2 and clock(row["first"]["published"]) > clock(row["final"]["published"]):
            raise ValueError("final before first")
        previous.append((origin, target, truths))
        output.append(dict(origin=row["origin"], target=row["target"], scores=report))
    return output


def synthetic():
    """Invented point predictions and evidence identifiers, no actual series."""
    def release(day, **fields):
        stamp = f"2025-01-{day:02}T12:00:00Z"
        return dict(published=stamp, observed=stamp, **fields)

    rows = []
    for d in (3, 7, 11, 15, 19):
        inputs, labels = [{k: release(d-2+i, id=f"{kind}-{d}-{k}") for i,k in enumerate("FR")}
                          for kind in ("x","y")]
        target = f"2025-01-{d+1:02}"
        origin = release(d)["observed"]
        key = dict(series="synthetic", unit="count", model="control", horizon="1 day",
                   origin=origin, target=target)
        forecasts = [dict(**key, cell=c, input_id=inputs[c[0]]["id"], label_id=labels[c[1]]["id"], point=v)
                     for c, v in zip(CELLS, (10, 11, 13, 16))]
        rows.append(dict(**key,
                         inputs=inputs, labels=labels, forecasts=forecasts,
                         first=release(d+2,value=10), final=release(d+3,value=16)))
    return rows


if __name__ == "__main__":
    print(json.dumps({"synthetic_only": True, "last": replay(synthetic(),"2025-02-01T00:00:00Z")[-1]},indent=2))
