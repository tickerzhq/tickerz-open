#!/usr/bin/env bash
# Stops with exit 1 when PyPI already has this version with other files. The same code always builds the same wheel.
# same.sh <folder with the wheel> <version>
set -euo pipefail
found=$(mktemp)
code=$(curl -sS -m 30 --retry 3 -A tickerz-agent/sdk-release -o "$found" -w '%{http_code}' "${PYPI:-https://pypi.org}/pypi/tickerz/$2/json")
case "$code" in
  404) echo "PyPI does not have $2 yet" ;;
  200)
    theirs=$(jq -r '.urls[] | select(.packagetype == "bdist_wheel") | .digests.sha256' "$found")
    ours=$(sha256sum "$1"/*.whl | cut -d' ' -f1)
    if [ "$theirs" != "$ours" ]; then
      echo "::error::PyPI already has $2 with other files. Give the SDKs the next version number, in every file cli/release/version.sh and cli/node/test/release.test.mjs name, and a line in cli/CHANGELOG.md."
      exit 1
    fi
    echo "PyPI has $2, with the same files" ;;
  *) echo "::error::PyPI answered $code"; exit 1 ;;
esac
