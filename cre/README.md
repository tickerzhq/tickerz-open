# Resolve a market on a Tickerz index with Chainlink CRE

A Chainlink Runtime Environment (CRE) workflow that reads one Tickerz signed report, checks its hash and Ed25519 signatures against keys the market pins, and returns the reading only when every check passes. Each node in the DON does the check on its own, and the nodes must return the same reading. It writes nothing onchain.

These nodes check the signature and believe the count. [`tickerz-recount`](tickerz-recount/README.md) is a second workflow in which every node counts the publisher's own file itself, and refuses, with both numbers, when the count and the signed report differ.

[`official-number-market`](official-number-market/official-number-market-ts/README.md) is a starter template in Chainlink's own layout: it takes a signed number all the way to a market contract that resolves once.

The example market: $JOBS (US nonfarm payrolls, first release) for the period 2026-11-01. It is one of 5 indexes the `rules` block of https://tickerz.com/.well-known/tickerz-signer.json marked `settleable` on Dec 14 2026. The others were $LAYOFFS, $UNEMP, $CPI and $CORECPI.

## Files

| File | What it is |
|---|---|
| `tickerz-receipt/receipt.ts` | The check. Pure TypeScript with `@noble/curves` and `@noble/hashes`, because CRE runs workflows as WASM under QuickJS, which has no `node:crypto` |
| `tickerz-receipt/workflow.ts` | Cron trigger, one HTTPS GET per node, identical consensus |
| `tickerz-receipt/main.ts` | The CRE entry point |
| `tickerz-receipt/config.staging.json` | What the market pins: ticker, period, rule hash, publisher key, recount keys |
| `tickerz-receipt/workflow.test.ts` | The handler in the CRE test runtime, with HTTP mocked by the real report |
| `project.yaml`, `tickerz-receipt/workflow.yaml` | CRE project and workflow settings, staging only |
| `OTHER-ORACLES.md` | The same market through Pyth or UMA |

## What the check refuses

1. A report whose `sha256(canonical JSON)` is not its `hash`. Canonical JSON: keys sorted at every depth, no whitespace, integers only.
2. A signature that is not the pinned publisher key's Ed25519 signature over `tickerz-report-v1:` and the 32 hash bytes.
3. With `requireCosign`, a report no pinned recount key co-signed. The co-signature covers `tickerz-cosign-v1:` and the provisional report's hash, which a final report names in `finalizes`. The provisional report is written again from the final one and `provisional_at`, and must have that hash, so a co-signature of another number is refused.
4. Another ticker, another period, another rule hash, a status other than `final`, or `settleable` not true.

The keys come from the config, not from tickerz.com at run time. A changed server cannot change the answer; it can only stop one. The `checked` block in the API response is Tickerz's own claim and the workflow ignores it.

## Run it

You need Bun 1.4. With Bun 1.5.0 the tests pass, but `cre-compile` in `@chainlink/cre-sdk` 1.25.0 stops with "Refusing to overwrite input file", so the build and the simulator fail. From this folder:

```
cd cre/tickerz-receipt
bun install          # also runs cre-setup, which fetches the Javy compiler and checks its sha256
bun test             # 6 tests in the CRE test runtime, no network
bun run build        # TypeScript to WASM with the SDK's cre-compile
```

The repo's own suite checks `receipt.ts` too: `node --import tsx test/cre.test.ts`.

To run it in the CRE simulator, which makes the real HTTPS call, you need the CRE CLI and a CRE account (`cre login`):

```
cd cre
cre workflow simulate tickerz-receipt --target staging-settings --non-interactive --trigger-index 0
```

Status on Dec 24 2026: the simulator run passes (CRE CLI 1.43.0, Bun 1.4.5, `@chainlink/cre-sdk` 1.25.0). It made the real HTTPS call to tickerz.com and returned the same reading as the saved report. Nothing is deployed, and the account has no deploy access. Its output, run Dec 24 2026:

```
✓ Workflow compiled
[SIMULATION] Running trigger trigger=cron-trigger@1.0.0
[USER LOG] verified $JOBS 2026-11-01: -6000 (decimals 0) jobs, report fb86980b13c1bb018c26ce6765eb8ad5579870aeb83b7712bb4517aa743d6535
✓ Workflow Simulation Result:
```

The test output below is from Dec 14 2026.

```
bun test v1.4.4
 6 pass
 0 fail
 9 expect() calls
```

The reading the handler returns for the saved report:

```
{"ticker":"JOBS","period":"2026-11-01","value":"-6000","decimals":"0","unit":"jobs",
 "ruleHash":"fa58c024b1fe9b6d85f9784ebbed8c4574c203a4940306369de01a56e54038b3",
 "reportHash":"fb86980b13c1bb018c26ce6765eb8ad5579870aeb83b7712bb4517aa743d6535",
 "publisher":"HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE",
 "cosigner":"7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3"}
```

## For a venue on Chainlink for Prediction Markets

Chainlink for Prediction Markets (launched Dec 10 2026) runs its Market Engine on CRE and is operated by Chainlink Labs. Its docs say a venue asks Chainlink Labs for coverage through https://chain.link/contact, and that a single source is accepted by exception when it is the official origin, for example government economic data, after review. A third party cannot add a source to Market Engine by itself. So there are two routes.

**Route 1, your own CRE workflow (works today).**

1. Pick a settleable index. Read the list, do not copy it: `npx tsx cookbook/which-tickers-can-list/which-can-list.ts`.
2. Read its rule: `GET https://tickerz.com/api/v1/indices/{ticker}/rule`, and its listing kit at `.../listing.json` where it has one ($JOBS had none on Dec 14 2026). Put the rule hash, the period and the strike in the market text.
3. Copy `tickerz-receipt/` and set the config: ticker, period, `ruleHash`, and the publisher and recount keys from `tickerz-signer.json`. Check them against the Solana names it lists (`oracle.tickerzhq.sns`, `recount.tickerzhq.sns`).
4. To put the reading onchain, ABI-encode it in `onTrigger`, call `runtime.report()` with the `evm` encoder, and `EVMClient.writeReport()` to your market contract. The contract implements `IReceiver.onReport` (Chainlink's `ReceiverTemplate.sol`), accepts calls only from the KeystoneForwarder, and pins your workflow ID and owner.
5. Settle from `value` and `decimals`. `value` is a scaled integer in a string, so `-6000` with `decimals` 0 is minus 6,000 jobs.
6. If the report is not final by the settle time, the workflow fails and returns nothing. The market text must say what happens then; a listing kit's fallback rule is one way to write it.

**Route 2, Market Engine.** Ask Chainlink Labs to add Tickerz as a source for the market, and point them to this workflow, https://tickerz.com/spec and `npm run recount`. Whether Market Engine accepts a signed republisher of an official series is not known yet.

Showing a number is free; settling real money on it is licensed: https://tickerz.com/pricing. Tickerz publishes the number and never runs the market.

## Docs checked

Dec 14 2026, through Context7 (`/llmstxt/chain_link_cre_ts_llms-full_txt`) and docs.chain.link, which shows no page dates: CRE TypeScript runtime (QuickJS, no `node:crypto`), HTTP client with `runInNodeMode` and `consensusIdenticalAggregation`, project and workflow YAML, `cre workflow simulate` (needs login), the `@chainlink/cre-sdk/test` runtime, EVM `writeReport` and consumer contracts, the Market Engine overview and supported markets pages. Blog post: https://chain.link/blog/introducing-chainlink-for-prediction-markets (Dec 10 2026).
