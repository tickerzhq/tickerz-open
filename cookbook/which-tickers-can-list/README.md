# Which tickers a market can be built on

Read, rather than remember, which Tickerz indexes a market may settle on today. The `rules` block of https://tickerz.com/.well-known/tickerz-signer.json carries each index's rule version, rule hash, settlement rights and `settleable`; the `solana` block carries each index's feed account. One request, no key.

```
npm ci
npx tsx cookbook/which-tickers-can-list/which-can-list.ts
npx tsx cookbook/which-tickers-can-list/which-can-list.ts --all
```

Run on Dec 4 2026:

```
5 of 50 indexes a market can be built on (Solana mainnet-beta, program 838cdWMpb2WeAT4stt7rgaBcwEcJh5ziS9P9RKLeTw7o)
  $LAYOFFS    settleable  rule v1 366fbd018f16...  rights clean           feed BLrppU4Y7tN9FBCBfgZ6y4dAFcaKU3mQCgpLG5MX9kQS
  $JOBS       settleable  rule v1 fa58c024b1fe...  rights clean           feed 3AK6NNhPHNiBA59NFWUPCSyssYghtoPBperQx4nXRLD7
  $UNEMP      settleable  rule v1 4b17d1f22013...  rights clean           feed FNCxcTp2LuX7vp9XNuHagocnKAd5U1xzPcxHbqx6joaS
  $CPI        settleable  rule v1 ae4f1facc1c5...  rights clean           feed ATBFWikkVLP5SCf2WeVCLs9Rha8TMhe67QDkGFyznVCG
  $CORECPI    settleable  rule v1 0a4181a3cc2f...  rights clean           feed BrcE3ytKtGLtAg7DunBiNRZ4GtLakHS8XxhCXGsVa8y3
```

The list changes when a rule changes, so run it again rather than copying it. Next steps for a contract author, all keyless:

- The full rule: `GET https://tickerz.com/api/v1/indices/{ticker}/rule` (MCP `get_rule`): source, transform, revision policy, the terms page and the quoted clause.
- A market ready to paste, with strikes, settle time, tie rule and the fallback when a source is late: `GET https://tickerz.com/api/v1/indices/{ticker}/listing.json` (MCP `get_listing_kit`), for the tickers that have a kit.
- Every feed with its status and whether the Solana program is written to yet: MCP `list_feeds`, or https://oracle.tickerz.com.
- The signed report and its check: [check-a-signed-report](../check-a-signed-report).

Showing a number is free; settling real money on it is licensed: https://tickerz.com/pricing. Tickerz publishes the number and never runs the market.
