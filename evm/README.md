# Tickerz numbers in EVM contracts

Contracts that take a number Tickerz signed, check its signatures and hand it to other contracts through calls they already make, `latestRoundData()` or `getPriceNoOlderThan()`. Two of them settle prediction markets.

**Not deployed on any chain yet, and not audited.** `addresses.json` holds the addresses they will have, and an empty list of chains. The tests run the whole path in an EVM on your machine. `simulate.ts` runs it against a real chain's latest state and sends nothing.

These are Tickerz's own contracts. They are not Chainlink or Pyth feeds, and neither company runs, lists or endorses them.

## How it works

1. Tickerz signs each number with Ed25519. When the public recount in this repo counts the same number, it signs too, and signs again once the number is final. The contracts ask for that last signature, `final_cosignature` in the signed report. It is over the final report's own hash, so it says which final report is the real one.
2. Anyone sends the signed text and its signatures to `TickerzNumbers`. It checks them against two keys fixed in its code and keeps the number. A number without the recount's signature is kept too, and marked so: `recountedAt` is 0.
3. Any contract reads it.

There is no owner, admin, fee or upgrade. Tickerz cannot stop a number from being carried, and nobody can write one that was not signed. A key that leaks cannot be replaced here: new contracts would be deployed with a new key.

### If the publisher's key leaks

Without the recount's key, a thief cannot make a number count as recounted, not even by signing a second final report for a number the recount did sign. They also cannot keep a recounted number out:

- A period takes one recounted final number, and takes it whatever was carried before it.
- Carrying a number, and answering a market on it, cost the same however many false numbers came first. A test carries 40 of them.
- A report that says it was signed later than now, or before its own period began, is refused.

They can keep out a number the recount has not signed, and Tickerz's own correction of a number: a false one that arrives first takes its place. No market pays on either.

They can still sign a false correction, because the recount does not sign corrections. A market waiting for that number is then void. They can do it from the moment the final number is signed until a day after its recount is carried, so carry the two together as soon as both exist. At any time it silences the feed for recounted numbers until the next period: a feed that stops is safer than one that gives a number its publisher calls wrong. A feed or price reader made for every number, not only recounted ones, would show what the thief signs.

| Contract | What it is |
|---|---|
| `TickerzKeys` | Checks an Ed25519 signature from the publisher's key or the recount's key |
| `TickerzNumbers` | Reads the signed report and keeps every number of every period, in order. A correction sits after the number it corrects, never over it, and can be carried only once that number is here |
| `TickerzFeed` | One number under one rule, with its corrections, through `AggregatorV3Interface` |
| `TickerzPull` | Every number, through the price calls of `IPyth`. Signed reports are the update data, and the update is free. Averages, TWAP and the parse calls revert, `conf` is 0, and the feed ids are Tickerz's own |
| `TickerzResolver` | Resolves yes or no markets made with Gnosis Conditional Tokens |
| `TickerzReporter` | Reports the result of a Polymarket Protocol V2 market, if Polymarket names it as that market's reporter. On Polygon only, so it is not in `addresses.json` |

A number is filed under its ticker and the hash of its counting rule. A contract that names a rule is never handed a number counted another way. The exception is a correction made because the rule was wrong: it is signed under the new rule and filed with the number it corrects, with status 2.

## Read a number

```solidity
(, int256 jobs, uint256 monthStart, uint256 signedAt,) = AggregatorV3Interface(feed).latestRoundData();
require(monthStart == 1793491200, "another month");
```

- `npm run carry -- JOBS` prints the address the feed of recounted numbers will have. It can be deployed once a number of that ticker and rule has been carried with the recount's signature. A feed of every number has another address: `feed(…, false)` in `deploy.ts`.
- `startedAt` is the start of the period the number counts. `updatedAt` is when Tickerz signed it, and can go back when an older period is signed late.
- A monthly count is weeks old by nature. Set the staleness limit by the number's own calendar, not by a price feed's.
- Values can be negative and are scaled by `decimals()`.
- The feed for recounted numbers stops answering when its newest number has been corrected, until the next period under the same rule. `TickerzNumbers.history` holds both, and `numberAt` reads one at a time. When the correction came with a new rule, later periods are filed under that one: read its feed.
- Neither interface carries a unit. Read the rule for it.

## Settle a market

`TickerzResolver` is the oracle address of a Conditional Tokens condition with two outcomes, yes then no. Its question names the number, the period, the threshold and a deadline. Anyone can call `resolve` with the Conditional Tokens contract and the question.

It pays yes or no only on a number that is final, marked settleable by its rule and signed by the recount, that reached the chain with the recount's signature before the deadline. It waits a day after that, so anyone can carry a correction. When the day is over the answer is fixed. Until the deadline, anything else waits. After it, the market is void and pays both sides half: a number that never came or came late, one that is not settleable, has other decimals than the question or was signed before the question's period ended, or one whose correction was carried before the day was over.

It never pays on a correction. A market made after a number was corrected still pays on the number as first made final, so look at `TickerzNumbers.history` before making one.

Carry the final number together with its recount before the deadline. One that was signed but never carried counts as one that never came, and the market is void.

The contract knows only what has been carried. It cannot see a correction nobody brings, a number Tickerz has put on hold, or one it has withdrawn without signing a correction. `GET https://tickerz.com/api/indices/{ticker}/build?period=YYYY-MM-DD&rule=HASH&above=N` answers those, in `decision.state`.

Tickerz publishes the number and never runs a market. Which numbers can settle is on [tickerz.com/methodology](https://tickerz.com/methodology), and settling on one takes the [settlement license](https://tickerz.com/terms/settlement-license).

## Work out an answer yourself

```
npm run -s settle -- reports UNEMP 2026-10-01 > reports.json   # from the repo root: asks tickerz.com for the signed reports
npm run settle -- evm/settle-question.json reports.json         # the answer, with no network
```

`settle.ts` answers the question `TickerzResolver` answers, from the signed reports and the time the recount signed. It checks both signatures and prints yes, no, void or open, the reason, the number it used and the moment from which the answer cannot change. While it waits for corrections, that is the moment the number decides if no correction comes.

The command uses the time each report says it was signed, while the contract uses the time each one reached the chain. The cases in `settle-cases.json` give that time as `at`. So when a number or a correction is carried late, the two can differ. A recount counts from when it was signed: the reports file says it in `recounted_at`, from the recount's public file in [../finals](../finals). For a file with no `recounted_at` the command looks in that folder itself, and stops when the signature has no file there. A date is also only what the signer wrote. The command places a correction dated before its number right after it, so there it always counts as carried in time. On a chain it counts from the moment it arrives.

A report is read only in the one form Tickerz writes: bytes 0x20 to 0x7f only, 3,072 bytes at most, no quote or backslash outside `sources`, no value of -0, no rule hash of zeros, and a time with three digits of thousandths on a day that exists. The Solana program holds a report to the same form. Every report Tickerz had signed by Dec 29 2026, 1,032 of them, is in it, and the longest is 867 bytes.

No program reads what is inside `sources`; it is hashed with the rest. To ask `settle.ts` about a report read from a chain, give its bytes as `text` beside `hash` and `signature`. A test changes 1,500 reports by a few bytes each, and `settle.ts` reads one exactly when the contract does.

`--recount KEY` answers for another recount key than Tickerz's own, as contracts deployed with that key would. Its signatures come from the files [`npm run own-recount`](../own-recount/README.md) wrote, in the folder `--recounts` names. Here a recount does carry a time, the one in its file, which is the word of whoever wrote it: a signature made after the deadline came too late. Name more than one key, and the question pays only when each gives the same answer. `recounts` in the output shows each one. If one is void, or one says yes and another no, it is void.

To ask your own question, copy `settle-question.json`. `rule` is the hash of the counting rule, `rule.hash` in the signed report. `above` is a plain number with at most `decimals` places, and `decimals` has to be the number's own or the question is void. Times are UTC, written as `2026-12-31T00:00:00Z`.

`question_id` is the id the contract gives the same question, so a market can name its question before anything is deployed.

`settle-cases.json` holds questions, signed reports and the right answer to each, for anyone who settles on Tickerz numbers in another language. A test puts every case, reports in odd shapes, and random questions that reach each reason for an answer and most reasons for a refusal through `settle.ts` and through the contract, and fails on the first difference. `ROUNDS=40` tries 40 for each reason. That a paid answer never changes, whatever report comes after it, and that false reports cannot keep a recounted number from paying, are proved in Lean ([../lean/README.md](../lean/README.md#settlement)).

## From the question to the payout

```
npm ci --prefix evm                                                 # from the repo root, once: the Solidity compiler
npm run payout -- question.json                                     # the answer, then the market on Base
npm run payout -- question.json --on polymarket                     # the same yes or no question on Polymarket's Protocol V2
npm run payout -- question.json --on polymarket --lines 600,800,1000 --ladder
npm run payout -- question.json --rehearse=950                      # before the number is out, with one of your own
```

`payout.ts` asks tickerz.com for the signed reports of the question's period, works out the answer with `settle.ts`, and plays the market against a real chain's latest state, without sending anything. It throws if the contract accepts a payout a second before the answer is fixed, or pays any side something else than the answer. `--on` takes base, ethereum, polygon or polymarket.

It counts a recount from the moment it was signed, which the recount's public file gives ([../finals](../finals)). It looks for that file itself, since tickerz.com can show the signature hours later. For an hour after the deadline it calls no number void for want of a recount: one signed just in time may not be public yet. A chain cannot have it sooner. The recount signed the October unemployment rate on Dec 30 2026, 53 days after the date on the report, so a market could pay on it from Dec 31 at 16:52:58 UTC, not from Nov 8. A market pays later still if nobody carries the reports that day.

A chain can only be moved forward, so a question from the past is moved with its reports and its deadline, with the same time between them. `question_id` is the id of the question as you wrote it. The one played has a later deadline, so its id is another.

The command knows only the signed reports. It does not see a [hold](https://tickerz.com/methodology), so read `decision` at `https://tickerz.com/api/indices/{ticker}/build` before you pay anyone.

Until the number is final and recounted, or the deadline has passed, the command says what it waits for and stops. Once the recount has signed it plays the market. While the answer can still change, `played_as` says what the play takes for granted: that no correction comes, or that a question no number can settle any more is void at its deadline. On Polymarket a void question with ranges is not played, since no result there pays each range a share.

`--rehearse` makes a report with your number and signs it with [test keys anyone can read](test/signing.ts), so the contracts it plays against have other addresses than the real ones. It takes the final number and its recount to have come three days after the period ends, and prints that date as `as_if`. Many real ones take longer: check that your deadline leaves room. It says nothing about the number itself.

`formd-question.json` asks about the first week of $FORMD that can settle a market, the one ending January 2, 2027: more than 900 new Form D notices? Change the threshold and the deadline to your own.

## Carry one

```
cd evm && npm ci
npm run deploy             # first: the transactions that deploy the shared contracts
npm run carry -- JOBS      # then: the one that carries the newest $JOBS number, and the one that deploys its feed
npx tsx simulate.ts https://mainnet.base.org   # the whole path on a real chain, nothing sent
npx tsx market.ts https://mainnet.base.org     # a whole market on a real chain, from the stake to the payout, nothing sent
npx tsx polymarket.ts                          # the same on Polymarket's Protocol V2, with ranges; add `ladder` or `yesno 4.0` for the others
```

The first two print transactions for your own wallet. Nothing here holds a key.

The addresses come from the code and the two public keys through the [deterministic deployer](https://github.com/Arachnid/deterministic-deployment-proxy), so they are the same on every chain that has that deployer and runs Cancun code, and anyone can put the contracts there. zkSync works out addresses another way.

A set of contracts holds one recount key, fixed in its code. To have your own set, with your key in place of Tickerz's, name the key. It gets addresses of its own:

```
npm run deploy -- --recount YOUR_KEY
npm run carry -- JOBS --recount YOUR_KEY   # with your signature, from npm run own-recount
```

To demand two keys on a chain, deploy a set for each, and have the market pay only when both resolvers give the same answer.

## What was tested

`npm test` compiles the contracts and runs them in an EVM on your machine, with no network:

- real signed reports from tickerz.com, provisional and final
- all 198 Wycheproof Ed25519 vectors with a 64 byte signature
- 250 generated reports of every shape, read field by field against their JSON, and 700 with one byte changed
- reports in any other form than the one Tickerz writes: escapes, -0, days that do not exist
- the whole path of `simulate.ts`, from the deployer to the number read back, also with a real number under the two live keys, and refused when one character of the recount's signature changes
- the order numbers arrive in, one key without the other, and the recount's signature on a provisional report, which counts for nothing here
- a second final report under the publisher's key, before and after the real one and its correction
- false numbers under the publisher's key alone, which keep no recounted number out and make nothing dearer
- Pyth's own `PythAggregatorV3`, unchanged, reading `TickerzPull`
- markets that resolve yes, no on a tie, and void
- `TickerzReporter` on all five types of Polymarket market, against a small stand-in for their aggregator: exactly one range wins for numbers on, between and outside the lines, only the aggregator gives it a market, and it reports only on the terms it was given
- two sets with two recount keys: each takes its own key's signature and refuses the other's, and the two resolvers read together answer as `npm run settle` does with both keys named
- every question in `settle-cases.json`, and random ones that reach each reason for an answer, against `settle.ts`
- the same questions moved in time as `payout.ts` moves them: the contract refuses a second too soon, then pays what the question paid where it stood

`simulate.ts` ran on four chains on Dec 30 2026, with the US unemployment rate for October 2026 (4.1 percent, signed by Tickerz and by the recount). Each gave the number back through both calls. Nothing was sent.

| Chain | Deploy the shared contracts | Carry one number | Deploy its feed |
|---|---|---|---|
| Base, Ethereum, Arbitrum One, OP Mainnet | 7,369,676 gas | 1,732,800 gas | 640,156 gas |

That is the gas of running the code, the same on all four. The price of gas differs, and three of them also charge for posting the data to Ethereum, which this run leaves out: Arbitrum One as more gas, Base and OP Mainnet as a fee of its own.

`market.ts` ran the same day on Base, Ethereum and Polygon, on a Conditional Tokens contract already deployed there: Gnosis's own on Ethereum, the one Limitless lists on Base, and on Polygon the one Polymarket lists for its first protocol. Polymarket opens new markets on its second, which is `polymarket.ts` below. None of the three has a part in this or has listed a Tickerz market. One wrapped coin was staked on each question, and the clock was moved two days on:

| Question on that number | Before a day | Yes pays | No pays |
|---|---|---|---|
| above 4.0 | refused | 1 | 0 |
| above 4.1, a tie | refused | 0 | 1 |

`resolve` took 100,686 to 127,576 gas. The clock now stops a second before the answer is fixed, then on that second. No test runs `market.ts`, since it needs a live chain; `npm test` puts the same `TickerzResolver` through yes, no on a tie, void and too early on your machine, with a small stand-in for Conditional Tokens.

### Polymarket's Protocol V2

A market on Polymarket's [Protocol V2](https://docs.polymarket.com/migrate/polymarket-v2/overview) takes its result from the reporters it was given. `TickerzReporter` is such a reporter. It is given lines that cut the number into ranges, and the range the number is in wins. A number equal to a line is in the range below it. So one contract does a yes or no market, a market with ranges, and a ladder, which has ranges and a bet above or below each line. It waits for a number, and finds one void, by the same rule as `TickerzResolver`.

`polymarket.ts` ran all three on Dec 30 2026 against their contracts as they are on Polygon, with one reporter, their finalizer and a dispute window of 300 seconds, as most of the markets they opened that day have. The number was 4.1, the US unemployment rate for October 2026. The ranges are those of their market on the rate for December 2026, whose rules say "Any revisions to the data after the first release will not count toward this market's resolution." This reporter never pays on a correction either. On the ladder, one report paid all of these:

| Ranges | 3.8 or less | 3.9 | 4.0 | 4.1 | above 4.1 | none of them |
|---|---|---|---|---|---|---|
| pays | 0 | 0 | 0 | 1 | 0 | 0 |

| Lines | 3.8 | 3.9 | 4.0 | 4.1 |
|---|---|---|---|---|
| above it pays | 1 | 1 | 1 | 0 |
| that or less pays | 0 | 0 | 0 | 1 |

In each run a report before a day had passed was refused, and so was finalizing inside their dispute window.

Polymarket runs ladders today, on [US measles cases in 2027](https://polymarket.com/event/measles-cases-in-us-in-2027) and on film grosses. Those we read have room for 101 or 128 ranges. This reporter needs a line between every two of them, so 127 lines for 128 ranges. Their measles market puts a count equal to a bound in the range above it. For that, set each line one unit lower.

**Only Polymarket can give a market this reporter. It has not reviewed, listed or used it.** The simulation makes up the account, its pUSD, the clock and Polymarket's part: opening the market and finalizing it. A real market would also pay later than theirs do today: the number has to be final and recounted, and then a day passes.

When the question is void, a yes or no market pays both sides half. With ranges the reporter says nothing, and the market waits for its arbitrator or for Polymarket to decide. That differs from the rules of their December market, which use the last month with data if none comes for December.

The curve code in `vendor/scl` is [Smooth Crypto Library](https://github.com/get-smooth/crypto-lib) at commit d714e98 (MIT), whose Ed25519 code Veridise audited in 2024. Two things differ, and a test checks that nothing else does: its library functions are `internal`, and one import names the Ed25519 field.
