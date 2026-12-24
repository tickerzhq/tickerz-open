# Tickerz numbers

A plugin for [Pi Roam](https://github.com/earendil-works/pi/tree/main/apps/roam) that follows a public number such as $JOBS or $CPI. Your Pi rebuilds the report's hash and checks the Ed25519 signature against the Tickerz publisher key before it shows the number. A number that fails the check is refused, and the last good one stays.

## Install

Needs Pi Roam 1.11 or later, running.

```sh
git clone https://github.com/tickerzhq/tickerz-open
pi-roam plugin install ./tickerz-open/pi-roam
```

Then make a Number in a workspace, type a ticker and press Follow. It reads once per press. No account and no key.

## For agents

Three tools: `tickerz__numbers__number__make`, `__follow` and `__read`. `follow` answers the value with its unit, period, status and hash. A provisional number can still change.

## Work on it

Node 26.15.1 or later.

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run test:page
```

`test/jobs-receipt.json` is the answer tickerz.com gave for $JOBS on 2026-12-24.
