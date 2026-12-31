# Is this number safe to settle on?

A Chainlink CRE workflow that does not take Tickerz's word for a number. Every node reads the publisher's own file, counts it under the pinned rule, reads the Tickerz signed report, and compares the two. A value comes out of ten nodes only when the count, the signatures, the rule and the settlement state all hold on at least 7 of them. Anything else comes out as a named refusal, with both numbers in it when there are two.

`cre/tickerz-receipt` next door checks the signature and believes the count. This one counts again.

**Status, Dec 31 2026: tested, not deployed.** 143 tests pass, 10 of them for the market template next door, on saved real files and on reports signed with test keys, and the workflow compiles to WASM. This workflow has not run on Chainlink nodes or in the CRE simulator. `cre/tickerz-receipt` passed in the simulator on Dec 24 2026. No contract has been deployed. The contract is not audited.

## Run it

You need [Bun](https://bun.sh) 1.4. With Bun 1.5.0 the SDK's build step stops with an error (`cre/README.md` says which). One command runs every test, with no network and no account:

```
cd cre/tickerz-recount && bun install && bun test
```

```
bun run build       # TypeScript to WASM
bun run typecheck
bun run live        # reads the Survey and the city now, on this computer, and counts
```

## What happens

```
  schedule, or an agent asks {"ticker":"BIGQUAKE","period":"2026-11-01"}
                              |
        +---------------------+---------------------+
      node 1                node 2       ...      node 10       each one, on its own
        |
        |-- GET the Tickerz signed report ----> hash, signature, co-signature, period, rule, final, settleable
        |-- GET the publisher's own file -----> count it with the counter typeshi wrote from the rule
        |-- GET the provisional report -------> when the report is final: is it what the recount key signed?
        |-- compare the two numbers ----------> value, or every reason to refuse
        |
        +---------------------+---------------------+
                              |
              the same answer, byte for byte, from 7 of 10?
                 |                              |
                yes                             no
                 |                              |
         value or refusal                nodes_disagree
                 |                              |
                 +--------------+---------------+
                                |
             RecountConsumer.sol, if the config names one
             value: written once, never over    refusal: kept, with both numbers
```

## The dispute it was built for

$BIGQUAKE counts earthquakes of magnitude 5 or more in a month. For November 2026 the count kept moving, because the US Geological Survey reviews and revises events after they happen:

| When | Count | Where it is kept |
|---|---|---|
| Dec 9 2026 | 161 | the signed report, `fixtures/report-bigquake-2026-11-01.json` |
| Dec 10 2026 | 162 | the public recount, `disputes/051d4f13...json` |
| Dec 23 2026 | 156 | the Survey's list, `fixtures/usgs-2026-11-read-2026-12-23.csv` |

Asked about it, the workflow answers:

```
Do not settle on $BIGQUAKE 2026-11-01: the publisher's file counts to another number now than the signed report
says. Signed report: 161. Counted from the source now: 156. Either the publisher revised its file after the report
or the report was wrong; this check cannot tell which. Also: the report is not final yet; ...
```

It does not pick 161, 156 or an average.

## Three numbers

| | Source | Saved files give | Why |
|---|---|---|---|
| $JOBS, November 2026 | US Bureau of Labor Statistics | **-6000**, safe | 159,209 less 159,215 thousand, the same as the signed, co-signed, final report |
| $PERM, Dec 17 2026 | City of New Orleans permits | refused, `still_provisional` | 13 and 13 agree under the same rule: the signed report names rule `6713a342`, which names our counting rule `e51641f4` and its counter inside. The report is provisional, not settleable and not co-signed |
| $BIGQUAKE, November 2026 | US Geological Survey | refused, `source_differs_from_report` | 161 and 156 |

`bun run live` read the last two again on Dec 23 2026. At 05:32 UTC both gave the same answers. At 06:19 UTC the Survey still gave 156, and the city's file had grown from 13 to 17 permits for Dec 17, so $PERM was refused for that too. The later file is saved as well. $JOBS had no live count: its two signed reports were read live, but the Bureau's public API had used up its daily quota for the address this was built from. The $JOBS file is the Bureau's answer of Dec 13 2026, copied from the public typeshi repository.

**$JOBS will stop passing.** The Bureau revises the prior two months with each release, and the Tickerz report keeps the number as first published. After the next revision this workflow answers `source_differs_from_report`. That is correct for a check that reads the source now, so a market on a revised series has to run it soon after the release.

## The refusals

A node collects every reason. `reason` is the first in this order and `also` lists the rest.

| Name | Meaning |
|---|---|
| `not_pinned` | The ticker is not in the config, or the period is not a real one for it. Nothing was read |
| `report_unavailable` | Tickerz did not answer with a readable report |
| `bad_signature` | The hash or signature fails under the pinned key. The number is not shown |
| `wrong_period` | The report is for another ticker or period |
| `wrong_rule` | The report names another rule than the one pinned, or one that neither is nor names the rule counted here |
| `source_unavailable` | The publisher did not answer in 10 seconds with a file the counter can read |
| `period_not_in_source` | The file has no closed count for the period |
| `source_differs_from_report` | The two numbers differ. Both are given |
| `still_provisional` | The report is not final |
| `not_settleable` | The rule is not cleared for settling |
| `not_cosigned` | No pinned recount key signed the report, or the provisional one it names |
| `cosign_unmatched` | The recount key signs the provisional report, and a final report names that one by hash. Here the provisional report could not be read, or it differs from the final one in more than its status, the hash it names and its time |
| `rule_restated` | The counter restates the rule in its own words ($BIGQUAKE). Its count is shown and never settled on |
| `nodes_disagree` | Fewer than 7 of 10 nodes gave the same answer. Both numbers are blank, because there is no agreed pair |

## When does a value come out of ten nodes?

Chainlink's docs say identical aggregation needs a Byzantine quorum of nodes with the exact same value. Its public code sets that at floor((n + f) / 2) + 1. With 10 nodes and at most 3 faulty, that is 7. A real DON may have another size. `don.test.ts` runs the real handler once per node, for every number of odd nodes from 0 to 10, on $JOBS:

| Odd nodes | 0 to 3 | 4 to 6 | 7 to 10 |
|---|---|---|---|
| Lie together, claiming 60000 | -6000 | `nodes_disagree` | **60000** |
| Read after the publisher revised the file | -6000 | `nodes_disagree` | `source_differs_from_report` |
| Publisher too slow for them | -6000 | `nodes_disagree` | `source_unavailable` |
| Never answer | -6000 | `nodes_disagree` | `nodes_disagree` |

- For the answer the nodes agree on, 4 bad nodes can stop it, and it takes 7 that lie together to make a false one.
- **For a number written to the contract, 4 are enough.** Chainlink's forwarder accepts a report with f + 1 signatures from the DON's nodes, which is 4 here. Four nodes acting together can sign any bytes, with no recount and no quorum, and the contract would store that number and never write over it. The workflow's id and owner are inside the signed bytes, so pinning them does not stop this. `contract.test.ts` does it, on Chainlink's own forwarder source.
- No recount fixes either limit. They are the trust left in the DON, whose rule is that at most f nodes, 3 of 10, are faulty.
- When the signed report itself is wrong (60000, signed with test keys), all ten nodes refuse and give both numbers.
- When Tickerz shows five nodes one signed number and five another, neither settles.

**Simulated:** the nodes, their network and the quorum step (`testing/don.ts`). CRE's test runtime and its local simulator run one node. The handler, counters, reports and files are real, except the revised payroll file and the wrong report, which the test makes and says so. On a real DON, nodes that never answer may end the run with an error instead of the default answer.

## Asking from an agent

The HTTP trigger takes `{"ticker": "JOBS", "period": "2026-11-01"}`. Only pinned tickers can be asked for, and no caller can pass an address to read.

A deployed trigger returns only that the run was accepted, not its result. An agent reads the answer from the contract, or from the run's log in the CRE app. Put the callers' EVM addresses in `callers`; an empty list works in simulation only. The limit is one call per 30 seconds.

## The contract

`contracts/RecountConsumer.sol` stores the value, period, rule hash, report hash and recount.

- It takes a report only from one forwarder, one workflow owner and one workflow id. It trusts what that forwarder delivers, so its limit is the 4 signers above. The id is set once, by the deployer, after the workflow is built, because the workflow's config names the contract.
- It never writes over a settled value. A later refusal is kept beside the value.
- `valueOf` reverts with the refusal's name when nothing is settled, so no caller reads a zero by mistake. This is why it is not a Chainlink `AggregatorV3Interface` feed: `latestRoundData` always returns a number and has no place for a refusal.
- The chain selector, the contract's address and the time are inside every report, so a report cannot be replayed elsewhere. One delivered more than an hour after the nodes counted is refused, because the publisher may have revised the number by then.

`contract.test.ts` compiles it with solc 0.8.30 and runs it in an EVM inside the test process, fed the exact bytes the workflow hands to `writeReport`. That is not a chain. Most tests play the forwarder; two put the contract behind Chainlink's `KeystoneForwarder.sol`, compiled from their public source with ten test signers, and check that three signatures are refused and four are taken.

To write to a contract, add this to the config. Do not use Chainlink's MockForwarder with it: that one sends no workflow metadata, so the contract refuses it.

```
"evm": { "chainSelector": "16015286601757825753", "consumer": "0x...", "gasLimit": "900000" }
```

## What this still trusts

- **The publisher.** If the Survey is wrong, ten nodes agree on the wrong number.
- **The publisher's filter.** The city and the Survey filter by date on their servers. The Survey's magnitude and type are checked again row by row. A row the server left out cannot be seen.
- **The counters.** They are the ones typeshi wrote from the rules, imported and not retyped, and each carries the hash of its rule. For $BIGQUAKE the published rule has no typeshi source, so `rules/bigquake-days.shi` restates it by day and `series.ts` adds up the month.
- **Chainlink's nodes,** up to the two limits above: fewer than 7 lying together for the answer, fewer than 4 for the contract.

$PERM asks for one day because the rule's whole file is 656 KB and CRE stops at 250 KB. Read together earlier on Dec 23 2026, the narrow and whole files gave the same count for the two days checked: 13 for Dec 17 and 46 for Nov 2.

## Compared with

| | Who counts | When the source and the report differ |
|---|---|---|
| This workflow | Every node, from the publisher's file | Refuses, with both numbers |
| `cre/tickerz-receipt` | Tickerz, then one public recount job. Nodes check signatures | Not seen by the nodes |
| [Pyth](https://docs.pyth.network/price-feeds/core/how-pyth-works) | Permissioned publishers push values; routers take the median | Outliers lose to the median |
| [UMA](https://docs.uma.xyz/protocol-overview/how-does-umas-oracle-work) | A proposer with a bond; anyone may dispute, then token holders vote | Settles as proposed unless someone disputes in time |

## Who did parts of this before

The idea that each node reads and computes for itself is not new. Found on Dec 23 2026:

- [Chainlink Market Engine](https://docs.chain.link/solutions/chainlink-market-engine/overview/trust-and-failure-handling) (page dated Dec 22 2026): every node fetches each provider, and the engine withholds the outcome when providers disagree.
- [Parametrix Finance](https://github.com/serpius-project/parametrix) (repository created Feb 7 2026): each node fetches daily weather and adds it up to months in the workflow, then takes the median. The closest we found to counting on the node.
- [Instruxi disaster relief](https://github.com/instruxi-io/instruxi-disaster-relief) (created Feb 23 2026): a CRE workflow that reads the Survey's catalogue to confirm one earthquake.
- [Witnet](https://docs.witnet.io/intro/about/architecture): chosen nodes fetch and reduce the sources themselves, commit, then reveal.
- [LivingGraph](https://github.com/0xaje/LivingGraph): replays the arithmetic on payroll data on its chain and shows when a revision changed the result.
- [Verity](https://oracle.verity.dev/macro/method): keeps official numbers as first published and as revised, with a receipt over the input rows.

We did not find one that recounts a published official statistic from its source on each node and refuses, with both numbers, when a signed report differs. That is a search result, not proof that nobody has.

## What a confidential version would add

Some records can be counted but not shown: licensed files, or rows about people. Chainlink's Confidential Workflows run a handler inside a secure enclave, so the rows would stay there and only the count, the rule hash and the verdict would come out.

- It is in private beta by invitation.
- It protects data, not code: the docs say the workflow's source and binary are not confidential.
- Trust moves. Inside the enclave the docs rest on hardware attestation, not on ten nodes counting apart. That is a weaker fit for this check when the source is public, so public sources should stay as they are.
- A small count can still give a person away. The rule would need a floor below which it refuses.

There is no simulated handler here. The SDK's public test entry (`@chainlink/cre-sdk/test`, 1.25.0) exports a test runtime for ordinary handlers and none for enclave ones, and the documented enclave simulation goes through the CRE simulator, which this workflow has not run in.

## Files

| File | What it is |
|---|---|
| `series.ts` | The three sources, their addresses and their counters |
| `verdict.ts` | One node's whole decision, as a pure function |
| `workflow.ts`, `main.ts` | The two triggers, consensus and the optional write |
| `onchain.ts`, `contracts/RecountConsumer.sol` | The bytes and the contract |
| `rules/` | The earthquake rule and the counter typeshi wrote from it |
| `fixtures/` | The publishers' answers as they came, with the date read in each name, two signed reports, and the Tickerz answer that holds the provisional $JOBS report |
| `testing/` | The ten nodes, the test signatures, the EVM and Chainlink's forwarder source (MIT, see its `LICENSE`) |

Sources and credit: US Geological Survey and US Bureau of Labor Statistics, both US government data. City of New Orleans, Permits, dataset `rcm3-fn58` on data.nola.gov.

## Docs checked, Dec 23 2026

The date in brackets is when the page says it was last updated, not when it first came out.

- CRE [service quotas](https://docs.chain.link/cre/service-quotas) (Dec 11 2026): 250 KB per HTTP answer, 15 HTTP calls per run, 10 second timeout, 25 KB per consensus observation, 50 KB per EVM report, one HTTP trigger call per 30 seconds. This workflow makes at most 3 HTTP calls per node.
- CRE [HTTP client](https://docs.chain.link/cre/reference/sdk/http-client-ts) (Jul 6 2026), [consensus](https://docs.chain.link/cre/concepts/consensus-computing) (Nov 4 2025), [TypeScript runtime](https://docs.chain.link/cre/concepts/typescript-wasm-runtime) (QuickJS, no `node:crypto`) (Nov 16 2026), [consumer contracts](https://docs.chain.link/cre/guides/workflow/using-evm-client/onchain-write/building-consumer-contracts) (May 8 2026) and the [HTTP trigger](https://docs.chain.link/cre/guides/workflow/using-triggers/http-trigger/overview-ts) (Jul 5 2026).
- [Confidential Workflows](https://docs.chain.link/cre/concepts/confidential-workflows) (Jul 28 2026).
- [Chainlink Market Engine](https://docs.chain.link/solutions/chainlink-market-engine) (Dec 22 2026), the core of Chainlink for Prediction Markets. It accepts a single official source only after a review.
- [Chainlink for Agents](https://chain.link/agents) (no date). Its public catalog had no workflow like this one.
- [Data Feeds API](https://docs.chain.link/data-feeds/api-reference) (Dec 22 2026).
- [Changelog](https://docs.chain.link/changelog): CRE CLI 1.43.0 on Dec 11 2026.
- The f + 1 signatures: `report()` in [KeystoneForwarder.sol](https://github.com/smartcontractkit/chainlink-evm/blob/b6427ea1f4847d640abdf24dbd6c6f01d7799d59/contracts/cre/src/v1/KeystoneForwarder.sol), the version the consumer contract page links to.
- The quorum formula: `pkg/aggregation/quorum.go` in smartcontractkit/chainlink-common v0.12.2.
