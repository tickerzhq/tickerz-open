# Scheduler

Starts this repo's scheduled workflows on time. It runs one of two ways, with the same timetable (`worker.ts`):

- **`clock.yml`, running now.** A GitHub Actions job that needs no token beyond its own `GITHUB_TOKEN`. A `workflow_dispatch` sent with that token always starts a run. `clock.ts` wakes at minutes 7, 22, 37 and 52 and dispatches what is due. After 5 h 40 min it starts the next clock run and exits, inside GitHub's 6-hour job limit. The concurrency group `clock` keeps one clock running. Its own `schedule`, every hour, only restarts the chain if it breaks, and a clock that starts after a gap first runs the daily jobs the gap missed. To stop it on purpose, disable the workflow: a cancelled run comes back. The repo is public, so the runner minutes are free. The job installs nothing, so the job that holds `actions: write` runs no installed code.
- **`clock-watch.yml`, the net.** After each `uptime`, `codeql` and `scorecard` run it reads the clock's runs and starts `clock.yml` when none is running or queued. It has no schedule of its own, and it comes before the clock's own hourly `schedule`, which GitHub starts late. To stop the clock on purpose, disable `clock.yml`: this job cannot start a disabled workflow. tickerz.com's hourly watcher also reads the run lists and names a stopped clock, or a recount not started by 17:40 UTC, in its email and on /status.
- **A Cloudflare Worker, optional.** It does the same from outside GitHub, so it keeps working if GitHub Actions itself is down. It needs a GitHub token and a Cloudflare account: see "Set it up" below.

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

The timetable is the same for both. The Worker's `worker.ts` has one Cron Trigger, at minutes 7, 22, 37 and 52 of every hour. On each tick it calls `workflow_dispatch` on main for:

- `uptime.yml`, every tick;
- each daily job once a day, on the first tick at or after its cron time: `mirror.yml` (01:40, 13:40), `source-snapshots.yml` (03:23), `sdk-drift.yml` (06:41), `forecast.yml` (14:10), `indexnow.yml` (16:25), `cosign.yml` (16:40) and `senses.yml` (02:20, 10:20 and each hour from 11:00 to 15:00).

The workflows keep their own `schedule` lines, so a job still runs if the Worker stops. A job can then run twice in a day, and each one is safe to:

- the mirror writes only new prints;
- the snapshots save once a day and say "Already saved today";
- the co-signer skips a report it already co-signed or disputed;
- the forecast keeps only the first forecast for a period and one model choice a day;
- the senses add a day or a look once;
- IndexNow pings again.

`test/scheduler.test.ts` checks the Worker's table against each workflow's cron lines, so the two cannot drift apart. It also checks that each daily slot starts once a day, within 15 minutes, and that the token appears only in the Authorization header.

## Set up the Worker (optional)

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

To start or restart the clock by hand: Actions, clock, Run workflow. Or `gh workflow run clock.yml -R tickerzhq/tickerz-open`.
