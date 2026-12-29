# A Mastra agent with the Tickerz MCP server

A [Mastra](https://mastra.ai) agent that answers with Tickerz numbers. Mastra's `MCPClient` connects to https://tickerz.com/mcp. Tickerz needs no key; the model needs yours.

```
cd cookbook/mastra-agent && npm ci
export ANTHROPIC_API_KEY=...
node agent.ts "Did the US add 165,000 jobs in October 2026?"
MODEL=openai/gpt-6.2-astra node agent.ts "How much do New Yorkers bet on sports in a week?"   # needs OPENAI_API_KEY
```

It needs Node 22.18 or later, which runs TypeScript as is. The default model is `anthropic/claude-sonnet-5-5`; `MODEL` takes any model name Mastra knows.

The connection is one line:

```ts
const mcp = new MCPClient({ id: "tickerz", servers: { tickerz: { url: new URL("https://tickerz.com/mcp") } } });
```

The agent gets three tools: `tickerz_number` reads a number from a question, `tickerz_check_number` compares a number with the one on record, and `tickerz_get_rule` says how it is counted. All three only read. To add another, take it from `tools` by its name with `tickerz_` in front and pass it to the agent. The full list is at https://tickerz.com/connect. One tool writes, `name_a_number`: it sends Tickerz what the agent writes, so this recipe leaves it out.

What `tickerz_check_number` answers for 165,000 in October 2026, read on Dec 29 2026 (part of its card):

```json
{
  "title": "$JOBS US jobs added",
  "period": "Oct 2026",
  "claim": "165000",
  "verdict": "Matches",
  "matched": "the number as first published",
  "current": "144,000 jobs",
  "revision": "144,000 jobs on 2026-12-04",
  "page": "https://tickerz.com/x/jobs"
}
```

So 165,000 was the number when it came out, and it has been 144,000 since Dec 4.

This recipe calls a paid API with your key, so CI type-checks it and never runs it. Never commit a key.
