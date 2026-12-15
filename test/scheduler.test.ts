/**
 * The Cloudflare Worker that starts the scheduled workflows on time (scheduler/worker.ts). Its table must match the
 * workflows' own cron lines, each daily job must start exactly once a day within 15 minutes of its cron time, and a
 * dispatch must be the GitHub call it claims, with the token only in the Authorization header. No network.
 * Run: node --import tsx test/scheduler.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker, { DAILY, EVERY_TICK, REPO, TICK, TICK_MINUTES, due, run } from "../scheduler/worker";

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
  for (const file of [...EVERY_TICK, ...Object.keys(DAILY)]) assert.match(workflow(file), /^\s+workflow_dispatch:/m, file);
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

console.log(`${passed} passed`);
