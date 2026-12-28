---
name: request-a-new-number
description: Ask Tickerz to publish a number it does not count yet. Use when no existing index or series answers a question, when someone wants a count tracked that no index measures, or when a market needs a number nobody publishes. The published response target is 48 hours.
---

# Request a new number

## First, check it does not exist

Use MCP `number` with `question` in plain words. If an index or a live factory series answers it, cite the answer and its page. For `no_ticker`, check related indexes with MCP `find_index` using `question`. A withheld reading, a missing period or a failed read does not mean a new ticker is needed.

## Then name it

`name_a_number` sends a request to Tickerz, which stores it and does not publish its text. Get explicit consent before sending the proposed count, ticker and source URL. Send only the fields the person approved.

Then use MCP `name_a_number`. Its fields:

- `counts` (required): what should be counted, one line, 3 to 160 characters, e.g. "new Farcaster accounts per day".
- `source_url` (optional): where the number can be read, http or https.
- `ticker` (optional): 2 to 12 letters or digits.

At most 3 a day from one address. Free. What is sent is never shown publicly.

## What happens next

Tickerz checks the source terms. The published target is a ticker or a reason within 48 hours. A successful submission confirms receipt only. Check https://tickerz.com/x for the outcome before claiming a response or a launch.

Tickerz does not make an index about a named or identifiable person, and anything about deaths or violence is shown only, never called or bet on. Say so before sending a request like that.
