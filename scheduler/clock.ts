/**
 * The scheduler as a GitHub Actions job, with no token beyond the job's own GITHUB_TOKEN (.github/workflows/clock.yml).
 *
 * GitHub runs `schedule` events hours late, but a workflow_dispatch sent with GITHUB_TOKEN always starts a run, within
 * seconds. This loop wakes at each tick of TICK (minutes 7, 22, 37 and 52), dispatches what scheduler/worker.ts says is
 * due, and after RUN_FOR starts the next clock run and exits, inside GitHub's 6-hour job limit. clock.yml's concurrency
 * group keeps one clock running and at most one waiting, so a restart cannot start a second chain.
 *
 * Node 24 runs this file as is: no install, so the job that holds `actions: write` runs no installed code.
 * Run: GH_TOKEN=... GITHUB_REPOSITORY=tickerzhq/tickerz-open node scheduler/clock.ts
 */
import { dispatch, due, TICK_MINUTES } from "./worker.ts";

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

export type Clock = {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  dispatch: (file: string) => Promise<void>;
  log: (line: string) => void;
};

/** Tick until `start + RUN_FOR_MS`, then dispatch the next clock run. A failed dispatch is logged, never fatal. */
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
  for (let tick = nextTick(c.now()); tick <= deadline; tick = nextTick(c.now())) {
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
    log: (line) => console.log(line),
  });
}
