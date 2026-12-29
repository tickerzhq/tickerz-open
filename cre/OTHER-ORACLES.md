# The same market through Pyth or UMA

Checked Dec 14 2026, and the Pyth part again Dec 29 2026, against each project's current docs. Pyth and Chainlink pages show no dates; UMA's show relative dates only, given here as written. What a source does not say is marked "not confirmed".

## Pyth

What the docs say:

- Pyth Pro (formerly Lazer) is permissioned. Publishers push updates over an authenticated WebSocket with per-feed permissions, and the relayer "validates publisher API keys and optional Ed25519 signatures". https://docs.pyth.network/pro/how-lazer-works
- Pyth Core takes its prices from Pro. The same page says this started Aug 26 2026.
- `pyth-agent`, the open publishing tool, says "only permissioned publishers can publish data to the network." https://github.com/pyth-network/pyth-agent
- A new publisher starts at the Data Marketplace "Publish Data" form, which is a contact form. https://www.pyth.network/marketplace
- Pyth announced US economic feeds, including Nonfarm Payrolls, Unemployment and CPI, on Sep 4 2025. None of them was in the feed lists of Pyth Core (https://hermes.pyth.network/v2/price_feeds, 2,070 feeds) or Pyth Pro (4,138 feeds) read Dec 29 2026. https://www.pyth.network/blog/a-new-wave-of-economic-data-is-now-onchain
- Its prediction markets page offers feeds "for pricing, risk, and market resolution" and points to a contact form. https://www.pyth.network/prediction-markets

What it means for Tickerz: `evm/` answers Pyth's price calls with no sign up, from Tickerz's own contract. It is not deployed yet, has its own feed ids and leaves out Pyth's averages. To be in Pyth's own network, Tickerz would have to be a permissioned publisher. Its Ed25519 key fits the optional signature Pro checks. The terms are set by contract with Pyth and Douro Labs (not confirmed; no public page states them). With no payrolls or CPI feed there on Dec 29 2026, Tickerz numbers would fill a gap.

Steps: submit the "Publish Data" form, agree terms, get credentials and feed permissions, push each final report's value with its Ed25519 signature, and the venue settles on the Pyth value at release.

## UMA

What the docs say:

- Optimistic Oracle V3: `assertTruth(claim, asserter, callbackRecipient, escalationManager, liveness, currency, bond, identifier, domainId)`. The claim is a plain text string. After the liveness window with no dispute, `settleAssertion` calls back `assertionResolvedCallback(id, true)`. A dispute goes to UMA's DVM vote. https://docs.uma.xyz/developers/optimistic-oracle-v3/data-asserter ("Last updated 1 year ago")
- Use the `ASSERT_TRUTH2` identifier. `ASSERT_TRUTH` was retired Dec 15 2025 and `assertTruthWithDefaults` now reverts, so the prediction market tutorial needs that change. https://docs.uma.xyz/developers/optimistic-oracle-v3/assert_truth-deprecation ("5 months ago")
- Polymarket's docs, modified Dec 3 2026, list two resolution sources: UMA for prediction markets and Chainlink for up or down markets. A UMA proposal there has a typical bond of 750 pUSD and a 2 hour challenge window. https://docs.polymarket.com/concepts/resolution

What it means for Tickerz: UMA needs nothing from Tickerz. A venue writes the check into the market text, and anyone can assert the result and anyone can dispute it by running the check. Example claim for the $JOBS market:

```
Tickerz report JOBS period 2026-11-01, served at https://tickerz.com/api/v1/indices/jobs/report?period=2026-11-01,
has hash fb86980b13c1bb018c26ce6765eb8ad5579870aeb83b7712bb4517aa743d6535, a valid Ed25519 signature by
HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE over ascii("tickerz-report-v1:") + hash, rule hash
fa58c024b1fe9b6d85f9784ebbed8c4574c203a4940306369de01a56e54038b3, status final, and value -6000.
Check: npx tsx cookbook/check-a-signed-report/check-report.ts JOBS 2026-11-01
```

Steps: deploy a market contract that calls `assertTruth` with `ASSERT_TRUTH2`, a whitelisted bond token and a liveness window; put the report URL, key, rule hash and check command in the market text; a proposer asserts after the release; with no dispute the market settles at the end of the window.

## Which route fits

| | Who checks the signature | Needs Tickerz to sign up | Time to settle |
|---|---|---|---|
| Own contracts (`../evm`, not deployed yet) | The contract, on both keys | No, but settling a market takes a Tickerz license | Two transactions once the number is final and recounted |
| Own CRE workflow (`README.md`) | Every node in the DON, in code | No | One workflow run |
| Chainlink Market Engine | Chainlink Labs, if it accepts the source | Yes, a source review | Set by Chainlink Labs |
| Pyth | The Pyth relayer, on the publisher's key | Yes, a publisher contract | At each push |
| UMA | Anyone who disputes, off chain | No | The liveness window, longer if disputed |
