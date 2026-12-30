#!/usr/bin/env bash
# Writes src/verdict.rs from src/verdict.tock. Needs tock (github.com/tickerzhq/tock): TOCK=path/to/tock ./tock.sh
# With --check it writes nothing and fails when verdict.rs is not what verdict.tock compiles to.
set -euo pipefail
cd "$(dirname "$0")"
tock=${TOCK:-tock}; work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
# The compiler looks for files by the name .shi.
cp src/verdict.tock "$work/verdict.shi"
"$tock" check "$work/verdict.shi"
{
  echo "// Written by cli/rust/tock.sh from verdict.tock (sha256 $(sha256sum src/verdict.tock | cut -d' ' -f1)). Do not edit."
  # Tock wraps every program for Solana. This one has no account and no instruction, so the wrapper is left out.
  "$tock" expand "$work/verdict.shi" | awk '/^\/\/\/ Error codes/{exit} /^use anchor_lang/{next} /^\/\//&&!/^\/\/\//{next} {print}'
} > "$work/verdict.rs"
if [ "${1:-}" = --check ]; then diff src/verdict.rs "$work/verdict.rs"; else cp "$work/verdict.rs" src/verdict.rs; fi
