# Changelog

What changed in tickerz-open, by release. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Only main is supported; a release marks a point you can cite and recount from.

The scheduled jobs (the mirror, the forecast, the co-sign and the Floor levels) commit to main several times a day. Their data commits are not listed here.

## [Unreleased]

### The Terminal and the indexes in the site's words (Claude plugin 0.6.9)

- The Virgil score says how far a market is from its own normal. Its words are Quiet, Normal, Notable, Very notable and Rare; the third and fourth were Unusual and Very unusual. The formula, the numbers and the API fields did not change.
- The indexes are described as people, cities, markets, the planet and the web. `test/skills.test.ts` fails on the old descriptions. The skill folders keep their names, so installed copies still update.

### The recount covers $QUIT, federal workers who quit

- $QUIT counts quits by civilian federal employees outside the Pentagon, a month, from the separations files of the US Office of Personnel Management. The recount reads the month's current file and counts it again. OPM packs its files with ZSTD, so this one recount needs Node 22.15 or later. `test/quit-recount.test.ts` holds the reader to it.

### Each new number, printed the moment it is sent

- [`cookbook/numbers-as-they-land`](cookbook/numbers-as-they-land) is a webhook receiver in Blood for the numbers Tickerz now sends when they are recorded and signed. It checks every signature and answers only once the line is written, so a number it could not take is sent again.

### The tickerz command checks a number by itself

- `tickerz verify` (0.7.0, in [`cli/`](cli)) checks a receipt in Node or Python with no dependency. `test/cliReceipt.test.ts` holds both to `npm run receipt`'s answer on over a thousand damaged receipts and Bitcoin proofs, and to `@noble/post-quantum`'s on ML-DSA-65 signatures.
- [`cli/rust/`](cli/rust) is the same check in Rust, with its deciding rules in Tock. It runs in a web page, checks a folder of receipts at once, and checks every signature in `signatures/`. Every change to it rebuilds the `.wasm` and compares it byte for byte.
- `npm run receipt` now refuses a dataset's count whose signed value is not a number.

### A recount counts from when it was signed

- `npm run settle` counted Tickerz's recount from the date on the final report, so it could say yes before a contract could pay, and would have missed a correction signed before the recount. It now counts from the time in the recount's public file, as `npm run payout` does. `npm run settle -- reports` writes that time as `recounted_at`. A reports file whose signature has no time, here or in `finals/`, is refused: ask for the reports again. The same report listed twice, once without its signature, no longer hides that time. A `recounted_at` that is not the time in `finals/` is refused, and a report given as its signed text alone is read like any other.
- The market skill says what `awaiting_recount` means. tickerz.com answers with it for a number made final from January 1, 2027 that the recount has not signed.

### From a question to its payout in one command

- `npm run payout -- question.json` asks for the signed reports, works out the answer, and plays the whole market on Base, Ethereum, Polygon or Polymarket's Protocol V2 in simulation. It fails if the contract pays anything but that answer, or pays a second too soon. A recount counts from the moment it was signed. `--rehearse=950` plays a question whose number is not out yet, with one of your own under test keys.
- `evm/formd-question.json` asks about the week ending January 2, 2027, the first $FORMD number that can settle a market.
- `evm/settle-question.json`, the example, now asks about the US unemployment rate for October 2026. The old one asked about November's jobs. The README said its answer was no, but the recount has not signed that final number yet, so the command answered open, and from December 31 it would have answered void.
- `evm/market.ts` and `evm/polymarket.ts` are now used by `payout.ts` for any question. They try a second before the answer is fixed, where they tried right after the number came.

### The signature log follows every recount

- `cosign.yml` starts `signature-log.yml` itself. Before, the log waited for GitHub's `workflow_run` event, which GitHub does not send after a run started by a workflow's own token. The recount of 16:52 UTC on Dec 30 2026 was started that way, and no log followed it.

### Whole markets on a real number, simulated on real chains

- `evm/market.ts` runs a whole market in one simulated call: a stake on a Conditional Tokens contract already on the chain, a number signed by Tickerz and the recount, a refusal before a day has passed, and the payout. Nothing is sent and nothing is deployed.
- `evm/src/TickerzReporter.sol` reports a signed number to a market on Polymarket's Protocol V2: a yes or no market, one with ranges, or a ladder of ranges and lines. `evm/polymarket.ts` runs a whole market of each against their contracts on Polygon, in simulation. Only Polymarket can give a market this reporter, and it has not reviewed, listed or used it.
- `lean/Ranges.lean` proves that exactly one range wins, and that it pays the whole stake where ranges resolve one by one. The contract gives the proved answer on every case in `evm/test/fixtures/ranges.json`.
- `evm/simulate.ts` and the tests carry a real recounted number, the US unemployment rate for October 2026. The recount signed its first final numbers on Dec 30 2026.

### The market skill reads the answer itself

- `list-a-market-on-tickerz` now reads the market's answer with the MCP tool `market_answer`. It no longer works the answer out from signed reports, which do not show a hold.

### An old file of reports no longer settles a question

- `npm run -s settle -- reports` writes when each report was read, as `read_at`, and `npm run settle` answers as of five minutes before that. Before, a file read an hour after a number was final gave yes or no once a day had passed, though it could not hold a correction signed since. A file with no `read_at` answers as before.
- The skill `list-a-market-on-tickerz` tells an agent to wait 24 hours and 5 minutes after the final report, and to review a correction signed in the 24 hours.

### The recount checks the rule before it signs

- Our recount signs a provisional report only when its unit, decimals, cadence, settleable flag, period start and rule hash match the index's published rule. Before, an equal amount was enough. All 687 reports read from a source in the Dec 29 record match, so no signature on file changes. Signatures on final reports already needed this. `lean/Recount.lean` states and proves the new condition, and `test/recount-rule.test.ts` covers it here.
- A report the recount refuses turns that day's run red and is named. It was one line in the log of a green run.

### A final signature is dated when it is made

- Our recount dates each signature on a final report after that report was read. It would have given them all the time the run began, up to five minutes early, and `npm run settle -- --recounts` judges a deadline by that time. No final signature had been published yet ([#292](https://github.com/tickerzhq/tickerz-open/issues/292)).

### Recount with a key of your own

- `npm run own-recount -- JOBS --key FILE --contact EMAIL` counts a signed number again from its source and signs it with your key, first the provisional report and then the final one, one a period. A different count is written down and not signed. Once your key has counted a number, it signs no other value for it. The guide is [own-recount/README.md](own-recount/README.md).
- `npm run receipt -- receipt.json --recount KEY` refuses a receipt unless that key signed this very report. Without `--recount` nothing changes. The `cosigners` list of `verifyReceipt` differs: any one key in it is enough.
- `npm run settle` takes `--recount KEY`, and pays only when every key named gives the same answer. A signature made after the deadline is late, as it is in the contract. `npm run deploy` and `npm run carry` in `evm/` take one `--recount KEY` and print the contracts that hold that key. Without the option all three print what they did before.
- `lean/Together.lean` proves what several recount keys pay together: a yes or a no needs every key's signature on file from before the deadline, and one more key can only hold an answer back. `scripts/lean-differential.ts` compares it with `evm/recounts.ts`.
- `own-recount/recount.yml` is a workflow to copy into a repo of your own. It is not run here.

### A receipt can be held to the checks you need

- `npm run receipt -- receipt.json --require cosignatures,seal_mirrored,seal_entry` refuses a receipt unless each named check passes. Before, it accepted one with its recount signature taken out, or its seal and the claims resting on it, and exited 0. Without `--require` nothing changes. `verifyReceipt` and `confirmReceipt` take the same list as `require`.

### What still counts when a key is lost or stolen

- `src/keyset.ts` checks a list of the current and closed signing keys, signed by two of three recovery keys. It says which signatures of a closed key still count, from when the signature log held them. No real list exists yet, and no recovery key has been made ([KEYS.md](KEYS.md)).
- `src/keysetSettle.ts` says what a question pays when keys change. The time written in each file of the signature log is its only clock, and Bitcoin has to confirm it. A number waits three days for a correction, and three days again when a new list comes. A later list never changes an answer that is fixed. `settle` in `evm/settle.ts` can take the keys for each report and another wait. `lean/Keys.lean` proves that nothing that comes later changes a fixed answer.
- The signature log can hold the signatures on a key list, and refuses a signature the contracts would refuse. No list is in it yet. Before a file is pushed, `scripts/log-guard.mjs` reads the whole log again. It refuses a file that is more than an hour old, has a time still to come, or holds a line a reader would not take.
- `npm run keys -- drill` loses and steals every key with test keys, and shows where a thief succeeds. `npm run keys -- check <folder> --pin <hash>` checks a folder of lists.

### Old numbers can be signed again when the publisher's key is replaced

- The recount signs such a number without counting again only when it had signed the old report and nothing but the key and the time differ (`oracle/src/lib/oracle/renew.ts`). A person has to put each one on the list in `oracle/src/lib/oracle/keys.ts`. The list is empty: no key has been replaced ([#283](https://github.com/tickerzhq/tickerz-open/issues/283)).
- The recount's files name the publisher's key, and `finals/` keeps one final report a period for each. A file that names none is about the first key.
- `lean/Recount.lean` proves that however many times the key is replaced, a number the recount signed is one it once counted at exactly that value. `scripts/lean-differential.ts` runs `recountAndCosign` beside the proof, with each check failing in turn.
- `scripts/log-guard.mjs` reads the publisher's keys from `oracle/src/lib/oracle/keys.ts`, so a replaced key is named in one place.
- An answer that is no report no longer ends the recount's run. The run keeps its files, names the numbers it could not look at, and ends red.

### A Bitcoin path is kept only when the block holds it

- `oracle/src/lib/ots.ts` reads each block a calendar names before the path goes into a proof. A calendar that names a block which does not hold it, or whose answer cannot be read, is left out, and the honest ones beside it still count. Before, one false answer spoiled the whole proof. The signature log says which calendar it was.

### When each signature was made

- `signatures/` holds the Ed25519 signatures of the publisher and the recount, written after each recount and stamped in Bitcoin. A report made with a stolen key and an old date shows, because its first line there is late.
- `npm run logged` checks the log. `npm run logged -- <report hash>` says when one report's signatures were logged.

### The recount signs the final report too

- Once a number the recount co-signed is final, the daily job signs that final report's own hash and writes `finals/<report hash>.json`, one a period. The signature on the provisional report cannot say which final report is the real one: someone with the publisher's key could sign a second one. No period on record has two ([#273](https://github.com/tickerzhq/tickerz-open/issues/273)).
- It signs only a number it counted itself in an earlier run, with no dispute on file, after the dispute time, with the period's own start and the rule this repo holds.
- A run asks for the newest 50 owed reports and the older ones whose day of the week it is, so reports that never become final keep no other waiting. A report that does not answer is given up after five seconds, and the run goes on.
- `cosign.yml` keeps one final report a period: when an older run is committed late, its files give way to those already in.
- `lean/Final.lean` proves when it signs, that a period gets one signature whatever else the publisher's key signs, and that a report on the list for a week of daily runs is asked for in one of them, when each run finishes in time.
- A Number Receipt carries that signature as `final_cosignature`, and `npm run receipt` refuses one that is not over the final report.
- `test/finals.test.ts` checks every file: the recount's signature, the count behind it, and one file a period.

### A recount's signature counts only for the number it signed

- `npm run receipt`, `npm run recount`, `npm run replay`, the settlement check, the cookbook's `check-a-signed-report` and `cre/tickerz-receipt` write the provisional report again from a final one and compare it with the hash the recount signed. Before, a final report was called recounted when it only named that hash. It took the publisher's key to misuse, and no number on record does.
- A signed report from tickerz.com now carries `provisional_at`, which that check needs. A copy saved earlier reads as not recounted until it is fetched again.

### Settle a question from the signed reports alone

- `npm run settle -- question.json reports.json` says what a yes or no question on a signed number pays: yes, no, void or open, with the reason. It checks both signatures and uses no network. `npm run -s settle -- reports JOBS 2026-11-01` prints the signed reports of a period.
- `evm/settle-cases.json` holds questions with their signed reports and answers. `evm/settle.ts` and the `TickerzResolver` contract are tested against it, and a program in another language can be too.
- The contracts in `evm/` count a number as recounted only with the recount's signature on that final report itself (`final_cosignature`). Before, they took its signature on the provisional report, and someone with the publisher's key could attach that to a second final report and pay a market on a number already corrected. No contract is deployed, and no period on record has two final reports. `Signed` lost its provisional text, and the addresses changed.
- `solana/programs/tickerz_numbers` does the same. `carry` takes both signatures in one transaction, and the `recount` instruction is gone. It answers every shared case and random question as `evm/settle.ts` does. It is not deployed.
- The contracts, the Solana program and `evm/settle.ts` take exactly the same reports: ASCII, 3,072 bytes at most, no rule hash of zeros. Before, someone with the publisher's key could write a report one of them read and another refused.
- `npm run carry` checks both signatures on both platforms before it prints anything, and prints only what was signed. On Solana, `checkQuestion` refuses a question whose number was corrected already, and one older than the report it is given.
- They take a period's recounted final number whatever was carried before it, at a cost that does not grow. A report dated in the future, or before its period began, is refused.
- `lean/Settle.lean` proves that only the number the recount signed can pay, that nothing but a correction of it stops it, that once a question pays, no report that comes later changes what it pays, and that no question is still open a day after its deadline.

### The SDK generator keeps a file as bytes

- A response whose schema is a binary string is returned as bytes whatever its media type, and `?format=tsr` returns the RFC 3161 token's bytes. The generator read both as JSON.
- An address that answers text or JSON gives back whichever came, as its own content type says.
- A query named after any Python keyword makes a client that compiles. `as` did not. `cli/codegen/clients.test.mjs` generates both clients with every keyword and checks them.

### Count a signed number again from the source's kept answers

- `npm run replay -- TICKER [YYYY-MM-DD]` checks a signed report, then counts the number again from the source answers Tickerz kept, without asking the source. It works after a source has changed its file. Files are kept for numbers read on or after Dec 30 2026, where the source's terms allow a copy ([#265](https://github.com/tickerzhq/tickerz-open/issues/265)).
- `oracle/` matches production again: `ed25519.ts`, `report.ts`, `solanaFeed.ts` and the crawler's `verifyReading.ts`, which now also reads ArcGIS layers.

### The README, the skills and the desk displays name only live indexes

- The TRMNL and Tidbyt apps offered $GIGS, $WAGE, $TRENCHES and $YESNO, which are retired. They now offer $SHELTER, $TILT, $ICE and $TSA instead, and write weekly numbers, prices and exchange rates the way the site does.
- The README says the oracle's Solana program is live on mainnet, and no longer gives a count of indexes that goes out of date.
- `test/live-words.test.ts` fails when one of these texts offers a retired index again.

### tickerz.com/mcp serves the skills from here

- `skills.json` holds every skill in one file. The MCP server reads it from main, so a skill changed here reaches AI apps by itself.

### The SDKs update and release themselves

- Once a day `sdk-drift.yml` compares the SDKs with tickerz.com/openapi.json. When the API has changed it regenerates both clients, tests them, gives them a version and releases them. A breaking change stops it and opens an issue. Before, it only opened an issue.
- The generator refuses a spec whose names are not names, because it writes them into code people install.
- `cli-release.yml` runs when a new version number for the SDKs merges to main. It publishes to npm and PyPI with no stored password or token, installs both back from the registries, then tags the commit.
- npm and PyPI each get their upload without waiting for the other. A registry that refuses is tried again each day, and only ever gets the same code under that version.

### The source of the Oracle program on Solana

- `solana/` holds the program that keeps the signed numbers on Solana mainnet, and `solana/compare.ts`, which reads the program's bytes from mainnet and compares them with your own build. Explorers still show it as unverified: they need the same bytes from their own container, and the one on mainnet was built on a Mac.

### The recount refuses a file that lists a record twice

- A month's count of rows now also asks the source how many different records they are. When the two differ, there is no recount for that month, so one bite or one permit on two rows is never counted twice. $ZERODAY and $FLYBY check their own files the same way.
- `oracle/` holds the settlement notice of Dec 29 2026 for 11 indexes, as [the methodology](https://tickerz.com/methodology) shows it. Nothing about them settles yet.

### A program on Solana that keeps any signed number and settles markets with it

- `solana/programs/tickerz_numbers` checks the publisher's signature, and the recount's when it is shown, and keeps the number for any program to read. Anyone can bring one. It settles yes or no markets on MetaDAO's conditional vault from a recounted final number, and the tests run whole markets on a copy of the mainnet vault program. No owner, no fee. Not deployed yet, and not audited.

### Contracts that read a signed number on an EVM chain

- A correction signed under a new version of the counting rule can be carried: it is filed with the number it corrects. Before, the contract refused it. A market's answer is fixed when the day after its number is over, so a later correction cannot race the settlement. A feed deployed while a correction with other decimals was the newest number took those decimals and never answered again; it now takes them from the rule. `npm run carry` reads a report by its hash and names what to carry first. The contracts have new addresses. None is deployed.
- `evm/` checks the publisher's signature, and the recount's when there is one, in a contract, keeps the number, and answers through `AggregatorV3Interface`, `IPyth` and as an oracle for Gnosis Conditional Tokens. No owner, no fee, no upgrade. Not deployed yet, and not audited.

### The recount covers $MODBOT, a number that is an average

- $MODBOT is the average online platform's share of content moderation decisions made fully by machines, from the EU's DSA Transparency Database. Its report signs every platform's share, and the recount works out each one again.
- A report's rows can now have a mean as their number, not only a sum. The verifier refuses a report whose rows do not give its value.
- The source is a Parquet file, read with hyparquet, a new dependency with none of its own.

### A forecast is dated by the daily proof

- The daily proof now stamps a file of Virgil's forecasts, `virgil-forecasts.json`. `sealed-forecasts/` keeps each day's file.
- `npm run receipt -- MINTS YYYY-MM-DD --forecast` checks that the file holds the forecast and that no proof up to that day holds the number.
- The file holds each index's forecast for the first number Tickerz did not have: the next one or the one after. `MWH` and `H100` are left out, because their prices are public before the proof.

### `npm run receipt` checks forecasts and dataset counts, the rule and the source

- `npm run receipt -- MINTS --forecast` checks a signed forecast. `npm run receipt -- --series EPR` checks a dataset's daily count, down to the source response Tickerz kept.
- It prints the signed rule in words, once the text hashes to the signed hash.
- `--full` also reads the Bitcoin block and counts most index numbers again from their source.
- When the seal holds another number for the period, it no longer calls that a revision: Tickerz may have corrected its own count.

### `npm run receipt` checks a print receipt

- `npm run receipt -- MINTS 2026-12-26`, or a file, checks a receipt's signatures, fields, source hashes, daily seal, timestamp proof and TLS proof.
- Before this, the tools here checked the signed report or the seal inside a receipt, never the fields around them.

### Eurostat series reader and comparison tools

- `pairs/` reads the monthly tables and tests links across series. It uses average ranks for ties and checks complete rows before dropping duplicates.

### The Terminal's score is named the Virgil score (Claude plugin 0.6.8)

- The skills, the plugin, the READMEs and the `tickerz` command use the same name as tickerz.com. The skill keeps its folder name, `unusual-trading-terminal`. The formula, the numbers and the API fields did not change.

### Claude plugin 0.6.7 drops its read-only wording

- The README, the manifest and the skills no longer say the plugin only reads. They say that `name_a_number` writes: it sends a request, and Tickerz stores it.

### Claude plugin 0.6.6 says what its tools can do in your name

- The README and the manifest say that `name_a_number` is the only tool that sends a request, and that no tool publishes, deletes, pays or changes access.

### Claude plugin 0.6.5 uses only the Tickerz server

- The skills no longer tell Claude to run packages or scripts, call the API outside the plugin's server, or fetch files from other addresses. Recounts and signature checks you can run yourself are in `cookbook/` and the README.
- `check_draft` is only for a draft someone asks to check.
- The plugin README keeps only this plugin's own install line, and says what the plugin sends.

### Claude plugin 0.6.4 publishes nothing

- The Tickerz server no longer has `submit_forecast`, and `name_a_number` sends only a private request. Forecasts are entered at https://tickerz.com/arena.

### Claude plugin 0.6.3 says what Tickerz is first

- The plugin's description and README now open with the company line, verifiable reality for markets and AI, then say what a person gets back: the value, the period, the source, the rule and the signed report where one exists.

### Claude plugin 0.6.2 keeps its icon where the directory reads it

- The icon moved to `plugin/.claude-plugin/icon.png`, the place the Claude directory asks for. The picture is the same.
- The plugin README no longer names the icon file. The directory's check on Dec 25 2026 said it would refuse a plugin whose text names a picture it has not read as code.

### Claude plugin 0.6.1 has the current icon

- `plugin/assets/icon.png` is the white mark on Tickerz Blue, the same file as the app icon on tickerz.com.

### Claude plugin 0.6.0 checks drafts, past days and revisions

- `tickerz-index` now says when to use `check_draft`, `number_at`, `revised_numbers` and `sheet`. `verify-a-tickerz-number` now covers `get_receipt`.
- A draft's US jobs figure for one month is also checked with `check_number`. A yearly total or a payroll level is not, because $JOBS holds only the monthly change.

### Forecast v1 no longer floors a middle forecast near zero

- On a series that is always positive, a model that follows a line can put its middle forecast at or below zero. `models/forecast.py` floored that at 1e-12, a huge error on the log scale, and a few of them pushed the top of that model's range into the trillions. The last number now stands in for it. `test_middle_below_zero_on_a_positive_series` fails before and passes after.
- Rerun on 89 of the 95 indexes with a forecast, on the same model outputs: the backtest loss of the whole procedure goes from 0.3222 to 0.3202. It changes by -0.0021, with a 95% interval of -0.0055 to +0.0003 over indexes. 12 indexes have a model whose loss changes. The procedure improves on five and gets worse on three, most on $ZERODAY (0.3353 to 0.3599). The share inside the range goes from 75.0% to 75.1%. Not rerun: $CHESS, $DKTECH, $LONGDAY, $PAWN, $STUCK and $SUNSPOT. None of them has a runaway loss in `forecasts/latest.json`. No row in `forecasts/log.csv` changes.

### Counts from a camera in orbit, the ground and the street

- [`senses/`](senses/README.md) counts lightning flashes from NOAA's GOES-19 satellite, how hard the ground shakes at one Los Angeles station, and the vehicles in view on London's traffic cameras. Each adds one line a day, and `senses/count.py` makes the same line again for the first two.

### Proofs that notice a wrong program

- [`scripts/proof-mutants.mjs`](scripts/proof-mutants.mjs) makes one small mistake at a time in a Lean file's definitions and checks the file again with its theorems untouched. A mistake that every theorem still accepts is one the proofs cannot see. It works on any Lean file that uses only the core library.
- On this repo's three proof files 14 of 60 wrong programs got through. One returned another ticker's value as a first print, one refused every file and one never gave a count. The code that runs did none of these, and `scripts/lean-differential.ts` compares it with the model. The theorems had not said so.
- 12 new results in `Seal.lean`, `Mirror.lean` and `Recount.lean` close 13 of the 14. The last changes no count, and `lean/mutants.json` says why. CI fails on a new one.

### A plugin for Pi Roam

- [`pi-roam/`](pi-roam/README.md) follows a Tickerz number inside [Pi Roam](https://github.com/earendil-works/pi/tree/main/apps/roam). It rebuilds the report's hash and checks the Ed25519 signature before it shows the number, and refuses one that fails. Agents get three tools: make, follow and read.

### The rows behind a sum

- A signed report can carry the rows its number was summed from, in `parts` on the source read, under the publisher's signature. $LAYOFFS reports signed from Dec 24 2026 carry 53 pairs of jurisdiction code and initial claims. A recount that gets another total now writes `rows` into its file in `disputes/` or `late/`: its own rows with their hash, and `differ`, each row whose value is not the signed one. `differ` is null for a report signed without rows. The rule that decides a co-signature, a dispute or a late recount is unchanged. `test/rows.test.ts` holds it; the code is [`oracle/src/lib/oracle/parts.ts`](oracle/src/lib/oracle/parts.ts).

### Dispute outcomes and the late recount

- Every dispute in `disputes/` now has a written answer in [`outcomes/`](outcomes/README.md): the signed number, the recount's number, both times, the outcome and the evidence. All nine on file on Dec 24 2026 were read 14 to 115 hours after signing and are answered as recounted late.
- The recount is in time for 6 hours after signing, 2 for an hourly print. Past that, a different count is written to [`late/`](late/README.md) with both numbers and both times, and is not a dispute: the source may have changed since the number was signed. The same count co-signs at any age, and a Solana count is never late. [`lean/Recount.lean`](lean/README.md) proves that a recount past its limit never files a dispute about a number it counted. `test/outcomes.test.ts` holds the rule and fails when a dispute more than 7 days old has no outcome.

### A recount on every node

- [`cre/tickerz-recount`](cre/tickerz-recount/README.md) is a Chainlink CRE workflow in which each node counts the publisher's own file and compares it with the signed report. It gives a value only when everything agrees, otherwise a named refusal. On saved files it gives -6000 for $JOBS November 2026 and refuses $BIGQUAKE November 2026, signed as 161 and counted as 156 on Dec 23 2026. Tested with simulated nodes, not deployed.

### Scheduler

- GitHub ran `uptime.yml` 27 times in the two weeks to Dec 15 2026, against 1,344 asked for. It started the daily jobs a median of 7 to 8 hours late. `clock.yml` now starts them with `workflow_dispatch` at their set times, using only its own GITHUB_TOKEN: it ticks every 15 minutes and starts its own next run every 5 h 40 min. [`scheduler/`](scheduler) also holds a Cloudflare Worker that does the same from outside GitHub. `test/scheduler.test.ts` keeps the timetable equal to the workflows' cron lines.

- `clock.yml` catches up after a gap. On Dec 24 2026 two clock runs were cancelled and the 16:40 co-sign waited for a run by hand. A clock that starts now first runs each daily job whose time passed with no run, and its fallback `schedule` is hourly instead of every 6 hours. Tests cover every minute of a day: a daily slot is either caught up or left to the next tick, never both.

### Lean proof of the seal

- [`lean/Seal.lean`](lean/README.md#the-seal) proves two things. The first print is the value from the earliest seal that holds it, and a later seal never replaces it. A passing `checkSeal` binds the `.ots` digest to the hash of the served text. `scripts/lean-differential.ts` runs the Lean model, `firstPrintFromSeals` and `checkSeal` on 1,000 generated seal sets and 1,000 real seals, most of them changed, and they must agree.

### Chainlink CRE

- [A CRE workflow](cre) reads a Tickerz signed report and checks its hash and Ed25519 signatures against pinned keys before it returns the reading. Tested in the CRE test runtime against the $JOBS 2026-11-01 report. The guide covers a venue on Chainlink for Prediction Markets, and [OTHER-ORACLES.md](cre/OTHER-ORACLES.md) covers Pyth and UMA.

### Lean proof of the mirror

- [`lean/Mirror.lean`](lean/README.md#the-mirror) proves that the record only grows. When the mirror writes, every period held here stays, with its first print unchanged. A changed first print, a missing period or an empty download writes nothing. `scripts/lean-differential.ts` runs the Lean model and `planPrints` on 1,000 generated files, and they must agree.

### Lean proof of the $MINTS recount

- [`lean/Recount.lean`](lean/README.md) proves two rules in Lean 4. The paged $MINTS day count equals the rule's count of the chain. The co-signer co-signs only when the recount equals the signed value. `scripts/lean-differential.ts` runs the Lean model and `countSolanaDay` on 1,000 generated chains, and they must agree. `lean.yml` runs both.

### Settlement verification

- [Check a threshold offline](cookbook/verify-settlement) with the original question, a trusted signer file and both reports. Missing evidence and mismatches stop the check.

### City source snapshots

- [Daily counts from three city datasets](README.md#city-source-snapshots) can be checked against the publishers with Node 24. Each successful run saves a dated copy under `snapshots/`. The counts are unsigned.

### Mirror

- $MINTS now waits for a settlement value and a proof day before adding a new period. The [December 8 observation and settlement](README.md#mints-on-december-8-2026) remain separate. The mirror checks the evidence for both and warns on each run. It checks all downloads before writing any files.

### Plugin listing

- The Claude Code plugin is 0.5.0: its description and the marketplace's name every part of Tickerz, not only the indexes, and its support link is https://tickerz.com/support. The count of indexes left the description, so it cannot go stale.

### Skills and cookbook

- `skills/`: six Agent Skills, installed with `npx skills add tickerzhq/tickerz-open`: `tickerz-index` (moved here from the plugin), `verify-a-tickerz-number`, `list-a-market-on-tickerz`, `unusual-trading-terminal`, `forecast-the-next-print` and `request-a-new-number`. The Claude Code plugin (0.4.0) ships the same six, copied by `scripts/sync-plugin-skills.ts`.
- `cookbook/`: eight recipes on the public, keyless API and MCP server: check a signed report with `node:crypto` only, verify a day on Bitcoin and on Base (EAS), list the tickers a market can be built on, Claude with the MCP connector, the OpenAI Responses API with a remote MCP tool, a live README badge, Python with the standard library only, and checking claimed numbers with the typed TypeScript client.
- `test/skills.test.ts` and `test/cookbook.test.ts` check skill frontmatter, the copy rules, the plugin copy, and every recipe offline, including a real signed $LAYOFFS report saved as a fixture. `skills.yml` runs them on pull requests that touch these folders.

## [0.1.0] - 2026-11-24

The first tagged release: everything on main since the repo opened on Oct 4 2026.

### The recount

- An independent recount co-signs every signed Tickerz number. `npm run recount -- JOBS` checks one signed report end to end with no key.
- It also rechecks each of the last 14 days of a daily index, so a day that stopped being the newest is still recounted.
- A read that cannot finish is not a dispute. Base blocks are found by search, and logs are read from nodes that still serve them.
- `$LAYOFFS` is recounted from the Labor Department's file and co-signed.

### Counters and proofs

- `npm run mints` recounts `$MINTS` from the Solana chain.
- `npm run verify -- <day>` checks one day's Bitcoin-timestamped seal. Since 0.1.0 a malformed proof fails its check instead of throwing, and property tests cover the checker on generated inputs.
- `mirror.yml` copies every print into `prints/` and `daily-proofs/` twice a day and fails, writing nothing, if a print already here changed or a period disappeared.

### Forecast v1 and the decision model

- `models/forecast.py`: a walk-forward backtest, a daily model choice and next-print forecasts, display only.
- `models/bandit.py`: a Thompson-sampling bandit over experiment types.
- The models' pip installs are pinned by sha256 (`pip install --require-hashes`).

### Around the numbers

- A Claude Code plugin with the Tickerz MCP server and the tickerz-index skill, installed straight from this repo.
- Desk displays: a TRMNL plugin and a Pixlet app for the Tickerz Close or one index.
- `floor/latest.json`: the company of agents in one public file, for tickerz.com/floor.
- An uptime check on tickerz.com every 15 minutes that opens one issue while anything fails, and IndexNow once a day.

### Security and supply chain

- Every action pinned to a full commit SHA, the least token permission per job, and the jobs that run installed code never hold a write token.
- CodeQL (security-extended), OpenSSF Scorecard, Dependabot with a 7-day cooldown on version updates, and `SECURITY.md` for private reports.
- MIT license.

[Unreleased]: https://github.com/tickerzhq/tickerz-open/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/tickerzhq/tickerz-open/releases/tag/v0.1.0
