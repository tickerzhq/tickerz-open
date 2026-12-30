// The day by day count behind $LOBBY and $UNCLESAM (oracle/src/lib/indices/countDays.ts), on made-up sources. No network.
// The first three failed on the copy merged in #269.
import assert from "node:assert/strict";
import { dayIn, readCountDays, type CountDays } from "../oracle/src/lib/indices/countDays.ts";
import { countPace } from "../oracle/src/lib/indices/countMonths.ts";
import { addDays, type Getter, type Poster } from "../oracle/src/lib/indices/fetchers.ts";

countPace.scale = 0;
console.warn = () => {};
let passed = 0;
const check = async (name: string, fn: () => Promise<void>) => { await fn(); passed++; console.log(`ok ${name}`); };

const RULE: CountDays = { from: "2026-01-01", zone: "America/New_York", perRun: 10, gapMs: 0, most: 50_000, total: "count", ask: "https://a.example/f?after={first}&before={last}T23:59:59.999999" };
const NOON = Date.parse("2026-12-29T17:40:00Z");
const ctx = (get: Getter, have: string[] = [], now = NOON) => ({ now, get, bytes: async () => { throw new Error("no bytes"); }, window: 3000, have: new Set(have) });
const span = (from: string, to: string) => { const out: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; };
const source = (n: (d: string) => number, until: string): Getter => async (url) => {
  const p = new URL(url).searchParams;
  const to = p.get("before")!.slice(0, 10);
  return { status: 200, text: JSON.stringify({ count: span(p.get("after")!, to < until ? to : until).reduce((s, d) => s + n(d), 0) }) };
};

await check("a named day followed by two weeks with no record is still counted", async () => {
  const get = source((d) => (d > "2026-12-01" && d < "2026-12-15" ? 0 : 10), "2026-12-29");
  assert.deepEqual(await readCountDays(RULE, ctx(get), "2026-12-01"), [{ period: "2026-12-01", value: 10 }]);
});

await check("a request asked again counts against the run's limit", async () => {
  let sent = 0;
  const good = source(() => 10, "2026-12-29");
  await readCountDays(RULE, ctx(async (u, h, o) => (++sent % 2 ? { status: 503, text: "" } : good(u, h, o))));
  assert.ok(sent <= RULE.perRun + 1, `${sent} requests`);
});

await check("days that can never be read do not hold up the ones before them", async () => {
  const stuck = span("2026-12-24", "2026-12-27");
  const have = new Set<string>();
  let now = NOON;
  for (let hour = 0; hour < 24 * 12; hour++, now += 36e5) {
    const good = source(() => 10, dayIn(RULE.zone, now));
    const get: Getter = async (u, h, o) => (stuck.some((d) => u.includes(`after=${d}&before=${d}`)) ? { status: 404, text: "" } : good(u, h, o));
    for (const o of await readCountDays(RULE, ctx(get, [...have], now))) have.add(o.period);
  }
  assert.deepEqual(span("2026-01-01", addDays(dayIn(RULE.zone, now - 36e5), -1)).filter((d) => !have.has(d)), stuck);
});

await check("a day with nothing after it yet, or a source that ignores the last moment, gives no number", async () => {
  assert.deepEqual(await readCountDays(RULE, ctx(source(() => 10, "2026-12-28")), "2026-12-28"), []);
  const loose: Getter = async (url) => ({ status: 200, text: JSON.stringify({ count: 10 * span(new URL(url).searchParams.get("after")!, "2026-12-29").length }) });
  await assert.rejects(readCountDays(RULE, ctx(loose), "2026-12-21"), /count_last_date_ignored/);
});

// $UNCLESAM: asked by POST, Defense left out, a week's wait. Defense's 40 records a day come in on the 90th day.
const WEEK: CountDays = { from: "2026-01-01", zone: "America/New_York", perRun: 14, gapMs: 0, most: 200_000, total: "results.contracts", ask: "https://p.example/count", body: '{"from":"{first}","to":"{last}"}', less: '{"from":"{first}","to":"{last}","only":"defense"}', lessDue: [88, 95], settleDays: 7 };
const posted = (o: { until?: string; lost?: "name" | "filter" } = {}): Poster => async (_url, body) => {
  const q = JSON.parse(body) as { from: string; to: string; only?: string };
  const until = o.until ?? "2026-12-27";
  let contracts = 0;
  for (const d of span(q.from, q.to < until ? q.to : until)) {
    const defense = d <= "2026-09-30" ? 40 : 1;
    contracts += q.only && o.lost !== "filter" ? (o.lost === "name" ? 0 : defense) : 100 + defense;
  }
  return { status: 200, text: JSON.stringify({ results: { contracts } }) };
};
const noGet: Getter = async () => { throw new Error("asked by GET"); };
const named = (d: string, o: Parameters<typeof posted>[0] = {}) => readCountDays(WEEK, { ...ctx(noGet), post: posted(o) }, d);

await check("the records left out are taken off, before and after they come in", async () => {
  for (const d of ["2026-08-04", "2026-12-20"]) assert.deepEqual(await named(d), [{ period: d, value: 100 }]);
});

await check("a day waits for a record from a week after it", async () => {
  assert.deepEqual(await named("2026-12-21"), []);
  assert.deepEqual(await named("2026-12-21", { until: "2026-12-28" }), [{ period: "2026-12-21", value: 100 }]);
});

await check("a day whose Defense records may be coming in is not counted", async () => {
  for (const d of ["2026-09-25", "2026-10-02"]) assert.deepEqual(await named(d), [], d);
  for (const d of ["2026-09-24", "2026-10-03"]) assert.deepEqual(await named(d), [{ period: d, value: 100 }], d);
});

await check("a source that no longer knows the filter gives no number", async () => {
  await assert.rejects(named("2026-08-04", { lost: "name" }), /count_less_ignored/);
  await assert.rejects(named("2026-12-20", { lost: "filter" }), /count_less_ignored/);
});

console.log(`${passed} passed`);
