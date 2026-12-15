/**
 * The Cloudflare Worker that starts the scheduled workflows on time (scheduler/worker.ts). Its table must match the
 * workflows' own cron lines, each daily job must start exactly once a day within 15 minutes of its cron time, and a
 * dispatch must be the GitHub call it claims, with the token only in the Authorization header. No network.
 * Run: node --import tsx test/scheduler.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker, { DAILY, EVERY_TICK, REPO, TICK, TICK_MINUTES, due, run } from "../scheduler/worker";
import { CLOCK, RUN_FOR_MS, nextTick, runClock } from "../scheduler/clock";

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`ok ${name}`);
}

const workflow = (file: string) => readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8");
const crons = (file: string) => [...workflow(file).matchAll(/- cron: "([^"]+)"/g)].map((m) => m[1]);
const DAY = Date.parse("2026-12-15T00:00:00Z");
/** Every tick of one UTC day, at minutes 7, 22, 37 and 52. */
const ticks = Array.from({ length: 96 }, (_, i) => DAY + (Math.floor(i / 4) * 60 + [7, 22, 37, 52][i % 4]) * 60_000);

await check("the daily table matches each workflow's own cron lines", () => {
  for (const [file, times] of Object.entries(DAILY)) {
    const fromYml = crons(file).map((c) => {
      const m = c.match(/^(\d+) (\d+) \* \* \*$/);
      assert.ok(m, `${file}: expected a daily cron, got ${c}`);
      return `${m[2].padStart(2, "0")}:${m[1].padStart(2, "0")}`;
    });
    assert.deepEqual([...times].sort(), fromYml.sort(), file);
  }
});

await check("the Worker's trigger is the uptime cron, in wrangler.toml and uptime.yml alike", () => {
  assert.deepEqual(crons("uptime.yml"), [TICK]);
  const toml = readFileSync(new URL("../scheduler/wrangler.toml", import.meta.url), "utf8");
  assert.ok(toml.includes(`crons = ["${TICK}"]`), "wrangler.toml crons must be exactly [TICK]");
});

await check("every workflow the Worker starts accepts workflow_dispatch", () => {
  for (const file of [...EVERY_TICK, ...Object.keys(DAILY), CLOCK]) assert.match(workflow(file), /^\s+workflow_dispatch:/m, file);
});

await check("over one day: uptime on all 96 ticks, each daily slot once, within 15 minutes after its cron time", () => {
  const runs = new Map<string, number[]>();
  for (const t of ticks) for (const f of due(t)) runs.set(f, [...(runs.get(f) ?? []), t]);
  assert.equal(runs.get("uptime.yml")?.length, 96);
  for (const [file, times] of Object.entries(DAILY)) {
    const got = runs.get(file) ?? [];
    assert.equal(got.length, times.length, file);
    for (const hhmm of times) {
      const slot = DAY + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60_000;
      const hit = got.filter((t) => t >= slot && t - slot < TICK_MINUTES * 60_000);
      assert.equal(hit.length, 1, `${file} ${hhmm}`);
    }
  }
});

await check("a tick on the cron minute itself starts the job then, not 15 minutes later", () => {
  // 13:52 covers 13:38 to 13:52, so the 13:40 mirror starts at 13:52; 13:37 covers 13:23 to 13:37.
  assert.ok(due(Date.parse("2026-12-15T13:52:00Z")).includes("mirror.yml"));
  assert.ok(!due(Date.parse("2026-12-15T13:37:00Z")).includes("mirror.yml"));
  assert.ok(due(Date.parse("2026-12-15T03:37:00Z")).includes("source-snapshots.yml"));
});

type Call = { url: string; method: string; auth: string; body: string };
const recorder = (status: number) => {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    calls.push({ url: String(input), method: init?.method ?? "GET", auth: h.get("authorization") ?? "", body: String(init?.body) });
    return new Response(status === 204 ? null : "Resource not accessible", { status });
  }) as typeof fetch;
  return { calls, f };
};

await check("a dispatch is POST .../actions/workflows/<file>/dispatches on main, with the token as a bearer", async () => {
  const { calls, f } = recorder(204);
  const log = console.log;
  console.log = () => {};
  const files = await run(Date.parse("2026-12-15T16:52:00Z"), { GITHUB_TOKEN: "test-token" }, f);
  console.log = log;
  assert.deepEqual(files, ["uptime.yml", "cosign.yml"]); // 16:52 covers 16:38 to 16:52: cosign at 16:40, not indexnow at 16:25
  assert.deepEqual(calls.map((c) => c.url), files.map((x) => `https://api.github.com/repos/${REPO}/actions/workflows/${x}/dispatches`));
  for (const c of calls) {
    assert.equal(c.method, "POST");
    assert.equal(c.auth, "Bearer test-token");
    assert.deepEqual(JSON.parse(c.body), { ref: "main" });
  }
});

await check("a refused dispatch fails the run, names the workflow, and never shows the token", async () => {
  const { f } = recorder(403);
  const log = console.log;
  console.log = () => {};
  try {
    await assert.rejects(run(DAY + 7 * 60_000, { GITHUB_TOKEN: "test-token" }, f), (e: Error) => /uptime\.yml: HTTP 403/.test(e.message) && !e.message.includes("test-token"));
  } finally {
    console.log = log;
  }
});

await check("no token, or a trigger other than the tick, fails before any call", async () => {
  const { calls, f } = recorder(204);
  await assert.rejects(run(DAY, { GITHUB_TOKEN: "" }, f), /GITHUB_TOKEN is not set/);
  await assert.rejects(worker.scheduled({ cron: "* * * * *", scheduledTime: DAY }, { GITHUB_TOKEN: "test-token" }), /unexpected cron/);
  assert.equal(calls.length, 0);
});

await check("the clock's next tick is the next minute 7, 22, 37 or 52, never the current minute", () => {
  const t = (iso: string) => Date.parse(iso);
  assert.equal(nextTick(t("2026-12-15T02:00:00Z")), t("2026-12-15T02:07:00Z"));
  assert.equal(nextTick(t("2026-12-15T02:07:00Z")), t("2026-12-15T02:22:00Z"));
  assert.equal(nextTick(t("2026-12-15T02:06:59.999Z")), t("2026-12-15T02:07:00Z"));
  assert.equal(nextTick(t("2026-12-15T23:53:00Z")), t("2026-12-16T00:07:00Z"));
});

/** A clock whose time only moves when it sleeps or a dispatch takes a second. */
function fakeClock(start: number, fail: (file: string) => boolean = () => false) {
  let now = start;
  const sent: { at: number; file: string }[] = [];
  const clock = {
    now: () => now,
    sleep: async (ms: number) => { now += ms; },
    dispatch: async (file: string) => {
      sent.push({ at: now, file });
      now += 1_000;
      if (fail(file)) throw new Error(`${file}: HTTP 500`);
    },
    log: () => {},
  };
  return { clock, sent };
}

await check("a clock run ticks every 15 minutes for 5 h 40 min, dispatches what is due, then starts the next run", async () => {
  const start = Date.parse("2026-12-15T13:30:00Z");
  const { clock, sent } = fakeClock(start);
  const { ticks, failures } = await runClock(clock);
  assert.equal(failures, 0);
  assert.equal(ticks, 23); // 13:37 to 19:07: 23 ticks inside 5 h 40 min
  const uptime = sent.filter((x) => x.file === "uptime.yml");
  assert.equal(uptime.length, 23);
  for (let i = 1; i < uptime.length; i++) assert.ok(uptime[i].at - uptime[i - 1].at <= TICK_MINUTES * 60_000 + 5_000);
  // 13:40 mirror, 14:10 forecast, 16:25 indexnow, 16:40 cosign fall in this window; 01:40 and 03:23 do not.
  for (const f of ["mirror.yml", "forecast.yml", "indexnow.yml", "cosign.yml"]) assert.equal(sent.filter((x) => x.file === f).length, 1, f);
  assert.equal(sent.filter((x) => x.file === "source-snapshots.yml").length, 0);
  assert.equal(sent.at(-1)?.file, CLOCK);
  assert.ok(sent.at(-1)!.at - start <= RUN_FOR_MS + 60_000);
});

await check("clock runs back to back cover a day: each daily slot once, uptime every tick", async () => {
  let now = Date.parse("2026-12-15T00:00:30Z");
  const all: { at: number; file: string }[] = [];
  for (let run = 0; run < 5; run++) {
    const { clock, sent } = fakeClock(now);
    await runClock(clock);
    all.push(...sent);
    now = clock.now() + 45_000; // the next run starts within a minute
  }
  const day = all.filter((x) => x.at < Date.parse("2026-12-16T00:00:00Z"));
  assert.equal(day.filter((x) => x.file === "uptime.yml").length, 96);
  for (const [file, times] of Object.entries(DAILY)) assert.equal(day.filter((x) => x.file === file).length, times.length, file);
});

await check("a failed dispatch is logged and the clock keeps ticking; a failed handover fails the run", async () => {
  const start = Date.parse("2026-12-15T13:30:00Z");
  const flaky = fakeClock(start, (f) => f === "mirror.yml");
  const r = await runClock(flaky.clock);
  assert.equal(r.failures, 1);
  assert.equal(r.ticks, 23);
  const broken = fakeClock(start, (f) => f === CLOCK);
  await assert.rejects(runClock(broken.clock), /could not start the next clock run/);
});

console.log(`${passed} passed`);
