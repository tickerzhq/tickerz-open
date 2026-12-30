# Recount with a key of your own

Tickerz holds both of its keys: the one that signs a number, and the one that signs its public recount. This command counts a number again from its source on your machine and signs it with a key only you hold. You can then refuse any number your own key did not sign.

It works for the indexes Tickerz's own recount reads from their source, except the ones Tickerz counts itself in this repo, where you would read Tickerz's answer back. The command names those and stops.

## Make a key

You need Node 20 or newer.

```
git clone https://github.com/tickerzhq/tickerz-open && cd tickerz-open
npm ci
npm run own-recount -- --new-key ~/recount-key.json
```

It prints the key's public address, `YOUR_KEY` below, which you can give to anyone. Keep the file secret and outside this folder. Use the key for nothing else, and never send money to it.

## Run it

```
npm run own-recount -- JOBS TSA --key ~/recount-key.json --contact you@example.com
npm run own-recount -- JOBS:2026-11-01 --key ~/recount-key.json --contact you@example.com
```

`JOBS` and `TSA` are tickers, listed at [tickerz.com/x](https://tickerz.com/x). A date names a period as its page does: a month by its first day, a week by its last. `--contact` takes your email address or web page. Each source is told who is asking, and that is you. tickerz.com is not given it. Without a date, the command looks at the newest signed numbers of the indexes you name, at most 50 in a run. To reach an older one, name its period.

A number is provisional when Tickerz first signs it, and final about a day later.

| Your count | What it writes in `recounts/YOUR_KEY/` |
|---|---|
| Equal | Your signature on the provisional report, in `cosigns/`. Once the number is final, your signature on the final report too, in `finals/`, one a period |
| Another number within 6 hours of signing, 2 for an hourly one | Both numbers in `disputes/`, and no signature |
| Another number after that, when the source can change | Both numbers in `late/`, and no signature: the source may have changed since |
| None, because the source did not answer | Nothing |

Your key signs one value for a number. If a new report of the same number comes with another value, or your own counts of it differ, the command says so and signs nothing for it.

Exit code 0: no problem. 1: a problem, listed under PROBLEMS. 2: bad arguments, key or index.

Tickerz signs at about 15:10 UTC. Run the command from your own scheduler at about 15:40 UTC and again at about 20:40 UTC, so that a different count is in time to be a dispute. One run at a time can use a key.

You run Tickerz's code with your key, so choose the commit you run. Read what changed before you move to a newer one.

## Hold a number to it

```
npm run receipt -- JOBS 2026-11-01 --recount YOUR_KEY
npm run receipt -- receipt.json --recount YOUR_KEY --recount tickerz --recounts path/to/recounts
```

A receipt is refused unless every key you name signed it. For a final number, only a signature on that final report counts. `--recounts` is the folder with the files, `recounts` if you leave it out.

```
npm run -s settle -- reports JOBS 2026-11-01 > reports.json
npm run settle -- question.json reports.json --recount YOUR_KEY --recount tickerz
```

Write `question.json` like [evm/settle-question.json](../evm/settle-question.json), about the number in your reports: its ticker, its rule, its period and its decimals. Give it a deadline that has not passed. A signature made after a question's deadline is too late for it. Your signature counts from the time in its file, and the answer is fixed 24 hours after it. A yes or no question pays only when every key you name gives the same answer.

A market on a chain can hold your key too: [evm/README.md](../evm/README.md#carry-one) prints the transactions that deploy contracts with your key fixed in them. No contract here has been audited. [On Solana](../solana/README.md) another key needs its own build of the program.

Settling a market on a Tickerz number still takes the [settlement license](https://tickerz.com/terms/settlement-license).

## On GitHub

[recount.yml](recount.yml) runs the command in a repo or fork of yours, and keeps the signatures there.

1. Copy it to `.github/workflows/` on your default branch, and put in the full SHA of the tickerz-open commit you have read.
2. In the repo's settings, make an environment named `own-recount` and limit it to your default branch by name. Put the text of the key file in it as the secret `RECOUNT_KEY`. As a repository secret, anyone who can push a branch could read it. On GitHub Free, only public repos have environment secrets.
3. Add two variables: `RECOUNT_INDEXES`, such as `JOBS CPI TSA`, and `RECOUNT_CONTACT`. The log shows both, and in a public repo anyone can read it.
4. Start it by hand, or take the `#` off the schedule lines. GitHub can start scheduled runs hours late, which can make a different count late. It turns schedules off in a new fork of a public repo, and in a public repo with no activity for 60 days.
5. To use the signatures on your machine, pull that repo and add `--recounts path/to/it/recounts` to the commands above.

If the job named `commit` fails, run that job again before the next run starts. Until it passes, your repo does not hold what the key signed, and the next run could sign another final report for the same period.

## What it shows and does not

- **You need not trust Tickerz's recount key. You still trust its code.** Your count uses the same code and the same public source. A mistake in that code, in the rule or at the source passes both counts. [cre/tickerz-recount](../cre/tickerz-recount/README.md) has separately written counters for three series.
- **A signature does not prove that anyone counted, when, or with which code.** The time in a file is the word of whoever wrote it. If you rely on someone else's key, agree when and where their files are published, or use a contract, which goes by when a signature arrives.
- **Two keys are two parties only if two parties hold them.** This command cannot tell.
- **Tickerz can still stop a payment.** It can keep a number from coming out or becoming final, or sign a correction in the day after it. But nothing pays unless your key signed it.
- **Do not lose the folder.** It is what stops your key from signing two final reports for one period.
