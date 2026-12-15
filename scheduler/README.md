# Scheduler

A Cloudflare Worker that starts this repo's scheduled workflows on time.

## Why

GitHub runs `schedule` events late, or drops them, when Actions is under load. This repo's run records, read on Dec 15 2026:

| Workflow | Asked for | What happened |
|---|---|---|
| `uptime.yml` | every 15 minutes, 1,344 runs in 14 days | 27 runs in 14 days, 12 in the last 7 |
| `cosign.yml` | 16:40 UTC daily | started a median of 7.5 hours late, up to 21.4 |
| `forecast.yml` | 14:10 UTC daily | a median of 8.5 hours late, up to 22.2 |
| `indexnow.yml` | 16:25 UTC daily | a median of 8.1 hours late |
| `mirror.yml` | 01:40 and 13:40 UTC | a median of 7.6 hours late |

GitHub's docs say a `schedule` event "can be delayed during periods of high loads" and that "some queued jobs may be dropped". A `workflow_dispatch` call starts a run within seconds.

## What it does

`worker.ts` has one Cron Trigger, at minutes 7, 22, 37 and 52 of every hour. On each tick it calls `workflow_dispatch` on main for:

- `uptime.yml`, every tick;
- each daily job once a day, on the first tick at or after its cron time: `mirror.yml` (01:40, 13:40), `source-snapshots.yml` (03:23), `sdk-drift.yml` (06:41), `forecast.yml` (14:10), `indexnow.yml` (16:25) and `cosign.yml` (16:40).

The workflows keep their own `schedule` lines, so a job still runs if the Worker stops. A job can then run twice in a day, and each one is safe to:

- the mirror writes only new prints;
- the snapshots save once a day and say "Already saved today";
- the co-signer skips a report it already co-signed or disputed;
- the forecast keeps only the first forecast for a period and one model choice a day;
- IndexNow pings again.

`test/scheduler.test.ts` checks the Worker's table against each workflow's cron lines, so the two cannot drift apart. It also checks that each daily slot starts once a day, within 15 minutes, and that the token appears only in the Authorization header.

## Set it up

It uses one of the 5 Cron Triggers a Workers Free account has.

1. Make a fine-grained GitHub token. Limit it to the repository `tickerzhq/tickerz-open`, with one permission: Actions, read and write. Give it an expiry and put a reminder before it.
2. From this folder, with a Cloudflare account:

   ```
   npx wrangler@4.169.1 login
   npx wrangler@4.169.1 secret put GITHUB_TOKEN    # paste the token when asked
   npx wrangler@4.169.1 deploy
   ```

3. Check it. Within 15 minutes, a run of `uptime.yml` with the event `workflow_dispatch` appears in the Actions tab. The Worker's Cron Events in the Cloudflare dashboard show each tick, and a failed dispatch fails the tick there.

`npx wrangler@4.169.1 deploy --dry-run` bundles the Worker without an account: 2.46 KiB.
