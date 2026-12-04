#!/usr/bin/env bash
# The same request as ask.py, as one curl call. Needs ANTHROPIC_API_KEY in your environment (never in a file).
#   bash cookbook/claude-mcp-connector/ask.sh "Which Tickerz indexes can a market settle on today?"
set -euo pipefail
QUESTION="${1:-Which Tickerz indexes can a market settle on today?}"
BODY=$(python3 -c 'import json, sys; print(json.dumps({
  "model": "claude-opus-5-5",
  "max_tokens": 16000,
  "output_config": {"effort": "medium"},
  "fallbacks": "default",
  "mcp_servers": [{"type": "url", "url": "https://tickerz.com/mcp", "name": "tickerz"}],
  "tools": [{"type": "mcp_toolset", "mcp_server_name": "tickerz"}],
  "messages": [{"role": "user", "content": sys.argv[1]}],
}))' "$QUESTION")
curl -sS https://api.anthropic.com/v1/messages \
  -H "x-api-key: ${ANTHROPIC_API_KEY:?set ANTHROPIC_API_KEY}" \
  -H "anthropic-version: 2023-06-01" \
  -H "anthropic-beta: mcp-client-2025-11-20,server-side-fallback-2026-07-01" \
  -H "content-type: application/json" \
  -d "$BODY" | python3 -c 'import json, sys; r = json.load(sys.stdin); print("\n".join(b["text"] for b in r.get("content", []) if b.get("type") == "text") or json.dumps(r, indent=1))'
