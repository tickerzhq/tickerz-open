# Official Number Market

Was US unemployment above 4.0% in October 2026? This template resolves that kind of market from the government's number as it was first published.

Official statistics change after they come out. The US Bureau of Labor Statistics revises each month's jobs number [twice in the next two months](https://www.bls.gov/web/empsit/cesfaq.htm), and again once a year. A workflow that reads the Bureau's website later can read a different number and pay the other side. This one reads a signed copy of the first number.

The numbers come from [Tickerz](https://tickerz.com), which wrote this template. Reading them needs no account or API key.

**This is an example. It is not audited or deployed, and the contract holds no money.**

## Run it

You need [Bun](https://bun.sh) 1.4, the [CRE CLI](https://docs.chain.link/cre) and a CRE account. With Bun 1.5.0, the compiler in `@chainlink/cre-sdk` 1.25.0 stops with "Refusing to overwrite input file". You do not need a contract for the first run.

```bash
cre login
cd market-resolution && bun install && cd ..
cre workflow simulate market-resolution --target staging-settings
```

If the CLI asks for `CRE_ETH_PRIVATE_KEY`, put an unfunded test key in `.env` beside `project.yaml`.

Unemployment was first published as 4.1%, so the answer is yes. The log line should read:

```
$UNEMP 2026-10-01 above 4.0? yes. Signed number 41 (decimals 1), report 7955005338e465a34a065b1e8c448d70e7aaceeabef6da0957d6d29b25e629f8
```

Run the tests (no network):

```bash
cd market-resolution && bun test
```

## How it works

Tickerz signs each number as a report. A second Tickerz key, the recount key, signs it after public code has counted it again from the source.

```
Every 30 minutes
  1. Ask the contract: can this market be resolved now?       no: stop
  2. Every node reads one response from Tickerz, and checks
       the report's hash and the publisher's signature
       the recount key's signature on the same report
       the statistic, the period, the counting rule, and that the report is final
       that a day and five minutes have passed since the report's signed time
     then works out yes or no itself
  3. The nodes must return the same result, byte for byte      no: stop
  4. Write the number to OfficialNumberMarket.sol, which
     works out yes or no again and stores it once
```

The response also says when a market should wait: the number is on hold, was corrected, or its day for corrections is not over. The workflow obeys, and the log names the reason. For a number made final from January 1, 2027, that day starts when the recount key signs. For an earlier one, it starts when the final report is signed.

## Change the market

Edit `market` in `market-resolution/config.staging.json`.

| Field | What it is |
|---|---|
| `id` | The market's number in the contract. The first one is `"0"` |
| `ticker` | Tickerz's code for the statistic. `UNEMP` is US unemployment, `JOBS` is US jobs added |
| `period` | The period's date as Tickerz writes it. A month is its first day, such as `2026-10-01`. Any other date never resolves, nor does one before `settlement.first_period` in the number's rule |
| `ruleHash` | The counting rule: `rule.hash` at the address below |
| `above` | Yes when the number is above this. Equal is no |
| `decimals` | How many decimals the number has: `decimals` at the address below |

```
https://tickerz.com/api/indices/unemp/build
```

Put any code in place of `unemp`. A market can use the number when `settlement.eligible` is true.

The two keys in the config are listed at https://tickerz.com/.well-known/tickerz-signer.json. They are pinned so the server cannot swap them.

## Write the result onchain

1. From `contracts/evm`, deploy `src/OfficialNumberMarket.sol` with [Foundry](https://getfoundry.sh). For simulation on Ethereum Sepolia the forwarder is the mock one below. The [forwarder directory](https://docs.chain.link/cre/guides/workflow/using-evm-client/forwarder-directory) has the others.

```bash
forge create src/OfficialNumberMarket.sol:OfficialNumberMarket --broadcast \
  --private-key $PRIVATE_KEY --rpc-url https://ethereum-sepolia-rpc.publicnode.com \
  --constructor-args 0x15fC6ae953E024d975e77382eEeC56A9101f9F88
```

2. Call `createMarket` with the same terms as the config:

| Argument | Example | Note |
|---|---|---|
| `question` | `Was US unemployment above 4.0% in October 2026?` | Text for people. Nothing reads it |
| `ticker`, `period` | `UNEMP`, `2026-10-01` | As in the config |
| `ruleHash` | `0x4b17d1f2...` | The config's value with `0x` in front |
| `above` | `40` | A whole number: 4.0 with one decimal |
| `decimals` | `1` | As in the config |
| `notBefore` | `1794096000` | Unix seconds: November 8, 2026, already past. Nothing resolves earlier |

3. Add the contract to the config, beside `market`:

```json
"evm": {
  "chainSelectorName": "ethereum-testnet-sepolia",
  "marketAddress": "0xYOUR_CONTRACT",
  "gasLimit": "500000"
}
```

4. Wait until the block with your market is final, about 15 minutes on Sepolia. The workflow reads the last final block and says the market cannot be resolved before then.
5. Put a funded test key in `.env` as `CRE_ETH_PRIVATE_KEY`, then run `cre workflow simulate market-resolution --target staging-settings --broadcast`.

The mock forwarder is for simulation only. It checks nobody, so anyone can resolve a market that uses it.

## Deploy it

These steps use Chainlink's [private registry](https://docs.chain.link/cre/guides/operations/deploying-to-private-registry-ts), which needs no wallet and no gas for the workflow itself. It is in beta: it needs CLI 1.15.0 or later, and Chainlink turns it on for your organization.

1. Ask for deploy access with `cre account access`. Then run `cre registry list`: it must show a registry of type `off-chain`. If it does not, ask Chainlink to turn it on.
2. Copy your organization address from the CRE website. It is the owner of every workflow your organization puts in the private registry.
3. Deploy the contract again with the chain's real forwarder from the directory above.
4. Call `setExpectedAuthor` on it with your organization address, before you create a market. Without it, any workflow on Chainlink can resolve your markets. With it, any workflow of your organization can.
5. Call `createMarket`.
6. Back in `official-number-market-ts`, copy the config to `config.production.json`, with the new contract and market.
7. In `workflow.yaml`, copy `staging-settings` to `production-settings`. Change the name and the config path, and add `deployment-registry: "private"` under `user-workflow`. In `project.yaml`, add `production-settings` with your chain and its RPC address.
8. Run `cre workflow deploy market-resolution --target production-settings`. The owner address it prints must be the one you set in step 4.

Each market needs its own config and its own workflow name. A second deploy under the same name replaces the first, and that market would stay open. The private registry takes [3 workflows per organization](https://docs.chain.link/cre/service-quotas) unless Chainlink raises it, so 3 open markets. Leave `setExpectedWorkflowId` and `setExpectedWorkflowName` unset when the contract holds more than one market: each accepts one workflow, and the other markets would be stuck.

## Before you use it for real

- **Say what happens if the number never comes.** This contract leaves the market open. Yours needs a rule and a date for refunds.
- **You trust Tickerz.** It holds both signing keys, so it could sign a wrong number. Anyone can repeat the recount and catch that, but no outside company signs it. You also trust its server to report holds and corrections, and when the recount key signed. If it kept a correction quiet, the workflow would use the number as first signed.
- **The contract trusts Chainlink.** It takes the number the forwarder delivers and does not check the Tickerz signatures itself.
- **The contract's owner can change the forwarder and who may resolve.** Use a multisig. If you give up ownership, no new market can be opened.
- **The code is MIT. Settling real money on a Tickerz number needs a license:** https://tickerz.com/pricing.

## Files

| File | What it does |
|---|---|
| `market-resolution/workflow.ts` | The workflow |
| `market-resolution/receipt.ts` | Checks a signed report |
| `market-resolution/workflow.test.ts` | Tests on a real saved response |
| `contracts/evm/src/OfficialNumberMarket.sol` | The market |
| `contracts/evm/src/ReceiverTemplate.sol` | Chainlink's receiver, with one line changed |

The receiver comes from Chainlink's Sports Resolution template. The original requires exactly 62 bytes of metadata. The live forwarder [sends 64](https://docs.chain.link/cre/guides/workflow/using-evm-client/onchain-write/building-consumer-contracts), so once a workflow id, owner or name is set, the original refuses every report. This one accepts 62 or more.
