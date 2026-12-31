"""Ask an OpenAI model a question it answers with the Tickerz MCP server, through the Responses API's remote MCP tool.

OpenAI's servers connect to https://tickerz.com/mcp (no key on the Tickerz side). Your own OpenAI key is needed:
set OPENAI_API_KEY. Pick the model with OPENAI_MODEL; the default is the one OpenAI's MCP guide uses as of Dec 2026.

    pip install openai
    python3 cookbook/openai-responses-mcp/ask.py "What is unusual in crypto trading right now?"
"""

from __future__ import annotations

import os
import sys

from openai import OpenAI

QUESTION = " ".join(sys.argv[1:]) or "What did $LAYOFFS print for its newest complete week?"

TICKERZ = {
    "type": "mcp",
    "server_label": "tickerz",
    "server_description": "Tickerz: indexes of people, cities, markets, the planet and the web, signed numbers, and the Virgil score, how far a coin or US stock is from its own normal. Not advice.",
    "server_url": "https://tickerz.com/mcp",
    # Every Tickerz tool reads public data except name_a_number, which sends Tickerz what you write.
    # Leave it out here, so nothing is sent without your say.
    "allowed_tools": [
        "find_index", "list_indices", "get_index", "get_rule", "get_report", "list_feeds", "get_listing_kit",
        "board", "asset", "base_rate", "receipts", "arena", "open_questions", "get_question", "methodology",
    ],
    "require_approval": "never",
}


def main() -> int:
    client = OpenAI()  # reads OPENAI_API_KEY
    response = client.responses.create(
        model=os.environ.get("OPENAI_MODEL", "gpt-6.2-astra"),
        tools=[TICKERZ],
        input=QUESTION,
    )
    for item in response.output:
        if item.type == "mcp_call":
            print(f"[tool] {item.name} {item.arguments}")
    print(response.output_text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
