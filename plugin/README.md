# Tickerz for Claude

Verifiable reality for markets and AI, inside Claude. Ask for a number and Claude answers from the record: the value, the period, the source, the rule that counted it, and the signed report where one exists. Ask for New York City shelter occupancy or the US jobs figure as originally published. Paste a draft to check its World Bank and US jobs numbers, and see what was revised after it was published.

- **MCP server:** `https://tickerz.com/mcp` (Streamable HTTP, no Tickerz key or account). See the [current tool list](https://tickerz.com/connect).
- **Skills:** six, all plain text:
  - `tickerz-index`: which tool answers which question, how to check a draft, a past day or a revision, and how to state a number.
  - `verify-a-tickerz-number`: the signed report, the recount and the day's Bitcoin proof.
  - `list-a-market-on-tickerz`: rules, settlement rights, listing kits and the number a market settles on.
  - `unusual-trading-terminal`: the Virgil score (how far a coin or US stock is from its own normal), base rates and receipts. Not advice.
  - `forecast-the-next-print`: the forecast engine's range (display only) and the open Arena questions.
  - `request-a-new-number`: send a request for a new index with `name_a_number`.

## Install in Claude Code

```
/plugin install tickerz --marketplace tickerzhq/tickerz-open
```

## The indexes

Browse the [current indexes](https://tickerz.com/x). `find_index` searches for an index from a plain question. See the [methodology](https://tickerz.com/methodology) for how readings are counted and scored.

The server gives the Terminal's Virgil score, 0 to 100, for coins and US stocks: how far each is from its own normal. It also provides Tickerz research.

## What it connects to and sends

The plugin adds one remote server, `https://tickerz.com/mcp`, and six text skills. It has no scripts, hooks or packages, installs nothing and changes nothing on your machine.

- When Claude calls a Tickerz tool, the tool's arguments go to tickerz.com over HTTPS. No tool asks for a key or a password.
- `check_draft` sends the text of a draft you ask Claude to check. Tickerz does not store or log it.
- To count usage, Tickerz sends its analytics provider, PostHog, the tool, your client's name, whether the call worked, and the ticker, date or category it was about. It never sends the words of a question, a claim, a request or a draft.

## What Claude can do in your name

One tool on the server writes: `name_a_number`.

- `name_a_number` sends Tickerz a request to count a new number, and Tickerz stores it: what to count and, if you give them, a source link and a ticker. Tickerz does not publish the text of the request. It posts its own answer on a public page. The skills tell Claude to get your consent before it sends one.
- `trading_floor` is a forecasting game with simulated money. It sends the ranges you play to Tickerz, which scores them and returns the result.

The server has no tool that deletes, pays, places an order or changes anyone's access.

## Privacy

The [Tickerz privacy policy](https://tickerz.com/privacy) covers all of the above.

The code and text here are MIT licensed. The Tickerz name and mark, used as the plugin's icon, are not covered by that licence.
