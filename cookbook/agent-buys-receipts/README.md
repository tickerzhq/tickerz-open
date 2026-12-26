# An agent buys receipts, then checks them

An agent with an [Alchemy Agent Wallet](https://www.alchemy.com/docs/agent-wallets) can pay for a Tickerz read by itself, with no account at Tickerz and no key. This recipe asks for five receipts from the Terminal's record, reads the price, pays only under the limit it was given, and hashes every receipt again to check that it got what it paid for.

```
npx tsx cookbook/agent-buys-receipts/buy.ts
npx tsx cookbook/agent-buys-receipts/buy.ts --buy --max 0.10
```

The first line costs nothing and needs nothing installed. Run on Dec 26 2026, it printed:

```
price: 0.10 USDC on Base, to 0x2D4A1c7e1069aD62d45b7218524cf01f67A68F74
nothing paid
```

The second line spends real USDC. Before it:

1. `npm i -g @alchemy/cli`, then `alchemy wallet connect`. A person approves the session in a browser. The agent never holds the wallet's key, and the session ends on its own date.
2. Send the wallet a little USDC on Base. `alchemy wallet status` prints its address. What you send is the most the agent can lose, so keep it small.

The limit is checked twice: by the script against the price, and by the CLI's own `--max-payment`. Without `--max` nothing is paid. On Dec 26 2026 the CLI read this API's price and found the Base offer payable. The paid step has not been run here with real money.

The check needs no trust in Tickerz: a receipt's `digest_sha256` is the SHA-256 of its `canonical_json`, and [verify-a-day](../verify-a-day) shows how a digest is followed to Bitcoin. Every paid route and its price: https://tickerz.com/.well-known/x402
