#!/usr/bin/env bash
# One TLSNotary proof of the newest $TARIFF month from Treasury Fiscal Data (MTS table 4, Customs Duties), made in this
# public repo's GitHub Actions run. The Notary key is made here, lives only in this step's memory and is never stored:
# the run's Sigstore attestation is what ties its public key to this workflow, this commit and this run.
#
# Usage: notary/prove.sh <bin> <out dir> [record date YYYY-MM-DD]
# Writes <out>/presentation.tlsn, <out>/statement.json and <out>/outputs: period=YYYY-MM-01 and skip=true when
# tls-proofs/TARIFF/<period>.json is already committed and FORCE is not 1, else skip=false.
set -euo pipefail
BIN=$1
OUT=$2
RECORD=${3:-}
HOST=api.fiscaldata.treasury.gov
API="https://$HOST/services/api/fiscal_service/v1/accounting/mts/mts_table_4"
FILTER='classification_desc:eq:Customs%20Duties'
FIELD=current_month_gross_rcpt_amt
UA=tickerz-agent/notary
mkdir -p "$OUT"

if [ -z "$RECORD" ]; then
  RECORD=$(curl -fsS --max-time 30 -A "$UA" "$API?filter=$FILTER&sort=-record_date&page%5Bsize%5D=1&fields=record_date" | jq -r '.data[0].record_date')
fi
[[ "$RECORD" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || { echo "bad record date: $RECORD" >&2; exit 1; }
PERIOD="${RECORD:0:7}-01"
if [ -f "tls-proofs/TARIFF/$PERIOD.json" ] && [ "${FORCE:-0}" != 1 ]; then
  printf 'skip=true\nperiod=%s\n' "$PERIOD" > "$OUT/outputs"
  exit 0
fi

URL="$API?filter=$FILTER,record_date:eq:$RECORD&fields=record_date,classification_desc,$FIELD"

KEY=$(openssl rand -hex 32)
echo "::add-mask::$KEY"
"$BIN" notary 127.0.0.1:7047 "$KEY" > "$OUT/notary.json" 2> "$OUT/notary.err" &
NOTARY=$!
unset KEY
trap 'kill "$NOTARY" 2>/dev/null || true' EXIT
for _ in $(seq 50); do [ -s "$OUT/notary.json" ] && break; sleep 0.2; done
PUB=$(jq -r .public_key "$OUT/notary.json")

# The MPC run succeeded 20 times out of 20 in the spike; three tries cover a dropped connection.
ok=0
for try in 1 2 3; do
  if "$BIN" prove 127.0.0.1:7047 "$URL" "$OUT" > "$OUT/prove.json" 2> "$OUT/prove.err"; then ok=1; break; fi
  echo "prove try $try failed: $(tail -c 300 "$OUT/prove.err")" >&2
  sleep 5
done
[ "$ok" = 1 ] || exit 1
kill "$NOTARY" 2>/dev/null || true
rm -f "$OUT/attestation.tlsn"

"$BIN" verify "$OUT/presentation.tlsn" "$PUB" "$HOST" > "$OUT/verify.json"
jq -e --arg r "$RECORD" '.verified == true and (.data | length) == 1 and .data[0].record_date == $r and .data[0].classification_desc == "Customs Duties"' "$OUT/verify.json" > /dev/null

jq -n \
  --slurpfile v "$OUT/verify.json" \
  --arg url "$URL" --arg host "$HOST" --arg field "$FIELD" --arg period "$PERIOD" --arg record "$RECORD" \
  --arg psha "$(sha256sum "$OUT/presentation.tlsn" | cut -d' ' -f1)" \
  --arg repo "${GITHUB_REPOSITORY:-local}" --arg wf "${GITHUB_WORKFLOW_REF:-local}" --arg sha "${GITHUB_SHA:-local}" \
  --arg run "${GITHUB_RUN_ID:-0}" --arg attempt "${GITHUB_RUN_ATTEMPT:-0}" \
  '$v[0] as $v | {
    schema: "tickerz-tls-statement/1",
    ticker: "TARIFF",
    period: $period,
    record_date: $record,
    url: $url,
    host: $host,
    field: $field,
    value: $v.data[0][$field],
    notary_key: $v.notary_key,
    tls_time: $v.time,
    request_line: $v.request_line,
    body_sha256: $v.body_sha256,
    presentation_sha256: $psha,
    run: {repository: $repo, workflow_ref: $wf, sha: $sha, run_id: $run, run_attempt: $attempt}
  }' > "$OUT/statement.json"

printf 'skip=false\nperiod=%s\n' "$PERIOD" > "$OUT/outputs"
