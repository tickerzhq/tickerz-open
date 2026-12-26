#!/bin/sh
# Every monthly table Eurostat still updates that reaches back to 2015, into WORK/gz. About 400 MB, two minutes.
# Usage: sh tables.sh WORK
set -e
mkdir -p "$1/gz"
API=https://ec.europa.eu/eurostat/api/dissemination
curl -sf -A tickerz-agent/research "$API/catalogue/toc/txt?lang=en" -o "$1/toc.txt"
python3 - "$1" <<'P'
import csv, re, sys
rows = {r[1].strip(): [c.strip() for c in r] for r in csv.reader(open(f"{sys.argv[1]}/toc.txt"), delimiter="\t") if len(r) >= 8}
live = [c for c, r in rows.items() if r[2] in ("dataset", "table") and re.match(r"\d{4}-\d\d$", r[6]) and r[6] >= "2026" and r[5][:4] <= "2015"]
open(f"{sys.argv[1]}/codes.txt", "w").write("\n".join(live) + "\n")
P
xargs -P 8 -I{} curl -sf -m 200 --retry 3 -A tickerz-agent/research "$API/sdmx/2.1/data/{}?format=TSV&compressed=true" -o "$1/gz/{}.gz" < "$1/codes.txt"
