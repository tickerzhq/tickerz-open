# Tickerz for Claude

Verifiable reality for markets and AI, inside Claude. Ask for a number and Claude answers from the record: the value, the period, the source, the rule that counted it, and the signed report where one exists. Ask for New York City shelter occupancy or the US jobs figure as originally published. Paste a draft to check its World Bank and US jobs numbers, and see what was revised after it was published.

- **MCP server:** `https://tickerz.com/mcp` (Streamable HTTP, no Tickerz key or account). See the [current tool list](https://tickerz.com/connect).
- **Skills:** six, written once in [`skills/`](https://github.com/tickerzhq/tickerz-open/tree/main/skills) at the repo root and copied here by `npx tsx scripts/sync-plugin-skills.ts`:
  - `tickerz-index`: which tool answers which question, how to check a draft, a past day or a revision, and how to state a number.
  - `verify-a-tickerz-number`: the signed report, the recount, the day's Bitcoin proof and the EAS attestation on Base.
  - `list-a-market-on-tickerz`: rules, settlement rights, listing kits and the number a market settles on.
  - `unusual-trading-terminal`: the unusual trading score, base rates and receipts. Not advice.
  - `forecast-the-next-print`: the forecast engine's range (display only) and the Arena (points only).
  - `request-a-new-number`: send a request for a new index with `name_a_number`.

The same skills install into other agents with `npx skills add tickerzhq/tickerz-open`.

## Install in Claude Code

```
/plugin install tickerz --marketplace tickerzhq/tickerz-open
```

Or add only the server: `claude mcp add --transport http tickerz https://tickerz.com/mcp`.

## The indexes

Browse the [current indexes](https://tickerz.com/x). `find_index` searches for an index from a plain question. See the [methodology](https://tickerz.com/methodology) for how readings are counted and scored. This repository contains the public recounts.

The Terminal's unusual trading scores compare current activity with each asset's trading history for crypto and US stocks. The server also provides Tickerz research.

## What it connects to and sends

The plugin adds the remote Tickerz MCP server and six text skills. When Claude calls a Tickerz tool, it sends the tool's arguments over HTTPS. `check_draft` sends the draft's text, which Tickerz does not store or log. `name_a_number` sends a request for a new index. `submit_forecast` sends your Arena forecast under the handle you choose.

## Privacy

See the [Tickerz privacy policy](https://tickerz.com/privacy) for MCP call logging, new index requests and forecasts.

The code and text here are MIT licensed. The Tickerz name and mark, used as the plugin's icon, are not covered by that licence.
