# Tickerz for Claude

Verifiable reality for markets and AI, inside Claude. Ask for a number and Claude answers from the record: the value, the period, the source, the rule that counted it, and the signed report where one exists. Ask for New York City shelter occupancy or the US jobs figure as originally published. Paste a draft to check its World Bank and US jobs numbers, and see what was revised after it was published.

- **MCP server:** `https://tickerz.com/mcp` (Streamable HTTP, no Tickerz key or account). See the [current tool list](https://tickerz.com/connect).
- **Skills:** six, all plain text:
  - `tickerz-index`: which tool answers which question, how to check a draft, a past day or a revision, and how to state a number.
  - `verify-a-tickerz-number`: the signed report, the recount and the day's Bitcoin proof.
  - `list-a-market-on-tickerz`: rules, settlement rights, listing kits and the number a market settles on.
  - `unusual-trading-terminal`: the unusual trading score, base rates and receipts. Not advice.
  - `forecast-the-next-print`: the forecast engine's range (display only) and the open Arena questions.
  - `request-a-new-number`: send a request for a new index with `name_a_number`.

## Install in Claude Code

```
/plugin install tickerz --marketplace tickerzhq/tickerz-open
```

## The indexes

Browse the [current indexes](https://tickerz.com/x). `find_index` searches for an index from a plain question. See the [methodology](https://tickerz.com/methodology) for how readings are counted and scored.

The Terminal's unusual trading scores compare current activity with each asset's trading history for crypto and US stocks. The server also provides Tickerz research.

## What it connects to and sends

The plugin adds one remote server, `https://tickerz.com/mcp`, and six text skills. It has no scripts, hooks or packages, installs nothing and changes nothing on your machine.

- When Claude calls a Tickerz tool, the tool's arguments go to tickerz.com over HTTPS. No tool asks for a key or a password.
- `check_draft` sends the text of a draft you ask Claude to check. Tickerz does not store or log it.
- To count usage, Tickerz sends its analytics provider, PostHog, the tool, your client's name, whether the call worked, and the ticker, date or category it was about. It never sends the words of a question, a claim, a request or a draft.

## What Claude can do in your name

One tool on the server sends something to Tickerz for a person to act on. Every other tool only reads and answers.

- `name_a_number` sends Tickerz a request to count a new number: what to count and, if you give them, a source link and a ticker. Your words are never published. Tickerz posts its own answer on a public page. The skills tell Claude to get your consent first.
- `trading_floor` is a forecasting game with simulated money. The ranges you play are scored and returned, and nothing is stored.

No tool publishes, posts, deletes, pays, buys, sells, places an order or changes anyone's access.

## Privacy

The [Tickerz privacy policy](https://tickerz.com/privacy) covers all of the above.

The code and text here are MIT licensed. The Tickerz name and mark, used as the plugin's icon, are not covered by that licence.
