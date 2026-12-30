# Recount with a key of your own

Tickerz holds both of its keys: the one that signs a number, and the one that signs its public recount. This command counts a number again from its source on your machine and signs it with a key only you hold. You can then refuse any number your own key did not sign.

It works for the indexes Tickerz's own recount reads from their source, except the ones Tickerz counts itself in this repo, where you would read Tickerz's answer back. The command names those and stops.

## Make a key

```
npm ci
npm run own-recount -- --new-key ~/recount-key.json
```

It prints the key's public address, which you can give to anyone. Keep the file secret and outside this folder. Use the key for nothing else, and never send money to it.

## Run it

```
npm run own-recount -- JOBS TSA --key ~/recount-key.json --contact you@example.com
npm run own-recount -- JOBS:2026-11-01 --key ~/recount-key.json --contact you@example.com
```

`--contact` takes your email address or web page. Each source is told who is asking, and that is you. tickerz.com is not given it. Without a date, the command looks at the index's newest signed numbers, 50 in a run.

| Your count | What it writes in `recounts/YOUR_KEY/` |
|---|---|
| Equal | Your signature on the provisional report, in `cosigns/`. Once the number is final, your signature on the final report too, in `finals/`, one a period |
| Another number within 6 hours of signing (2 for an hourly number) | Both numbers in `disputes/`, and no signature |
| Another number after that | Both numbers in `late/`, and no signature: the source may have changed since |
| None, because the source did not answer | Nothing |

Exit code 0: every number was looked at, and each one counted was equal. 1: a problem, listed under PROBLEMS. 2: bad arguments, key or index.

Tickerz signs at about 15:10 UTC, and a number is final about a day later. Run it from your own scheduler near 15:40 UTC and again near 20:40 UTC, so that a different count is in time to be a dispute.

You run Tickerz's code with your key, so choose the commit you run. Read what changed before you move to a newer one.

## Hold a number to it

```
npm run receipt -- JOBS 2026-11-01 --recount YOUR_KEY
npm run receipt -- receipt.json --recount YOUR_KEY --recount tickerz --recounts path/to/recounts
```

A receipt is refused unless every key you name signed it. For a final number, only a signature on that final report counts. `--recounts` is the folder with the files, `recounts` if you leave it out.

```
npm run -s settle -- reports JOBS 2026-11-01 > reports.json
npm run settle -- evm/settle-question.json reports.json --recount YOUR_KEY --recount tickerz
```

A yes or no question pays only when every key you name gives the same answer. Your signature counts from the time in its file, so one made after the question's deadline is too late.

A market on a chain can hold your key too: [evm/README.md](../evm/README.md#carry-one) prints contracts with your key fixed in them. They are not deployed and not audited. To demand two keys, deploy a set for each and have the market pay only when both resolvers give the same answer. [On Solana](../solana/README.md) another key needs its own build of the program.

Settling a market on a Tickerz number still takes the [settlement license](https://tickerz.com/terms/settlement-license).

## On GitHub

[recount.yml](recount.yml) runs the command in a repo or fork of yours, and keeps the signatures there.

1. Copy it to `.github/workflows/` on your default branch, and put in the full SHA of the tickerz-open commit you have read.
2. In the repo's settings, make an environment named `own-recount` and limit it to your default branch by name. Put the text of the key file in it as the secret `RECOUNT_KEY`. As a repository secret, anyone who can push a branch could read it. On GitHub Free, only public repos have environment secrets.
3. Add two variables: `RECOUNT_INDEXES`, such as `JOBS CPI TSA`, and `RECOUNT_CONTACT`. The log shows both, and in a public repo anyone can read it.
4. Start it by hand, or take the `#` off the two schedule lines. GitHub can start scheduled runs hours late, which can make a different count late. It turns schedules off in a new fork of a public repo, and in a public repo with no activity for 60 days.

## What it shows and does not

- **It takes away the need to trust Tickerz's keys, not Tickerz's code.** Your count uses the same code and the same public source. A mistake in that code, in the rule or at the source passes both counts. [cre/tickerz-recount](../cre/tickerz-recount/README.md) has separately written counters for three series.
- **A signature does not prove that anyone counted, when, or with which code.** The time in a file is the word of whoever wrote it. If you rely on someone else's key, agree when and where their files are published, or use a contract, which goes by when a signature arrives.
- **Two keys are two parties only if two parties hold them.** This command cannot tell.
- **Tickerz can still stop a payment.** It can keep a number from coming out or becoming final, or sign a correction in the day after it. It cannot make a false number pay while your own key is one you demand.
- **A number whose source changed before you counted cannot be signed by you.**
- **Do not lose the folder.** It is what stops your key from signing two final reports for one period.
