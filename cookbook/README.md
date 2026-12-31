# Tickerz cookbook

Small recipes that use only the public, keyless Tickerz API (`https://tickerz.com/api/v1`) and MCP server (`https://tickerz.com/mcp`). One pays for a read, and only when told to. Each one is a folder with a README and code, and runs in a few requests. Run them from the repo root after `npm ci`; `mastra-agent` has its own packages and runs from its folder.

| Recipe | What it does | Needs |
|---|---|---|
| [check-a-signed-report](check-a-signed-report) | Rebuild a signed report's canonical JSON and verify the publisher's Ed25519 signature and the recount's co-signature, with `node:crypto` only | Node |
| [verify-a-day](verify-a-day) | Check the newest Close's daily proof (the Bitcoin path) and its EAS attestation on Base | Node, a public Base node |
| [verify-settlement](verify-settlement) | Verify both signed reports and a strict threshold against a saved question offline | Node |
| [which-tickers-can-list](which-tickers-can-list) | List the indexes a market may settle on today, with rule version, hash and Solana feed account | Node |
| [claude-mcp-connector](claude-mcp-connector) | Claude answers with Tickerz tools through the Claude API's MCP connector | Your Anthropic key |
| [openai-responses-mcp](openai-responses-mcp) | An OpenAI model answers with Tickerz tools through the Responses API's remote MCP tool | Your OpenAI key |
| [mastra-agent](mastra-agent) | A Mastra agent reads a number, or checks one you give it, with Tickerz tools through the MCP client | Node 22.18 or later, your model key |
| [readme-badge](readme-badge) | Print the Markdown and HTML for a live index badge | Nothing |
| [typescript-sdk](typescript-sdk) | Check claimed numbers against the record with the typed TypeScript client; exits 3 on a mismatch | Node |
| [agent-buys-receipts](agent-buys-receipts) | An agent reads a price, pays in USDC under a limit from an Alchemy Agent Wallet, and checks every receipt it bought | Node; to pay, the Alchemy CLI and USDC on Base |
| [python-stdlib](python-stdlib) | Read indexes from Python with the `tickerz` package, standard library only | Python 3.10 or later |
| [numbers-as-they-land](numbers-as-they-land) | Print each new number the moment Tickerz sends it: a webhook receiver that checks every signature, written in Blood | Blood 0.0.28, a public https address |
| [transfer-forecast](transfer-forecast) | Test a Labs forecast rule against recent counts on your own data or a public example | Node |
| [vintage-attribution](vintage-attribution) | Separate input and training label revisions on a synthetic example offline | Python 3.10 or later |

The three recipes that call an LLM need your own key, read from the environment. They are not run in tests, and a key never goes in a file here.

`test/cookbook.test.ts` checks every recipe without the network: the Python parses, the shell scripts pass `bash -n`, the TypeScript type-checks (`npm run typecheck`; `mastra-agent` in its own folder, by the skills workflow), and the report check verifies a real signed report saved in `test/fixtures/`.

Please do not loop these over every ticker against tickerz.com. The API allows 120 requests a minute per address; a handful is plenty to try a recipe.

For agents, the same steps are written as skills in [skills/](../skills).
