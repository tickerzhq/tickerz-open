// The day by day count behind $LOBBY (oracle/src/lib/indices/countDays.ts), on a made-up source. No network.
// Each of these failed on the copy merged in #269, apart from the last.
import assert from "node:assert/strict";
import { dayIn, readCountDays, type CountDays } from "../oracle/src/lib/indices/countDays.ts";
import { countPace } from "../oracle/src/lib/indices/countMonths.ts";
import { addDays, type Getter } from "../oracle/src/lib/indices/fetchers.ts";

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

console.log(`${passed} passed`);
