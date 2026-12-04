#!/usr/bin/env bash
# Print the Markdown and HTML for a live Tickerz badge. No request is made: paste the output into a README or a page.
#   bash cookbook/readme-badge/badge.sh mints
#   bash cookbook/readme-badge/badge.sh layoffs forecast
set -euo pipefail
slug=$(printf '%s' "${1:-mints}" | tr '[:upper:]' '[:lower:]' | sed 's/^\$//')
if ! printf '%s' "$slug" | grep -Eq '^[a-z0-9][a-z0-9.-]{0,31}$'; then
  echo "not a ticker: ${1:-}" >&2
  exit 2
fi
style="${2:-}"
upper=$(printf '%s' "$slug" | tr '[:lower:]' '[:upper:]')
src="https://tickerz.com/badge/${slug}.svg"
label="\$${upper} on Tickerz"
if [ "$style" = "forecast" ]; then
  src="${src}?style=forecast"
  label="\$${upper} forecast on Tickerz"
fi
echo "[![${label}](${src})](https://tickerz.com/x/${slug})"
echo "<a href=\"https://tickerz.com/x/${slug}\"><img alt=\"${label}\" src=\"${src}\"></a>"
