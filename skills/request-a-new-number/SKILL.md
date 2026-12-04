---
name: request-a-new-number
description: Ask Tickerz to publish a number it does not count yet. Use when find_index returns nothing for a question, when someone wants a count tracked that no index measures, or when a market needs a number nobody publishes. Tickerz answers within 48 hours with a new ticker or the plain reason it cannot be built.
---

# Request a new number

## First, check it does not exist

MCP `find_index` with the question in plain words (`GET https://tickerz.com/api/v1/indices/search?q=...`). If an index answers it, use that one (skill `tickerz-index`). An empty list means no index measures it.

## Then name it

This tool writes: it sends what you type to Tickerz. Ask the person before you send it, and send only what they agreed to.

- MCP `name_a_number` with:
  - `counts` (required): what should be counted, one line, 3 to 160 characters, e.g. "new Farcaster accounts per day".
  - `source_url` (optional): where the number can be read, http or https.
  - `ticker` (optional): 2 to 12 letters or digits.
- Or `POST https://tickerz.com/api/v1/indices/requests` with JSON `{"counts": "...", "source_url": "..."}`.
- At most 3 a day from one address. Free. What is sent is never shown publicly.

## What happens next

Tickerz reads the source's terms. Within 48 hours the request becomes a ticker (a rule, a source, a script that recounts it and the first reading on record) or a plain reason it cannot be built, posted at https://tickerz.com/x. Tell the person to look there; do not promise it will be built.

Tickerz does not make an index about a named or identifiable person, and anything about deaths or violence is shown only, never called or bet on. Say so before sending a request like that.
