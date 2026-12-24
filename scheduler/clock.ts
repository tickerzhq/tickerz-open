/**
 * The scheduler as a GitHub Actions job, with no token beyond the job's own GITHUB_TOKEN (.github/workflows/clock.yml).
 *
 * GitHub runs `schedule` events hours late, but a workflow_dispatch sent with GITHUB_TOKEN always starts a run, within
 * seconds. This loop wakes at each tick of TICK (minutes 7, 22, 37 and 52), dispatches what scheduler/worker.ts says is
 * due, and after RUN_FOR starts the next clock run and exits, inside GitHub's 6-hour job limit. clock.yml's concurrency
 * group keeps one clock running and at most one waiting, so a restart cannot start a second chain.
 *
 * A clock that starts after a gap first runs the day's jobs that gap missed (missedJobs). On Dec 24 2026 two clock runs
 * were cancelled before 14:00, nothing dispatched the 16:40 co-sign, and it waited for a run by hand.
 *
 * Node 24 runs this file as is: no install, so the job that holds `actions: write` runs no installed code.
 * Run: GH_TOKEN=... GITHUB_REPOSITORY=tickerzhq/tickerz-open node scheduler/clock.ts
 */
import { DAILY, dispatch, due, REPO, TICK_MINUTES } from "./worker.ts";

/** How long one clock run keeps ticking before it hands over to the next one. */
export const RUN_FOR_MS = 5 * 60 * 60_000 + 40 * 60_000;
export const CLOCK = "clock.yml";
const FIRST_TICK_MINUTE = 7;

/** The first tick strictly after `now`: minute 7, 22, 37 or 52 of an hour, UTC, on the whole minute. */
export function nextTick(now: number): number {
  const minute = 60_000;
  const step = TICK_MINUTES * minute;
  const offset = FIRST_TICK_MINUTE * minute;
  return Math.floor((now - offset) / step) * step + offset + step;
}

const DAY_MS = 24 * 60 * 60_000;

/**
 * The newest slot of a daily job that no tick from `now` on will start, as ms. The next tick covers the slots of the
 * 15 minutes before it (worker.ts due), so those are left to it.
 */
export function lastSlot(times: readonly string[], now: number): number {
  const before = nextTick(now) - TICK_MINUTES * 60_000;
  const midnight = Math.floor(before / DAY_MS) * DAY_MS;
  return Math.max(...times.map((t) => {
    const at = midnight + (Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))) * 60_000;
    return at <= before ? at : at - DAY_MS;
  }));
}

/** When a workflow last ran, ms, and null when it never did. A run that was cancelled or never started does not count. */
export type LastRun = (file: string) => Promise<number | null>;

/** The daily jobs whose newest slot has passed with no run since. One that cannot be read is logged and left alone. */
export async function missedJobs(now: number, lastRun: LastRun, log: (line: string) => void): Promise<string[]> {
  const missed: string[] = [];
  for (const [file, times] of Object.entries(DAILY)) {
    try {
      const last = await lastRun(file);
      if (last === null || last < lastSlot(times, now)) missed.push(file);
    } catch (e) {
      log(`::warning::${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return missed;
}

/** The newest run of `file` on GitHub that ran or is running. Throws on anything but an answer, without the token. */
export async function githubLastRun(file: string, token: string, fetchImpl: typeof fetch = fetch): Promise<number | null> {
  const res = await fetchImpl(`https://api.github.com/repos/${REPO}/actions/workflows/${file}/runs?branch=main&per_page=20`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "tickerz-scheduler" },
  });
  if (res.status !== 200) throw new Error(`${file} runs: HTTP ${res.status}`);
  const { workflow_runs: runs } = (await res.json()) as { workflow_runs?: { created_at: string; conclusion: string | null }[] };
  if (!Array.isArray(runs)) throw new Error(`${file} runs: no list`);
  const ran = runs.filter((r) => r.conclusion !== "cancelled" && r.conclusion !== "startup_failure").map((r) => Date.parse(r.created_at));
  return ran.length ? Math.max(...ran) : null;
}

export type Clock = {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  dispatch: (file: string) => Promise<void>;
  lastRun: LastRun;
  log: (line: string) => void;
};

/** Run what a gap missed, then tick until `start + RUN_FOR_MS`, then dispatch the next clock run. A failed dispatch is logged, never fatal. */
export async function runClock(c: Clock, runForMs = RUN_FOR_MS): Promise<{ ticks: number; failures: number }> {
  const deadline = c.now() + runForMs;
  let ticks = 0;
  let failures = 0;
  const send = async (file: string) => {
    try {
      await c.dispatch(file);
      return true;
    } catch (e) {
      failures++;
      c.log(`::warning::${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  };
  // The first tick is fixed before the check: one passed while GitHub answers still runs, right after it.
  const start = c.now();
  const missed = await missedJobs(start, c.lastRun, c.log);
  for (const file of missed) await send(file);
  if (missed.length) c.log(`missed while no clock ran: ${missed.join(", ")}`);
  for (let tick = nextTick(start); tick <= deadline; tick = nextTick(c.now())) {
    await c.sleep(Math.max(0, tick - c.now()));
    const files = due(tick);
    const ok = await Promise.all(files.map(send));
    ticks++;
    c.log(`${new Date(tick).toISOString()}: ${files.map((f, i) => (ok[i] ? f : `${f} (failed)`)).join(", ")}`);
  }
  // Hand over: the next run waits in the concurrency group until this one ends, then starts ticking.
  if (!(await send(CLOCK))) throw new Error("could not start the next clock run");
  c.log(`started the next ${CLOCK} run`);
  return { ticks, failures };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const token = process.env.GH_TOKEN ?? "";
  if (!token) throw new Error("GH_TOKEN is not set");
  await runClock({
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    dispatch: (file) => dispatch(file, token),
    lastRun: (file) => githubLastRun(file, token),
    log: (line) => console.log(line),
  });
}
