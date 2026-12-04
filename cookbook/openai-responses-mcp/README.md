# OpenAI Responses API with the Tickerz MCP server

The Responses API's remote MCP tool lets an OpenAI model call https://tickerz.com/mcp. Tickerz needs no key; OpenAI needs yours.

```
export OPENAI_API_KEY=...
pip install openai
python3 cookbook/openai-responses-mcp/ask.py "What is unusual in crypto trading right now?"
OPENAI_MODEL=gpt-5.2 python3 cookbook/openai-responses-mcp/ask.py "What did \$JOBS print for October?"
```

The tool, as OpenAI's MCP guide describes it (checked Dec 4 2026):

```python
{
    "type": "mcp",
    "server_label": "tickerz",
    "server_url": "https://tickerz.com/mcp",
    "allowed_tools": ["find_index", "get_index", "get_report", "board", ...],
    "require_approval": "never",
}
```

`allowed_tools` leaves out `name_a_number` and `submit_forecast`, the two tools that write, so the model only reads. With `require_approval: "never"` the calls run without asking; the output has one `mcp_list_tools` item and one `mcp_call` item per call.

The same call with curl:

```
curl https://api.openai.com/v1/responses \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OPENAI_API_KEY" \
  -d '{"model": "gpt-6.2-astra", "input": "What did $LAYOFFS print for its newest complete week?",
       "tools": [{"type": "mcp", "server_label": "tickerz", "server_url": "https://tickerz.com/mcp", "require_approval": "never"}]}'
```

This recipe calls a paid API with your key, so it is not run in this repo's tests; the test only checks that the file parses. No output is shown here because none was captured. Never commit a key.
