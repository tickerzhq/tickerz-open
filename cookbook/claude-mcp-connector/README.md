# Claude with the Tickerz MCP server

The Claude API's MCP connector lets Claude connect to https://tickerz.com/mcp itself and answer with Tickerz tools: no MCP client of your own. Tickerz needs no key; Claude needs yours.

```
ant auth login                  # or export ANTHROPIC_API_KEY=...
pip install anthropic
python3 cookbook/claude-mcp-connector/ask.py "How many people were in New York City shelters last week?"

bash cookbook/claude-mcp-connector/ask.sh "Which Tickerz indexes can a market settle on today?"   # curl, needs ANTHROPIC_API_KEY
```

The request has two halves, and the connector rejects one without the other:

```python
betas=["mcp-client-2025-11-20", ...],
mcp_servers=[{"type": "url", "url": "https://tickerz.com/mcp", "name": "tickerz"}],
tools=[{"type": "mcp_toolset", "mcp_server_name": "tickerz"}],
```

The model is `claude-opus-5-5`. The request also sets `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`): if the model declines, the API reruns the request on a fallback model. Remove both if you do not want that.

This recipe calls a paid API with your key, so it is not run in this repo's tests; the test only checks that the files parse. No output is shown here because none was captured: run it yourself. Never commit a key.

The Tickerz tools Claude sees are the ones the server lists (https://tickerz.com/connect). Two of them write: `name_a_number` and `submit_forecast`. To keep Claude to reading, add a `configs` entry that turns those two off in the `mcp_toolset`, as the Claude API docs for the MCP connector describe.
