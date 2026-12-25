/**
 * Starts this repo's scheduled workflows on time, from a Cloudflare Worker.
 *
 * GitHub runs `schedule` events late or not at all under load. In the two weeks to Dec 15 2026, uptime.yml (every 15
 * minutes, 1,344 slots) ran 27 times, and the daily jobs started a median of 7 to 8 hours after their cron time.
 * A workflow_dispatch call starts a run within seconds. This Worker fires every 15 minutes and dispatches:
 *   - uptime.yml on every tick;
 *   - each daily job once a day, on the first tick at or after its cron time in .github/workflows.
 * The workflows keep their own `schedule` lines as a fallback. Every job is safe to run twice (scheduler/README.md).
 *
 * One Cron Trigger: the Workers Free plan allows 5 per account. The only secret is GITHUB_TOKEN, a fine-grained token
 * for this repository with Actions read and write. It never leaves the Authorization header and is never logged.
 * test/scheduler.test.ts checks the table below against the workflows' cron lines.
 */

export const REPO = "tickerzhq/tickerz-open";
/** The Worker's one Cron Trigger. Must match wrangler.toml and uptime.yml character for character. */
export const TICK = "7,22,37,52 * * * *";
export const TICK_MINUTES = 15;
/** Dispatched on every tick. */
export const EVERY_TICK = ["uptime.yml"];
/** Daily jobs and their cron times (UTC, "HH:MM"), as in each workflow's `schedule`. */
export const DAILY: Record<string, string[]> = {
  "mirror.yml": ["01:40", "13:40"],
  "source-snapshots.yml": ["03:23"],
  "sdk-drift.yml": ["06:41"],
  "forecast.yml": ["14:10"],
  "indexnow.yml": ["16:25"],
  "cosign.yml": ["16:40"],
  "tls-notary.yml": ["21:21"],
  "senses.yml": ["02:20", "10:20", "11:00", "12:00", "13:00", "14:00", "15:00"],
};

const minuteOfDay = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The workflows to dispatch on the tick scheduled at `scheduledTime` (ms since the epoch, UTC). */
export function due(scheduledTime: number): string[] {
  const d = new Date(scheduledTime);
  const now = d.getUTCHours() * 60 + d.getUTCMinutes();
  const daily = Object.entries(DAILY)
    // A cron time belongs to the first tick at or after it: the tick whose last 15 minutes contain it.
    .filter(([, times]) => times.some((t) => (now - minuteOfDay(t) + 1440) % 1440 < TICK_MINUTES))
    .map(([file]) => file);
  return [...EVERY_TICK, ...daily];
}

export type Env = { GITHUB_TOKEN: string };

/** POST .../actions/workflows/<file>/dispatches on main. Throws on anything but 2xx, without the token. */
export async function dispatch(file: string, token: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const res = await fetchImpl(`https://api.github.com/repos/${REPO}/actions/workflows/${file}/dispatches`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "tickerz-scheduler",
      "content-type": "application/json",
    },
    body: JSON.stringify({ ref: "main" }),
  });
  if (res.status < 200 || res.status > 299) throw new Error(`${file}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
}

/** Dispatch every due workflow. One failure does not stop the others; any failure fails the invocation. */
export async function run(scheduledTime: number, env: Env, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  if (!env.GITHUB_TOKEN) throw new Error("GITHUB_TOKEN is not set: npx wrangler secret put GITHUB_TOKEN");
  const files = due(scheduledTime);
  const results = await Promise.allSettled(files.map((f) => dispatch(f, env.GITHUB_TOKEN, fetchImpl)));
  const failed = results.flatMap((r) => (r.status === "rejected" ? [String(r.reason instanceof Error ? r.reason.message : r.reason)] : []));
  console.log(`${new Date(scheduledTime).toISOString()}: dispatched ${files.join(", ")}`);
  if (failed.length) throw new Error(failed.join("; "));
  return files;
}

export default {
  async scheduled(controller: { cron: string; scheduledTime: number }, env: Env): Promise<void> {
    if (controller.cron !== TICK) throw new Error(`unexpected cron ${controller.cron}`);
    await run(controller.scheduledTime, env);
  },
};
