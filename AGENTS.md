# AGENTS.md

tickerz-open is the public, recountable part of Tickerz: the daily recount that co-signs the oracle's signed numbers, the $MINTS counter, the checker for the daily Bitcoin-timestamped seal, a mirror of every print, and Forecast v1. TypeScript on Node, plus Python for the models in `models/`.

<!-- tickerz-harness: start. Copied from the product repository's AGENTS.md by npm run harness:sync; an edit here is overwritten. -->
## The company this repository belongs to

Tickerz is verifiable reality for markets and AI. Everything gets a ticker. Tickerz turns data into numbers that markets can be built on. The sources are public records, blockchains it counts itself, and data vendors. Each number is kept as first published, with a timestamped copy nobody can change. Tickerz publishes the number; it never runs the market.

- **Measure (Indexes and the crawler)**, https://tickerz.com/x: counts what people, cities, markets, the planet and the web do, each under a public rule.
- **Predict (Virgil)**, https://tickerz.com/virgil: gives each index with enough history its next number and a range, scored in public against what came in.
- **Prove (The Oracle)**, https://oracle.tickerz.com: signs each new number and timestamps it so anyone can check it. A later revision sits beside the first number, never over it.
- **Express (Tock)**, https://tock.tickerz.com: a language any AI can learn, change and teach to another AI.
- **Learn (Labs)**, https://labs.tickerz.com: tests how intelligence passes from one AI to another.
- **Reach**, https://tickerz.com/connect: how people, agents and markets use all of it.

Say the whole company: it counts the world, forecasts what comes next and proves each new number, for people, agents and markets. Before you describe Tickerz anywhere, read https://tickerz.com/llms.txt. It is built from the live site, so take names and today's counts from there, never from memory.

The public repositories:
- https://github.com/tickerzhq/tock
- https://github.com/tickerzhq/tickerz-open

This repository is public. Nothing from a private repository, a private chat or an unpublished plan goes into a file, a commit or a pull request here. With the private repository tickerzhq/tickerz open too, read its AGENTS.md first: it is the full map, and it wins where the two differ.
<!-- tickerz-harness: end -->

## Commands

Node 20 or later for the runtime ($QUIT's recount needs 22.15, for ZSTD). Use Node 22.12 or later for development and tests, as required by fast-check 5. Python 3.12 for `models/`.

```
npm ci
npm test                       # every test/*.test.ts via scripts/test-all.ts, no network
npm run typecheck              # tsc --noEmit over src, scripts and test
npm run recount -- JOBS        # check one signed report end to end, no key, needs network
npm run replay -- JOBS         # count it from the source's kept answers instead, without asking the source
npm run receipt -- MINTS 2026-12-26   # check one receipt: --forecast, --series ID, --full, or a file
npm run own-recount -- JOBS --key FILE --contact EMAIL   # count again and sign with a key of your own, needs network
npm run verify -- 2026-10-03   # check one day's seal, writes proofs/ (ignored by git)
npm run mints -- 2026-11-17    # recount $MINTS from the Solana chain, takes minutes
npm run gigs -- 2026-10-03     # the retired $GIGS and $WAGE math, kept as history
node --import tsx test/floor.test.ts   # one test file
```

Each test file must print `N passed` as its last line; `scripts/test-all.ts` reads that line to count checks. The `test/*.property.test.ts` files use fast-check to generate inputs. A failure prints the seed and the smallest input that fails. Each property has one minute to finish. An interruption fails the test.

```
pip install -r models/requirements.txt
python3 models/test_forecast.py
python3 models/test_bandit.py
```

`models/requirements-shadow.txt` pulls CPU torch and about 1.3 GB of model weights. Skip it unless the work is on the shadow models.

Both `.txt` files are written by pip-compile from the `.in` file beside them and pin every package with the sha256 of each file. Edit the `.in`, then run the command at the top of the `.txt` from `models/` with Python 3.12 (`pip install pip-tools`), base file first.

## What CI checks on a pull request

- `codeql.yml`: CodeQL (security-extended) on the workflows, the TypeScript and the Python, on every PR to main.
- `floor.yml`: `node --import tsx test/floor.test.ts`, only when `floor/` or that test changes.
- `skills.yml`: `npx tsc --noEmit`, `test/skills.test.ts` and `test/cookbook.test.ts`, only when `skills/`, `cookbook/`, `plugin/` or those tests change.
- `lean.yml`: `lake build` in `lean/` (every proof checked), the axiom check, `scripts/proof-mutants.mjs` (a wrong program every proof accepts fails, unless `lean/mutants.json` says why it is harmless) and `scripts/lean-differential.ts`, only when `lean/`, that script, `oracle/src/lib/oracle/recount.ts`, `cosign.ts`, `oracle/src/lib/indices/fetchers.ts`, `scripts/mirror.ts`, `src/seal.ts`, `evm/settle.ts`, `evm/recounts.ts`, `evm/test/fixtures/ranges.json`, `src/keyset.ts`, `src/keysetSettle.ts` or what its cases are made with change. A change to the $MINTS count, the co-sign rule, the mirror's check, the first print, the seal check or what a question pays must keep the Lean models and their proofs in step.
- `keys.yml`: `npx tsc --noEmit`, `test/keyset.test.ts`, `test/own-recount.test.ts` and the key rehearsal, only when the key list, the recount with a key of your own, the signature log, `evm/settle.ts` or what the tests are made with changes. After a change to `test/keyset-make.ts` or `scripts/key-drill.ts`, run `npx tsx test/keyset-make.ts`.
- `solana.yml`: `solana/` compiled with the pinned Solana release, then its own typecheck and tests, only when it changes. `solana/test/vendor/metadao` is MetaDAO's program under its own license, for tests only.
- `pi-roam.yml`: the plugin in `pi-roam/`, on Node 26: `npm run check`, `npm test` and `npm run test:page` in that folder, only when it changes.
- `bandit.yml`: `python models/test_bandit.py` and a ranking of `models/bandit_sample.md`, only when `models/bandit*` changes. "bandit" is the decision model, not the Bandit linter.

Nothing in CI runs the whole of `npm test` or `models/test_forecast.py`. Run them yourself before opening a PR; the PR template asks for them. No status check is required to merge.

## Scheduled jobs that push to main

- `mirror.yml`, 01:40 and 13:40 UTC: copies the prints from tickerz.com into `prints/`, `daily-proofs/` and `sealed-forecasts/` with `node scripts/mirror.ts` (Node 24 runs the TypeScript directly, no install). It fails and writes nothing if a first print already here changed or a period disappeared.
- `source-snapshots.yml`, 03:23 UTC: reads three CC0 city datasets and commits unsigned counts under `snapshots/`. Run `node scripts/source-snapshots.ts verify` with Node 24 to check the archive offline. Never edit the dated files by hand.
- `senses.yml`, 02:20, 10:20 and every hour from 11:00 to 15:00 UTC: runs `senses/count.py` (Python 3.12, `senses/requirements.txt`) and commits new lines to `senses/*.csv`. A line on file never changes; the job fails if one would. Tests: `python senses/test_count.py`.
- `sdk-drift.yml`, 06:41 UTC: reads tickerz.com/openapi.json once. When it differs from `cli/openapi.json`, `cli/release/update.mjs` regenerates both clients, picks the version and writes the changelog line; the job tests both, commits `cli/` and starts `cli-release.yml`. It stops and keeps one issue labelled `sdk-drift` open when oasdiff finds a breaking change, a name in the spec is not a name (`cli/codegen/names.mjs`) or a test fails. It also starts the release of any version on main that is not out yet.
- `forecast.yml`, 14:10 UTC: runs `models/forecast.py` and commits `forecasts/`.
- `cosign.yml`, 16:40 UTC: runs `oracle/scripts/cosign.ts` and commits `cosigns/`, `disputes/`, `late/` and `finals/`.
- `signature-log.yml`, each time `cosign.yml` has run: runs `scripts/signature-log.ts` and commits `signatures/`. It pushes only one new file that follows the last one, and proofs that Bitcoin now holds.

GitHub starts these `schedule` runs hours late, or drops them: in the two weeks to Dec 15 2026, uptime.yml ran 27 times of 1,344, and the daily jobs started a median of 7 to 8 hours late. `clock.yml` starts each one on time with `workflow_dispatch`, which its own GITHUB_TOKEN may send: `scheduler/clock.ts` ticks every 15 minutes for 5 h 40 min, then starts the next clock run. `scheduler/worker.ts` holds the timetable, and can also run as a Cloudflare Worker. Each job is safe to run twice. `test/scheduler.test.ts` fails if a workflow's cron changes without `scheduler/worker.ts`.

So main moves several times a day. Fetch and rebase before pushing, and expect a PR branch to fall behind.

Other schedules commit nothing: `clock.yml` always running (above; `clock-watch.yml` starts it again after any `uptime`, `codeql` or `scorecard` run that finds no clock running or queued), `uptime.yml` every 15 minutes (it opens one issue labelled `uptime` while tickerz.com fails a check and closes it on the first clean run), `indexnow.yml` daily, `codeql.yml` and `scorecard.yml` weekly. Dependabot opens grouped update PRs on Mondays.

The SDKs in `cli/` are released from here. `cli-release.yml` publishes to npm and PyPI by itself when a new version number merges to main, and `sdk-drift.yml` moves the version by itself when the API changes (founder, Dec 29 2026: "All of these things need to be AUTOMATIC"). Move it by hand only for a change to the SDK's own code that is ready to release, in all five files `cli/release/version.sh` and `cli/node/test/release.test.mjs` check, with its section in `cli/CHANGELOG.md`. `node cli/release/update.test.mjs` tests the update. Nothing else deploys from here; only main is supported. The tickerz.com site is not in this repo. The Claude Code plugin in `plugin/` (listed by `.claude-plugin/marketplace.json`) is installed straight from this repo, so a change there reaches users when it merges.

## Gotchas

- Never edit by hand: `prints/`, `daily-proofs/`, `sealed-forecasts/`, `cosigns/`, `disputes/`, `late/*.json`, `finals/`, `signatures/`, `forecasts/` and `floor/*.json`. Jobs write them, and a PR that changes them is closed.
- `outcomes/*.json` are Tickerz's answers to the disputes. They are copied from production with `oracle/`, never written here. `test/outcomes.test.ts` fails when a dispute more than 7 days old has none.
- `python3 models/forecast.py --dry` reads tickerz.com and rewrites `forecasts/latest.json` (and `shadow.json`). Discard that change before committing.
- `skills/` is the source of the agent skills. `plugin/skills/` is a copy, because Claude Code refuses a plugin path or symlink that leads outside the plugin folder. `skills.json` holds the same skills in one file, and tickerz.com/mcp reads them from main every ten minutes, so a merge here reaches people's agents. After any change to `skills/`, run `npx tsx scripts/sync-plugin-skills.ts`, which writes both. `test/skills.test.ts` fails while they differ.
- `cookbook/` recipes use only the public, keyless API and MCP server. A recipe that calls an LLM reads the reader's key from the environment and is only parsed in tests, never run. Sample output in a recipe README is real output, labelled with the day it was run.
- `oracle/` is copied from Tickerz's production code, so the public recount is exactly the code that co-signs. A change there needs an issue first and has to land in both places. `tsconfig.json` does not include `oracle/`, so `npm run typecheck` checks only the oracle files `test/recount.property.test.ts` imports.
- `test/fixtures/receipt-mints-*.json`, `receipt-forecast-*.json` and `receipt-factory-*.json` are copied from Tickerz's repo with `oracle/`. They hold the answer Tickerz's verifier gives to each check. A changed check in `src/receipt.ts` has to land in both places.
- The cosign job's key and RPC URL (`TICKERZ_COSIGNER_KEY`, `SOLANA_RPC_URL`) exist only as Actions secrets. Never print, log or commit a key, token or private address. `npm run recount` needs no key and uses the public Solana RPC unless `SOLANA_RPC_URL` is set.
- Keep the workflow shape: actions pinned to a full commit SHA with a version comment, `npm ci` and `pip install --require-hashes` for installs, the least token permission per job, and the job that runs installed code never holds a write token (a separate commit job pushes). OpenSSF Scorecard grades this.
- A fix to a counter, the seal check, the recount or the mirror comes with a test that fails before it and passes after.
- A number in the docs comes from a file here or the public API, never from memory.
- Docs and commit messages: plain English, short sentences, numbers first, no em or en dashes, no exclamation marks, no hype words (`CONTRIBUTING.md`).
- Security problems are reported privately as `SECURITY.md` says, never in a public issue.
