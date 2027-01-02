<p align="center">
  <a href="https://tickerz.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/brand/tickerz-mark-tape-3-bone.svg">
      <img alt="Tickerz" src=".github/brand/tickerz-mark-tape-3-ink.svg" height="56">
    </picture>
  </a>
</p>

<h1 align="center">Tickerz Open</h1>

<p align="center">Verify signed Tickerz readings. Recount supported indexes from the source.</p>

<p align="center">
  <a href="https://github.com/tickerzhq/tickerz-open/actions/workflows/uptime.yml"><img alt="uptime" src="https://github.com/tickerzhq/tickerz-open/actions/workflows/uptime.yml/badge.svg"></a>
  <a href="https://github.com/tickerzhq/tickerz-open/actions/workflows/cosign.yml"><img alt="cosign" src="https://github.com/tickerzhq/tickerz-open/actions/workflows/cosign.yml/badge.svg"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/tickerzhq/tickerz-open"><img alt="OpenSSF Scorecard" src="https://api.scorecard.dev/projects/github.com/tickerzhq/tickerz-open/badge"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/github/license/tickerzhq/tickerz-open"></a>
</p>

[Tickerz](https://tickerz.com) counts public records, blockchains and vendor data under published rules. Its [Oracle](https://oracle.tickerz.com) signs each new reading. This repository lets you check the signature, compare the original with later revisions and, for [supported indexes](https://oracle.tickerz.com/#oracle-feeds), run the count yourself. Tickerz publishes the numbers. It never runs a market.

<p align="center"><img alt="A terminal running npx tickerz mints: $MINTS, memecoin launches, 43,336 coins on Dec 1 2026, up 4.7% on the day before, a sparkline of the last 30 days, and the likely next number, 43,799 coins, 8 in 10 between 39,363 and 48,206" src="cli/demo/tickerz.svg" width="600"></p>

## Any index in your terminal

```
tickerz mints            # the newest number, its change and the forecast
tickerz list             # every index and its newest number
tickerz jobs --json      # the API's record, for a script
```

Python 3.10 or later, standard library only:

```
python -m pip install tickerz
tickerz verify layoffs 2026-12-19 --json
```

The [receipt for that week](https://tickerz.com/api/indices/layoffs/receipt?period=2026-12-19) records **219,234** initial unemployment claims as first published. The command checks the signed reading, not the latest revised value. To run the count again, see [Recount a signed number](#recount-a-signed-number).

Node 18 or later, no runtime dependencies:

```
npm i -g tickerz
```

Or run it once with `npx tickerz mints`.

The [Python release](https://pypi.org/project/tickerz/) and [Node release](https://registry.npmjs.org/tickerz/latest) can differ from each other and from this branch. The dated verification example above uses Python.

The index commands use the public API (`https://tickerz.com/api/v1/indices`, no key). The capture above is the command's own output on the record the API served on Dec 2 2026 ([cli/demo](cli/demo)).

## A live number in your README

[![$MINTS on Tickerz](https://tickerz.com/badge/mints.svg)](https://tickerz.com/x/mints) [![$MINTS forecast on Tickerz](https://tickerz.com/badge/mints.svg?style=forecast)](https://tickerz.com/x/mints)

```
[![$MINTS on Tickerz](https://tickerz.com/badge/mints.svg)](https://tickerz.com/x/mints)
[![$MINTS forecast on Tickerz](https://tickerz.com/badge/mints.svg?style=forecast)](https://tickerz.com/x/mints)
```

Any ticker works in place of `mints`. Every index page on tickerz.com has the code for its own badge.

## For agents

```
claude mcp add --transport http tickerz https://tickerz.com/mcp
```

HTTP, no key, no signup. The Claude Code plugin: [Links](#links).

## Skills

Agent Skills for Tickerz, one folder each in [`skills/`](skills), with the exact MCP tool or API call for each step:

```
npx skills add tickerzhq/tickerz-open     # any agent the skills CLI supports
/plugin install tickerz --marketplace tickerzhq/tickerz-open     # Claude Code: the MCP server and the same skills
```

| Skill | Use it to |
|---|---|
| [`tickerz-index`](skills/tickerz-index/SKILL.md) | Find the index that answers a question and read its number, period and rule |
| [`verify-a-tickerz-number`](skills/verify-a-tickerz-number/SKILL.md) | Check a signed report, the recount, the day's Bitcoin proof and the EAS attestation on Base |
| [`list-a-market-on-tickerz`](skills/list-a-market-on-tickerz/SKILL.md) | Read the rule and settlement rights, the listing kit, the number as first published and the Solana feed |
| [`unusual-trading-terminal`](skills/unusual-trading-terminal/SKILL.md) | Read the Virgil score (how far a coin or US stock is from its own normal), base rates and receipts (not advice) |
| [`forecast-the-next-print`](skills/forecast-the-next-print/SKILL.md) | Read the engine's range (display only) and call the next number in the Arena (points only) |
| [`request-a-new-number`](skills/request-a-new-number/SKILL.md) | Ask Tickerz to count something new, answered within 48 hours |

## Cookbook

Small runnable recipes on the public API and MCP server, in [`cookbook/`](cookbook): check a signed report with `node:crypto` only, verify a day on Bitcoin and on Base (EAS), list the tickers a market may settle on, Claude with the Tickerz MCP connector, the OpenAI Responses API with a remote MCP tool, a live README badge, and Python with the standard library only.

```
npx tsx cookbook/check-a-signed-report/check-report.ts LAYOFFS
npx tsx cookbook/verify-a-day/verify-day.ts
```

## What is open here

A signature verifies who published a number. A recount checks the number against its source. Not every signed reading has a public recount. For example, reports signed from the daily record alone have no second count. Choose **Recounted** under [Oracle feeds](https://oracle.tickerz.com/#oracle-feeds), or check `recounted_in_public` in the [live feed list](https://tickerz.com/api/v1/oracle/feeds). See the [coverage rules](oracle/src/lib/oracle/coverage.ts).

This repository also checks the daily Bitcoin proofs, mirrors settlement files and runs [Tickerz Forecast v1](#forecasts-tickerz-forecast-v1). You can run the public checks without a Tickerz account.

## Recount a signed number

```
git clone https://github.com/tickerzhq/tickerz-open && cd tickerz-open
npm ci
npm run recount -- JOBS
```

Run on Nov 19 2026, trimmed:

```
$JOBS 2026-10-01, final: 165,000 jobs
  hash      e4ef26a3...9ea9  matches the report
  signed    HCTmBYfj...jVjE  publisher signature valid
  cosigned  7TYVLzDy...EjZ3  this repo's co-signature valid
  recount   165,000 from BLS API v1 CES0000000001

Match: the recount equals the signed value.
```

That fetched the signed $JOBS report, checked its hash, the publisher's signature and this repo's co-signature, and counted October payrolls again from the Bureau of Labor Statistics. Try `UNEMP`, `CPI`, `CORECPI`, `LAYOFFS` or `MINTS`, or name a period: `npm run recount -- MINTS 2026-11-17` reads that day from the Solana chain over the public RPC in a few minutes, and matched the signed 48,226 coins.

### Count it from what the source said on the day

A source can change its file after Tickerz reads it. From Dec 30 2026 Tickerz keeps the source's own answers behind each new signed number, where the source's terms allow a copy, and lists them at `https://tickerz.com/api/indices/{ticker}/evidence`.

```
npm run replay -- TENTS
```

It checks the publisher's signature, then runs the same reader on the kept files alone. The number and the hash it has to reach come from the signed report. It exits 0 on a match, 1 on a mismatch or a bad signature, and 2 when no file was kept, which shows nothing wrong. The files prove what Tickerz read and how it counted. They do not prove that the source sent them: for that, ask the source again with `npm run recount`.

### Settle a question without Tickerz

```
npm run -s settle -- reports UNEMP 2026-10-01 > reports.json
npm run settle -- evm/settle-question.json reports.json
```

The answer here is yes from December 31, 2026 at 16:52:58 UTC, a day after the recount signed: the number is 4.1 percent. Before that it is open. The question names a number, the rule it is counted under, a period, a threshold and a deadline: was the US unemployment rate for October 2026 above 4.0?

The first command asks tickerz.com for the signed reports. The second uses no network: it checks the signatures and prints yes, no, void or open, with the reason. The answer is as of the time in the file, `read_at`, less five minutes, because a file cannot hold a correction signed after it was made. It knows only the reports in the file: add a recount or a correction that was missing, and the answer can change.

`--recount KEY` asks for that recount key's signature in place of Tickerz's own, from the files [`npm run own-recount`](own-recount/README.md) wrote. Name two, `--recount YOUR_KEY --recount tickerz`, and the question pays only when both give the same answer.

[`evm/settle-cases.json`](evm/settle-cases.json) has worked cases for a program in any language. [Lean proves](lean/README.md#settlement) that once a question pays, no report that comes later changes what it pays.

#### From the question to the payout

```
npm ci --prefix evm      # once: the Solidity compiler
npm run payout -- evm/settle-question.json
npm run payout -- evm/formd-question.json --rehearse=950
```

One command asks for the signed reports, works out the answer, and plays the whole market on Base in simulation: the contracts go up, one coin is staked, the signed reports are carried, the question resolves and both sides are redeemed. It fails if the contract pays anything but that answer. The second question asks about more than 900 new Form D notices filed with the SEC in the week ending January 2, 2027. `--rehearse` plays a question before its number is out, with a number of your own signed with test keys. [evm/README.md](evm/README.md#from-the-question-to-the-payout) has the other chains and Polymarket.

These commands move no money. The contract that follows the same rule is not deployed on any chain. Settling a market on a Tickerz number takes the [settlement license](https://tickerz.com/terms/settlement-license).

## What is in this repo

| Folder | What it does | When it runs |
|---|---|---|
| [`oracle/`](oracle) | The public recount: checks each signed report, counts the period again from its source, co-signs on an exact match | Daily (`cosign.yml`) |
| [`own-recount/`](own-recount) | The same count, signed with a key of your own | When you run it |
| [`cosigns/`](cosigns), [`disputes/`](disputes), [`late/`](late) | Its output: one file per co-signed report, one per disagreement read in time, one per different count read past the limit | Daily |
| `finals/`, from Dec 30 2026 | The recount's signature on each final report it stands behind, one a period | Daily |
| `signatures/`, from Dec 30 2026 | The signature log: every Ed25519 signature on a number, stamped in Bitcoin, so a report made later with an old date on it shows | After each recount (`signature-log.yml`) |
| [`notary/`](notary), [`tls-proofs/`](tls-proofs) | The independent Notary: TLSNotary proofs that the $TARIFF, $REFUNDS and $GIFT inputs came, unaltered, from api.fiscaldata.treasury.gov, attested to this workflow by Sigstore. One file per ticker and month | Daily (`tls-notary.yml`), proves only a new month |
| [`verifier/`](verifier) | The wasm verifier tickerz.com runs on those proofs, rebuilt here byte for byte from source and attested | On every change (`wasm-verifier.yml`) |
| [`outcomes/`](outcomes) | Tickerz's written answer to each dispute, with the evidence | When a dispute is answered |
| [`src/`](src), [`scripts/`](scripts) | The receipt check, the $MINTS counter, the daily seal check, the mirror, and the retired $GIGS and $WAGE math kept as history | `npm run receipt`, `verify`, `mints`, `gigs` |
| [`prints/`](prints), [`daily-proofs/`](daily-proofs) | The settlement files and daily proofs, mirrored from tickerz.com | Twice a day (`mirror.yml`) |
| [`snapshots/`](snapshots) | Unsigned counts from three city datasets, with a dated copy and a [recount command](#city-source-snapshots) | Daily (`source-snapshots.yml`) |
| [`senses/`](senses) | Counts from a satellite's lightning camera, a seismometer and London's traffic cameras, and the code that makes them | Daily (`senses.yml`) |
| [`pairs/`](pairs) | Tests every monthly Eurostat series against every other and against next month's money, in Rust and Python | On demand |
| [`sealed-forecasts/`](sealed-forecasts) | Virgil's forecasts of each day, byte for byte as that day's proof stamps them | Twice a day (`mirror.yml`) |
| [`models/`](models), [`forecasts/`](forecasts) | Tickerz Forecast v1, the open forecast baseline, and its live record | Daily (`forecast.yml`) |
| [`evm/`](evm) | Contracts that check a signed number on an EVM chain and answer in calls contracts already make. Not deployed yet | On every change (`evm.yml`) |
| [`solana/`](solana) | A program that checks a signed number on Solana, keeps it and settles a market with it. Not deployed yet | On every change (`solana.yml`) |
| [`cli/`](cli) | The `tickerz` command for Node and Python, with its tests and the terminal capture | On demand |
| [`cli/rust/`](cli/rust) | The same receipt check in Rust, for a web page, a folder of receipts and the signature log | On every change (`rust-verify.yml`) |
| [`skills/`](skills) | Agent Skills for Tickerz, one folder each, installed with `npx skills add tickerzhq/tickerz-open` | |
| [`cookbook/`](cookbook) | Small runnable recipes on the public API and MCP server | On demand |
| [`plugin/`](plugin) | The Tickerz plugin for Claude Code: the MCP server and the skills, copied from `skills/` | |
| [`pi-roam/`](pi-roam) | A Pi Roam plugin: follow a Tickerz number whose signature your own Pi checks | On every change (`pi-roam.yml`) |
| [`displays/`](displays) | Desk displays for TRMNL e-paper and Tidbyt LED panels | |
| [`floor/`](floor) | The Floor: the company of AI agents behind Tickerz, as a public file | On every change (`floor.yml`) |
| [`.github/workflows/`](.github/workflows) | Uptime of tickerz.com every 15 minutes, CodeQL, OpenSSF Scorecard and the jobs above | |
| [`scheduler/`](scheduler) | Starts the scheduled workflows on time, since GitHub runs them hours late: `clock.yml`, or a Cloudflare Worker | Every 15 minutes (`clock.yml`) |

## Links

- **Tickerz:** https://tickerz.com, with every index at https://tickerz.com/x
- **The oracle**, every signed number: https://oracle.tickerz.com
- **MCP server:** `https://tickerz.com/mcp` (HTTP, no key, no signup; the tool list is at https://tickerz.com/.well-known/mcp.json)
- **Claude Code plugin:** `/plugin install tickerz --marketplace tickerzhq/tickerz-open` ([plugin/README.md](plugin/README.md)), or the server alone: `claude mcp add --transport http tickerz https://tickerz.com/mcp`
- **Skills:** `npx skills add tickerzhq/tickerz-open` ([skills/](skills)). **Cookbook:** [cookbook/](cookbook)
- **For agents:** https://tickerz.com/llms.txt (every endpoint and how to verify), https://tickerz.com/openapi.json, https://tickerz.com/docs
- **Public keys:** https://tickerz.com/.well-known/tickerz-signer.json
- **API:** https://tickerz.com/api/v1/indices (no key)
- **Rules:** [METHODOLOGY.md](METHODOLOGY.md) for the indexes counted here, https://tickerz.com/methodology for the rest

## How a signed number becomes final

[![$JOBS](https://tickerz.com/api/badge/jobs.svg)](https://oracle.tickerz.com/jobs) [![$CPI](https://tickerz.com/api/badge/cpi.svg)](https://oracle.tickerz.com/cpi) [![$MINTS](https://tickerz.com/api/badge/mints.svg)](https://oracle.tickerz.com/mints) [![$SHELTER](https://tickerz.com/api/badge/shelter.svg)](https://tickerz.com/x/shelter)

Every index is signed by the Tickerz oracle: one canonical JSON report per print, signed with the publisher's Ed25519 key. `.github/workflows/cosign.yml` runs `oracle/` every day at 16:40 UTC. It fetches each new signed report of an index the oracle reads again from its source (`oracle/src/lib/oracle/coverage.ts` RECOUNTED: every index whose source's terms allow it, and $MINTS), counts the period again from the source (the BLS API and flat file for $JOBS, $UNEMP, $CPI and $CORECPI; the Labor Department's claims file for $LAYOFFS; the Solana chain for $MINTS; for every other one, the same reader Tickerz counts it with, `recount.ts` readPeriod), and co-signs only when its count equals the signed value. A report signed from the record (agreement `record`) is not recounted. Co-signatures land in `cosigns/`. A different count read within 6 hours of signing lands in `disputes/`. A different count read later lands in `late/`: by then the source may have changed, so it is not a dispute. Tickerz answers each dispute in `outcomes/`. A provisional reading can become final after its waiting period if the recount agrees and no hold or dispute prevents it.

**A final report is not yet a market answer.** For a report made final from January 1, 2027 onward, the correction window starts when the recount signs the final report, no earlier than the report itself. Allow 24 hours plus five minutes. The [catalog](https://tickerz.com/api/indices/build) lists eligible indexes and blockers. For a specific question, read `decision.state` on the index's `build` URL with the period, rule hash and threshold. [Example: did initial claims exceed 219,000 for the week ending Dec 19, 2026?](https://tickerz.com/api/indices/layoffs/build?period=2026-12-19&above=219000&rule=366fbd018f1631f043a6a21e4145e4ec60296b35de6c89c6f43bbf34f429018f) Only `resolved` gives a Yes or No. A missing or held answer is not No.

Tickerz holds both signing keys. A second signature is not a second provider. You can also [run a recount with your own key](own-recount/README.md).

| Key | Address |
|---|---|
| Publisher | `HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE` |
| Recount (this repo) | `7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3` |

Both are listed, with the exact bytes each one signs, at https://tickerz.com/.well-known/tickerz-signer.json, and [SECURITY.md](SECURITY.md) walks through the check. `npm run recount` (`oracle/scripts/recount.ts`) runs the same check and the same count as the daily job, and writes and signs nothing. To count and sign with a key of your own: `npm run own-recount` ([own-recount/README.md](own-recount/README.md)).

The $MINTS day count and the co-sign rule are also proved in Lean. The proof shows that the paged count of a newest-first chain equals the rule's count, and that a co-signed value equals the recount. A differential test runs the Lean model and the TypeScript on the same chains. [lean/README.md](lean/README.md) lists the theorems and what they assume.

`oracle/` is copied from Tickerz's production code so anyone can read exactly what co-signs. Every signed number is listed at https://oracle.tickerz.com and https://tickerz.com/signed. The oracle's Solana program is live on mainnet since Dec 2 2026 ([solana/README.md](solana/README.md)) and holds the newest numbers of some indexes. The signed report is the record for every index.

### When was it signed?

A signature carries no time, and whoever holds a key can write any time in a report. So each time the daily recount has run, `.github/workflows/signature-log.yml` writes each new signature to a file in `signatures/` and stamps the file in Bitcoin. A signature in the file existed before that block. The time in the file is when the job wrote it. A file more than an hour old is not published.

```
npm run logged                    # checks every signature in the log, and that a Bitcoin block holds each file
npm run logged -- <report hash>   # when the signatures on one report were logged
```

Each file names the hash of the one before it, so changing or dropping a line changes every hash after it. The newest file has none after it: keep its hash if you want to be sure of it later.

Each run reads the whole list of signed reports. It warns when a new one says it was signed more than two days ago, and when a period has two final reports. It holds no key.

The log starts on Dec 30 2026. Its first file holds the signatures made before, and proves only that they existed by that day. The post-quantum signature on newer reports is not in the log. `npm run logged` asks a public Bitcoin explorer for the block, so look the block up yourself if you do not want to trust one.

What happens to old numbers and open markets when a key is lost or stolen: [KEYS.md](KEYS.md). No real key list exists yet.

## The indexes

Tickerz publishes indexes of people, cities, markets, the planet and the web. The human ones came first: porn sites among the web's most visited ($GOON), lonely adults ($LONELY), phone bets in New York ($TILT), debt collector complaints ($BROKE), the New York City shelter census ($SHELTER) and evictions ($EVICTED). Then the streets, the wild, the net and the planet, from potholes to Arctic sea ice, and the markets, from memecoin launches ($MINTS) and airport checkpoints ($TSA) to the US jobs and CPI numbers as first published, and power: executive orders signed each week ($EO). Each index counts one thing from a named public source, daily, weekly or monthly. The full list is at https://tickerz.com/x.

Once a day every new reading is hashed and timestamped in Bitcoin with OpenTimestamps, so anyone can check later that a number was not changed after it was first published.

The table below covers the standalone counters. See [Oracle coverage](oracle/src/lib/oracle/coverage.ts) for the full recount list.

| Index | What it counts | Source |
|---|---|---|
| **$MINTS** | New coins created on pump.fun per UTC day, with graduations as a second line | Solana mainnet, read directly |
| **$GIGS** (retired Nov 12 2026) | Paid calls settled over x402 on Base per UTC day, estimated from a one in sixteen sample, with a 95% range | Base mainnet, read directly |
| **$WAGE** (retired Nov 12 2026) | The payer-balanced median price of one of those paid calls | Base mainnet, read directly |

Live page: https://tickerz.com/x/mints. $GIGS and $WAGE were retired on Nov 12 2026 and their pages go to the board; their code stays here so every day they printed (Sep 15 to Nov 11 2026) can still be recounted. The full rulebook for each is in [METHODOLOGY.md](METHODOLOGY.md).

The counting code is extracted from Tickerz's production code with the counting rules unchanged. What was taken out: the database, the scheduler, the website, and environment settings. What is not here at all: how Tickerz scores a reading against its own history, how it decides when to write, the Terminal's Virgil score, and the Tickerz Engine, the private forecasting engine behind the ranges on tickerz.com (see Forecasts below).

## Check a receipt

A receipt is one JSON document that holds a number, its signatures and its timestamps ([the format](https://tickerz.com/spec)). This command checks a version 2 receipt of each kind Tickerz issues.

Without this repo, `uvx tickerz verify mints` makes most of the same checks ([`cli/`](cli)). It cannot count a number again, compare a source's TLS proof, or read the seals before the one on the receipt.

```
npm run receipt -- MINTS 2026-12-26            # an index number
npm run receipt -- MINTS 2026-12-26 --full     # and count it again from its source
npm run receipt -- MINTS --forecast            # the forecast of the next number
npm run receipt -- MINTS YYYY-MM-DD --forecast # the forecast in that day's proof
npm run receipt -- --series EPR 2026-12-26     # a dataset's count in the close signed that day
npm run receipt -- receipt.json                # a file someone gave you, no network
npm run receipt -- receipt.json --recount KEY  # refuse it unless this recount key signed it
```

`--series` takes a symbol or a dataset id. A close holds each dataset's newest complete day, which can be before the day it was signed. With `--forecast`, the day is the daily proof's. No proof before Dec 29 2026 stamps forecasts. `--full` also reads the Bitcoin block and, for most indexes, counts the number again from its source ($MINTS takes a few minutes). On a file it also reads the published rule. `--bitcoin` reads only the block. `--rule HASH` compares the rule hash with the one you expect. `--save FILE` keeps the receipt.

Each check prints PASS, FAIL or SKIP with its reason. Exit code 0: no check failed. 1: refused, or a check you required did not pass. 2: no such receipt, or `--bitcoin` or `--full` could not finish. 3: nothing refused, but the source now gives another number. Run `git pull` first: the seals and TLS proofs it compares with are files in this repo.

What a PASS shows:

- **`signature`, `fields_match`, `sources_match`:** Tickerz signed this number, its period and its rule hash, and the receipt adds no source Tickerz did not sign. For a forecast it signed the median and the range, and not the unit.
- **`rule_text`, when the receipt is fetched or with `--full`:** the rule printed beside it is the one that was signed.
- **`bitcoin_stamp`, with `--bitcoin` or `--full`:** the seal or close that holds the number existed by the time of that Bitcoin block. Without it, a changed timestamp proof can pass. A forecast in no daily proof's file has no timestamp.

For an index number:

- **`cosignatures`:** this repo's recount counted the number again and signed it. For a final number, this is its signature on the provisional report.
- **`recount_key`, with `--recount KEY`:** the key you name signed this very report, the final one once the number is final. KEY is `tickerz`, your own ([own-recount/README.md](own-recount/README.md)) or one you agreed on. Name as many as you need, and the receipt is refused unless each one signed.
- **`seal_mirrored`, `seal_entry`:** the daily seal is the one in `daily-proofs/`, and it holds this number.
- **`first_recorded`, `first_published`:** this is the number Tickerz first recorded, and the period was recorded as it came out.
- **`source_tls`:** the TLS proof is the one this repo's notary workflow made, for this number. Few receipts have one.
- **`recount_now`, with `--full`:** the source gives the same number today.

For a forecast:

- **`seal_mirrored`, `forecast_sealed`:** the daily proof is the one in `daily-proofs/`, and the file of forecasts it stamps holds this one: the same range, rule, readings hash, model version and time made.
- **`before_number`:** no daily proof up to that one holds the number, so Tickerz recorded the forecast first. It does not show that the publisher had not released the number yet, and a daily index's day can be partly over by then.

For a dataset's daily count:

- **`leaf_in_root`:** the count is in the day's signed close.
- **`source_bytes`:** the response Tickerz kept from the publisher hashes to the signed hash and gives this count.

What an accepted receipt does not prove:

- **That the number is right.** A signature shows who said it and a Bitcoin timestamp shows when. `recount_now` compares it with the source, and the source can be wrong too.
- **What the publisher sent,** unless `source_tls` passes. `source_bytes` checks the copy Tickerz kept.
- **That it still stands.** A later correction is a new receipt.
- **That nothing was left out or added.** A receipt is accepted with a part taken out, such as its seal and the claims that rest on it, or a second signature. A program should name the checks it needs, and a receipt that does not pass one is refused: `npm run receipt -- receipt.json --require cosignatures,seal_mirrored,seal_entry`. In code, pass `require` to `verifyReceipt` or `confirmReceipt`. Fields the format does not name are not read.
- **That a seal newer than your copy of this repo is real.** `seal_mirrored`, and `first_recorded` or `before_number`, are then a SKIP.

## Verify a day's proof

```
npm run verify -- 2026-10-03
```

This fetches the seal Tickerz wrote on that UTC day from `https://tickerz.com/api/v1/indices/proof?day=2026-10-03` and its proof from `...&format=ots`, then checks, with no Bitcoin node:

1. `sha256(canonical_json)` equals the published `digest_sha256`.
2. The text is the seal for that day.
3. Rebuilt from its own rows with the published key order (`canonicalSealJson`), the text comes out byte for byte the same, so nothing rides along outside the rows. A seal can also carry `files`: each file it stamps by name, SHA-256 and size (the public history file at tickerz.com/explore), rebuilt the same way.
4. The `.ots` file commits to that same digest (the 32 bytes after its header), and matches the copy inside the JSON.

It then prints the $MINTS, $GIGS and $WAGE rows the seal fixes and writes two files side by side: `proofs/tickerz-seal-2026-10-03.json` (the exact bytes that were hashed) and `proofs/tickerz-seal-2026-10-03.json.ots`. The seal holds every index's rows, so the `.json` it writes is where to read any other index for that day. A seal written after Nov 12 2026 has no $GIGS or $WAGE row: they were retired.

A seal written on day D holds the readings that completed since the seal before, usually day D-1. The seal written on 2026-10-03 fixes the 2026-10-02 prints: $MINTS 47,746 (graduations 1,725), $GIGS 50,535, $WAGE $0.01. Its digest is `2d4f359fc8cf89e2e431d7e03517d9577125945df989f7ef91976b5e5334b3f4`.

The rule for first prints and the meaning of a passing check are also proved in Lean, and a differential test ties the proof to `src/seal.ts`. When the check passes, the digest the `.ots` file commits to is the hash of the served text. A later seal never replaces a first print ([lean/README.md](lean/README.md#the-seal)).

**Finish on Bitcoin** with the standard OpenTimestamps client:

```
pip install opentimestamps-client
ots info   proofs/tickerz-seal-2026-10-03.json.ots   # the path from the digest to its Bitcoin attestation; no node needed
ots verify proofs/tickerz-seal-2026-10-03.json.ots   # hashes the .json beside it and checks the attested block
```

`ots verify` reads the block header from a Bitcoin Core node on the same machine (the client's default; a pruned node works). Without a node, drop both files on https://opentimestamps.org, which checks the block against a public explorer. By hand: the 2026-10-03 proof ends in `BitcoinBlockHeaderAttestation(969734)` over the value `966ff86fe0c590e3ff8332b6b757a34f642b3431db618aada194d1c87cecee79`. That is the merkle root of Bitcoin block 969734 in the byte order the block header uses; explorers print the same bytes reversed, `79eeec7cc8d194a1ad8a61db31342b644fa357b7b63283ffe390c5e06ff86f96`. The block's time is 2026-10-03 13:25:17 UTC, 45 minutes after the seal was stamped.

## The prints, mirrored here

`prints/<TICKER>.csv` is the settlement file for each index counted from a source whose terms allow republishing the count ($LAYOFFS, $MINTS, and since Nov 12 2026 the human indexes on public domain or CC0 files: $LONELY, $BROKE, $STRAPPED, $LASTCALL, $OD, $SHELTER, $SAD; GIGS.csv and WAGE.csv stay as history since $GIGS and $WAGE were retired on Nov 12 2026): one row per complete period, with the number as first published, the value a contract settles on, any later revision beside it, and the day and Bitcoin block of its proof. `daily-proofs/<day>.json` is each daily proof: the exact JSON that was hashed, its SHA-256, and the OpenTimestamps file. Seven of them, from November 15 to December 24, 2026, were saved with an earlier Bitcoin block's time beside the right block; the mirror corrects that one field and lists all seven in `scripts/mirror.ts`.

A scheduled job (`.github/workflows/mirror.yml`, `scripts/mirror.ts`) copies them from tickerz.com twice a day. It refuses to write, and fails in public, if a number as first published already in this repo changed, a period disappeared, or a proof's digest differs. A revision (revised = true) may change a period's value beside the number as first published; git history shows it. The check is also proved in Lean: when the mirror writes, every period held here stays, with its first print unchanged. A differential test ties that proof to `scripts/mirror.ts` ([lean/README.md](lean/README.md#the-mirror)). So this repo's git history is a second, public record of what was printed and when: a market that settles on a Tickerz number does not have to trust, or wait on, Tickerz's own servers.

Raw files: `https://raw.githubusercontent.com/tickerzhq/tickerz-open/main/prints/MINTS.csv`

### $MINTS on December 8, 2026

**45,107 is the settlement value.** Read the [December 9 proof](https://tickerz.com/api/indices/proof?day=2026-12-09) or its mirrored copy at `daily-proofs/2026-12-09.json`. Parse `canonical_json` and select the row with ticker `MINTS` and period `2026-12-08`. Its value is 45107 with zero revisions. The SHA-256 of the canonical text is `99b6ebce40451753d2b9ced537f0acd2efb0bbd59f088e9efe4c0cc09abe2b68`. The [independent recount](cosigns/f7d88892daed5ddb4f21cd2ed7cf6394013280b8bd55052c97c337301a4c50a0.json) agrees.

**44,323 is the earlier observation.** The [00:18 UTC copy on December 9](https://github.com/tickerzhq/tickerz-open/commit/c82b104b54f51a77e2b3601016ccebeef5210a64) recorded it before settlement. Its line in `prints/MINTS.csv` stays unchanged with empty `settlement_value` and `proof_day` fields. Never substitute `value` for a blank settlement. By 00:46 UTC the [forecast job's last observed count](https://github.com/tickerzhq/tickerz-open/blob/483c7a1e6e0f412cb3cca6826a58e16a365ffbbb/forecasts/latest.json#L10580-L10586) was 45,107. The seal followed at 12:40 UTC. The snapshots do not identify the 784 individual transactions behind the difference.

The mirror reports both counts in a warning on each run. It checks both exact lines, the saved recount and the seal before it writes any file. Missing, repeated or changed evidence stops the run. Only when the oldest period in the source file moves past December 8 may the source omit that line. The mirror keeps the original line and continues checking the local evidence. For new $MINTS days the mirror waits for a settlement value and a proof day before saving the first line.

## City source snapshots

[`snapshots/latest.json`](snapshots/latest.json) holds the last successful read of three [CC0](https://creativecommons.org/publicdomain/zero/1.0/) datasets. [Dated copies](snapshots/) keep the counts as each city showed them at the time of the read. The cities can add or revise rows later. These are unsigned observations for checking sources. They cannot settle a market. The indexes apply their own release rules.

| Code | Publisher and dataset | Date column |
| --- | --- | --- |
| PERM | [New Orleans, Permits](https://data.nola.gov/d/rcm3-fn58) | `filingdate` |
| STRPA | [New Orleans, Short-Term Rental Permit Applications](https://data.nola.gov/d/en36-xvxg) | `application_date` |
| ROBO | [Los Angeles, RAMP Open Bid Opportunities](https://data.lacity.org/d/hf3r-utnq) | `bidpost` |

Each read selects just the date column for the 60 calendar days preceding the UTC read date. Each row counts once on the date the city gives it, without a time zone conversion. The file stores only the dataset ID, code, UTC read time, the SHA-256 of the decoded HTTP body, total row count and daily counts. Missing dates stay absent. The job runs at 03:23 UTC. If a response is empty, malformed, reaches the 50,000-row limit or fails to arrive, the job fails and all three previous read times stay in place.

Run with Node 24 from this checkout. No install or key is needed.

```sh
node scripts/source-snapshots.ts verify  # offline, check the archive, totals and latest copy
node scripts/source-snapshots.ts check   # reread the latest window from each publisher
node scripts/source-snapshots.ts check 2026-12-13  # check an earlier snapshot
```

`check` prints the exact source URLs. It exits with an error on any difference in response bytes or counts, and reports each changed day as saved count followed by current count. A change to JSON formatting alone can change the hash. For the revision history, compare two dated files or inspect [the commits](https://github.com/tickerzhq/tickerz-open/commits/main/snapshots/latest.json).

## Recompute $MINTS

```
npm run mints -- 2026-10-03
```

Pages pump.fun's mint authority (`TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM`) and migrator (`39azUYFWPz3VHgKCf3VChUwbpURdCHRxjWVowf5jUJjg`) over the public Solana JSON RPC, newest first, from now back to 00:00 UTC on the day given, and counts the successful, finalized signatures on each UTC day of block time. It prints each day beside what Tickerz printed. About 55 pages per day back, so a day back takes a minute or two.

Run on 2026-10-04 from this repo, `npm run mints -- 2026-10-02` printed:

```
day          creates  printed    match  graduations
2026-10-02    47746    47746      yes         1725
2026-10-03    52414    52414      yes         2050
2026-10-04    17838    17303  so far today          670
```

The recount matches every complete day Tickerz printed, and the 2026-10-02 figures (47,746 coins, 1,725 graduations) are the ones the seal written on 2026-10-03 fixed in Bitcoin block 969734. Today's row is a running count that Tickerz reads once an hour, so its print runs behind a fresh recount.

## Recompute $GIGS and $WAGE (retired, kept as history)

$GIGS and $WAGE were retired on Nov 12 2026: Tickerz prints neither any more, and their last printed day is Nov 11 2026. The code stays so any day they printed can still be recounted from the chain. tickerz.com no longer serves their series, so the script's last step, setting the recount beside the print, says it could not read the published series; compare with `prints/GIGS.csv` and `prints/WAGE.csv` here instead.

```
npm run gigs -- 2026-10-03             # all 24 hours
npm run gigs -- 2026-10-03 --hours 1   # one hour, a quick look
```

For each hour of the day it finds the hour's blocks on Base, counts every USDC signed transfer (the `AuthorizationUsed` log, EIP-3009) and reads in full the transactions in the sample: the low byte of `keccak256(tx hash || block hash)` under 16, one in sixteen. The sender cannot know its block's hash when it sends, so it cannot steer into or out of the sample, and anyone redraws the same sample. A sampled transaction is a payment when a listed facilitator sent it and it moved USDC under a signed authorization.

- **$GIGS is estimated from the one in sixteen sample**: every signed transfer of the day times the payments per sampled transaction, printed with its 95% range. It is graded display, not candidate, until every transaction is read.
- **$WAGE** is the median across payers of each payer's own median price, so one wallet firing thousands of calls counts once. No level prints below 50 payers in the sample.

About 40 to 60 requests an hour on Base's free public nodes (59 for 08:00 UTC on Oct 3; the busiest hours, with over 500 sampled receipts, need about 80), so roughly 1,200 for a full day. Base went from a block every 2 seconds to one every 0.2 seconds at 2026-11-05 18:00 UTC, so an hour after that is ten times the blocks and takes more log calls.

Run on 2026-10-04 from this repo, `npm run gigs -- 2026-10-03` (24 hours read, about 15 minutes on the public node) printed:

```
GIGS 2026-10-03: 79739 (95% range 78963 to 80515)
  from 91937 signed transfers; 5811 sampled, 5040 of them x402 payments carrying 5040 payments
WAGE 2026-10-03: $0.005  (p25 $0.001, p75 $0.02, 810 payers, 227 payees)

Tickerz printed for 2026-10-03: GIGS 79739, WAGE 0.005
  GIGS range as printed: 78963 to 80515
  GIGS matches
  WAGE matches
```

The sample is fixed by the chain, so the recount lands on the same number and the same range as the print. The 2026-10-03 prints are sealed by the seal written on 2026-10-04, after 12:00 UTC: `npm run verify -- 2026-10-04` then shows them.

**$WAGE rule v1 here, rule v2 in what Tickerz printed from Oct 5 2026.** Payer balancing stops one busy wallet from setting $WAGE. It does not stop many small wallets paying one service. On Oct 3 2026 one service's many $0.001 payers halved it: $WAGE printed $0.005, against $0.01 on Oct 2. From the Oct 5 2026 print Tickerz counted $WAGE under rule v2, which holds any one service's payers to 5% of the vote. The code here is still rule v1, so a $WAGE recount of a day from Oct 5 to Nov 11 2026 can differ from the print.

## Forecasts (Tickerz Forecast v1)

Where each index's next number is likely to land, with a 10th to 90th percentile range, and how well that has worked, for every live index the public API serves with enough history (48 of the 50 in the run of Nov 18 2026: $TSA and $EO joined the board that day). Display only: a forecast never touches a printed or settled number. Forecast v1 is the open baseline: its whole method is here, so anyone can rerun it. Code: [models/forecast.py](models/forecast.py), run daily at 14:10 UTC by `.github/workflows/forecast.yml`.

- **Backward.** Every candidate (last number, 7-period mean and median, 7-day seasonal, drift, exponential smoothing and Theta from statsforecast, gradient-boosted trees from LightGBM once a series has 60 periods, and the median of all of them) is walked forward over the numbers as first published: at each past period it sees only what came before. Scored by pinball loss and by how often the actual number fell inside the range (80% is right).
- **Forward.** Each index uses the median of all candidates unless another model's loss over the last 14 periods is at least 10% lower. The next forecast is appended to `forecasts/log.csv` before the number is known; a row there is never rewritten, and only the first forecast for a period counts.
- **Self-correcting.** The choice is made again every day from the newest prints and logged in `forecasts/selection.csv`.
- **Honest numbers.** `forecasts/latest.json` gives, per index, the backtest of the whole procedure (picking the model the way the daily run does, from earlier periods only) against repeating the last number on the same periods. The default model and the 10% margin were chosen after looking at that backtest, so the clean test is the live record in `log.csv`.
- **In shadow, from Nov 2026.** Two open models, Amazon's Chronos-2 and Google's TimesFM 2.5 (both Apache 2.0), forecast the same next period with their own ranges, along with the average of the two, for four weeks beside v1. They go to `forecasts/shadow-log.csv` (append only, the first forecast for a period counts) and `forecasts/shadow.json` (the same side-by-side live record); they never touch `latest.json`. In a backtest on v1's own periods they scored about 7 to 10% better than v1. The site does not read them.

```bash
pip install -r models/requirements.txt
python3 models/test_forecast.py      # no network: no look-ahead, ranges, negative series, the live record
python3 models/forecast.py --dry     # reads tickerz.com, writes forecasts/latest.json (and shadow.json) only
pip install -r models/requirements-shadow.txt   # optional: the shadow models (CPU torch, about 1.3 GB of weights)
```

**What tickerz.com shows.** Since Nov 18 2026 the ranges on tickerz.com come from the Tickerz Engine, a forecasting engine that learns from every print. For each index it publishes the likely range of the next number and how unusual the newest one was ("about 1 in N"), with its live record: the `engine` object in `GET https://tickerz.com/api/v1/indices/{ticker}` and the page https://tickerz.com/forecast. Display only, never a settled number. The engine's method is private and is not in this repo. Where the engine has no reading, the site shows Forecast v1 from `forecasts/latest.json` here.

`models/bandit.py` is the decision model over the company's experiments, a Thompson-sampling bandit; `.github/workflows/bandit.yml` checks it and ranks the made-up sample in `models/bandit_sample.md`.

## Desk displays

`displays/` holds a free plugin for TRMNL e-paper screens and a Pixlet app for Tidbyt LED panels on a Tronbyt server. Each shows the Tickerz Close or one index from the public API. Setup and screenshots: [displays/README.md](displays/README.md).

## The Floor

Tickerz runs as a company of AI agents, shown at [tickerz.com/proof-of-work](https://tickerz.com/proof-of-work) (tickerz.com/floor goes there). That page reads `floor/seats.json`: every seat with its badge, title and team, its level and how it moved, what it is working on, what it learned and its own view (the founder's seat included), written nightly by the scorer from the company's private record with private lines dropped. `floor/latest.json` is the first version of the file (Oct 9 2026): the three numbers the company is scored on, the bell for real wins, the Company Close and the idea market. It is exported by a script that passes every line through an allowlist and a confidentiality check and writes nothing when one fails. A ticker, a rank or odds that nothing measures yet is `null`, never a guess. Its rules are in `floor/RULES.md`, its fields in `floor/schema.json`, and `.github/workflows/floor.yml` checks every change with `test/floor.test.ts`.

## Run the tests

The property tests use fast-check 5 and need Node 22.12 or later. The runtime still supports Node 20, except the recount of $QUIT: its source packs files with ZSTD, which Node reads from 22.15 on.

```
npm ci
npm test            # all test files, no network
npx tsc --noEmit    # strict type check of src, scripts and tests
```

The tests run the $MINTS counter against a fake chain (UTC day edges, failed and untimed transactions, a read cut short and resumed, rate limits), the x402 extraction against hand-built receipts (routers, fee proxies, several payments in one transaction, payment channel deposits), the estimate against an hour Tickerz read in full (4,044 payments; the estimate's range holds it), and every check of the verifier against a real seal, plus the ways a changed seal must fail. The property tests use fast-check to generate inputs for the recount, the Oracle source readers and the seal check. See `test/recount.property.test.ts`, `test/oracle.property.test.ts` and `test/proof.property.test.ts`.

## Uptime

`.github/workflows/uptime.yml` checks ten tickerz.com pages and endpoints, every 15 minutes by its schedule: each must answer 200 within 5 seconds, and the board must be fresh. GitHub runs that schedule only a few times a day (27 runs in the two weeks to Dec 15 2026), so `.github/workflows/clock.yml` starts it every 15 minutes with `workflow_dispatch`, and the daily jobs at their set times. [`scheduler/`](scheduler) says how. While anything fails there is one open issue labelled `uptime` in this repo, and the first clean run closes it, so the record of when the site was down is public too.

## Security

Report a security problem to desk@tickerz.com, not in an issue: [SECURITY.md](SECURITY.md) has the scope, what happens next and how to verify a signed report. In this repo:

- Every action in `.github/workflows` is pinned to a full commit SHA, with its version in a comment. npm installs with `npm ci` from the lock file; the forecast installs its Python packages with `pip install --require-hashes` from files that pin every package and the sha256 of each file (`models/requirements*.txt`, written by pip-compile from the `.in` files).
- Each workflow's token has the least it needs. The TLS Notary job can request a Sigstore certificate and write an attestation, and only its separate commit job can push. The cosign, forecast, mirror and city snapshot jobs can push their updates. Each runs one at a time. Uptime can open and close its own issue.
- CodeQL scans the TypeScript, the Python and the workflows on every pull request, on code pushed to main and weekly. OpenSSF Scorecard grades the setup weekly and publishes the badge above.
- Dependabot proposes updates to the npm and pip packages and the actions every week, grouped, once a release is 7 days old.

## Code map

```
oracle/
  src/lib/oracle/   The recount (cosign.ts, recount.ts), the signed report and its checks (report.ts, canonical.ts, canonicalCore.ts).
  scripts/cosign.ts   The daily co-signing job. scripts/recount.ts: npm run recount, the same check with no key.
                    scripts/replay.ts: npm run replay, the count again from the source's kept answers (evidence.ts).
src/
  mints.ts          $MINTS: the Solana counter. Pages getSignaturesForAddress on pump.fun's mint authority and
                    migrator, counts successful signatures per UTC day of block time, and keeps a cursor so a
                    run never counts a signature twice or skips one.
  machines.ts       $GIGS and $WAGE (retired Nov 12 2026, kept so past days can be recounted): x402 payment
                    extraction from a Base receipt, the one in sixteen sample, the estimate and its range, the
                    payer-balanced median, and readHour over public Base nodes.
  facilitators.ts   The 128 x402 facilitator wallets on Base whose payments count (from x402scan, MIT).
  gigsRange.ts      The 95% range printed beside $GIGS (retired): parsing, and a reader for the public API.
  receipt.ts        Checks a receipt offline: its signatures, fields, seal or close, timestamp and TLS proof.
  receiptOnline.ts  Reads a receipt from tickerz.com, its rule and source response, and counts a number again.
  keyset.ts, keysetSettle.ts  The key list: which signatures stand after a key is closed, and what a question pays then.
  seal.ts           The daily seal: its canonical JSON, the numbers as first published, the .ots header, and checkSeal.
  rulebook.ts       The published rulebook lines for the three indexes, as data.
  publicApi.ts      Reads what Tickerz printed from https://tickerz.com/api/v1 (no key).
scripts/
  verify-receipt.ts npm run receipt: check one receipt, fetched or from a file.
  verify-proof.ts   npm run verify: check one day's seal and write the files for `ots verify`.
  count-mints.ts    npm run mints: recount $MINTS from the chain and set it beside the print.
  recompute-gigs-wage.ts  npm run gigs: recompute $GIGS and $WAGE for a day from the chain.
  mirror.ts         The twice-daily mirror of the prints and daily proofs. node scripts/mirror.ts
  source-snapshots.ts  Count public city rows, verify saved totals or compare them to a new read.
  log-guard.mjs     The last check of the signature log before a file is pushed.
  keys.ts           npm run keys: check a folder of key lists, or rehearse losing each key (key-drill.ts).
  test-all.ts       npm test: runs every file in test/.
test/               Plain-assert tests, no network. Most are copied from Tickerz's own suite.
  *.property.test.ts   Property tests (fast-check) for the recount and the seal check.
  fixtures/seal-2026-10-03.json   The public proof for 2026-10-03, unchanged.
  fixtures/receipt-*.json         A receipt of each kind, its altered copies and the answer to each. Copied from Tickerz.
  fixtures/fake-proof-api.ts      A stand-in for the proof endpoint, so the test can run npm run verify offline.
models/             forecast.py (Tickerz Forecast v1, writes forecasts/) and bandit.py (the decision model over experiments).
skills/             Agent Skills (one SKILL.md each). The source of plugin/skills/: npx tsx scripts/sync-plugin-skills.ts copies them.
cookbook/           Runnable recipes on the public API and MCP server, one folder each with a README.
plugin/, .claude-plugin/  The Tickerz plugin for Claude Code: the tickerz.com MCP server and the skills.
evm/                Solidity contracts that read signed numbers on an EVM chain. Their own package and tests.
solana/             The Oracle program on Solana mainnet and a check of its bytes, and a program that keeps any signed number and settles markets on it.
pi-roam/            The Tickerz numbers plugin for Pi Roam. Its own package and tests; needs Node 26.
```

## Contributing and citing

Recounts that disagree are the most useful thing anyone can send: open a "A number looks wrong" issue with the ticker, the period, the value seen, the value expected and the source. How to run everything and which pull requests are welcome: [CONTRIBUTING.md](CONTRIBUTING.md). To cite this repo, use [CITATION.cff](CITATION.cff) (GitHub's "Cite this repository" button reads it).

## Sources and credits

- pump.fun accounts: https://github.com/pump-fun/pump-public-docs
- x402 and its "exact" scheme: https://www.x402.org/
- Facilitator wallets: Merit-Systems/x402scan, `packages/external/facilitators`, commit 131a5d3, MIT License, Copyright (c) 2025.
- OpenTimestamps: https://opentimestamps.org

The test fixture `test/fixtures/seal-2026-10-03.json` is Tickerz's public proof for that day, unchanged; the digest only reproduces if every row stays. It holds every index's rows, each under its source's terms as listed on https://tickerz.com/x. The Chicago crime rows come with the City of Chicago's notice: "This site provides applications using data that has been modified for use from its original source, www.cityofchicago.org, the official website of the City of Chicago. The City of Chicago makes no claims as to the content, accuracy, timeliness, or completeness of any of the data provided at this site. The data provided at this site is subject to change at any time. It is understood that the data provided at this site is being used at one's own risk."

## License

MIT, copyright Tickerz LLC (see LICENSE). The x402 facilitator list comes from Merit-Systems/x402scan under MIT (see THIRD-PARTY-NOTICES). The license covers this code; the published index values and the Tickerz name are not covered by it.
