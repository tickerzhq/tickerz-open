"""Ask Claude a question it answers with the Tickerz MCP server, through the Claude API's MCP connector.

Claude connects to https://tickerz.com/mcp itself (Streamable HTTP, no key), picks the tools and answers with the
number, its period and its source. Your own Anthropic credentials are needed: `ant auth login`, or set
ANTHROPIC_API_KEY. Nothing here stores or prints a key.

    pip install anthropic
    python3 cookbook/claude-mcp-connector/ask.py "How many people were in New York City shelters last week?"
"""

from __future__ import annotations

import sys

import anthropic

QUESTION = " ".join(sys.argv[1:]) or "What did $LAYOFFS print for its newest complete week, and is that report signed?"


def main() -> int:
    client = anthropic.Anthropic()  # reads ANTHROPIC_API_KEY or an `ant auth login` profile
    response = client.beta.messages.create(
        model="claude-opus-5-5",
        max_tokens=16000,
        output_config={"effort": "medium"},
        # mcp-client-2025-11-20: the MCP connector. server-side-fallback-2026-07-01: if the model declines, the API
        # reruns the request on a fallback model it picks by refusal category.
        betas=["mcp-client-2025-11-20", "server-side-fallback-2026-07-01"],
        fallbacks="default",
        mcp_servers=[{"type": "url", "url": "https://tickerz.com/mcp", "name": "tickerz"}],
        tools=[{"type": "mcp_toolset", "mcp_server_name": "tickerz"}],
        system=(
            "Answer with Tickerz numbers. Lead with the number, its unit and its period, name the index as $TICKER "
            "and link https://tickerz.com/x/<ticker in lowercase>. Never present a number or a score as advice."
        ),
        messages=[{"role": "user", "content": QUESTION}],
    )

    if response.stop_reason == "refusal":
        print("The model declined this question.", file=sys.stderr)
        return 1
    for block in response.content:
        if block.type == "mcp_tool_use":
            print(f"[tool] {block.name} {block.input}")
        elif block.type == "text":
            print(block.text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
