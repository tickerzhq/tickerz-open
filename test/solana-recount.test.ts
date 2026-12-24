/**
 * The public recount's read of one Solana day: an older day is read from a block just after its end, and a read that
 * does not hold both ends of the day is never a count. Copied from Tickerz's production test suite (the Solana block of
 * oracle.test.ts), plus the same rule on the page reader itself. A fake chain, no network.
 * Run: node --import tsx test/solana-recount.test.ts
 */
import assert from "node:assert/strict";
import { countSolanaDay, recountSolanaDay } from "../oracle/src/lib/oracle/recount";

let passed = 0;
const pending: Promise<void>[] = [];
function check(name: string, fn: () => void | Promise<void>) {
  const r = fn();
  const done = () => { passed++; console.log(`ok ${name}`); };
  if (r instanceof Promise) pending.push(r.then(done, (e) => { console.error(`FAIL ${name}`); throw e; }));
  else done();
}

check("an old Solana day is recounted from just after its end, and a partial read is never a count", async () => {
  const DAY = 86_400, day = "2026-10-05", start = Date.parse(`${day}T00:00:00Z`) / 1000, end = start + DAY;
  // A chain with a block every 0.25 s, every 7th slot empty, and one account transaction every 20 s, each 5th failed.
  const slotTime = (slot: number) => start - 10 * DAY + Math.floor(slot / 4);
  const rowsFrom = (sec: number, n: number, floor = -Infinity) => Array.from({ length: n }, (_, i) => Math.floor((sec - 1) / 20) * 20 - i * 20)
    .filter((t) => t >= floor).map((t) => ({ signature: `t${t}`, blockTime: t, err: t % 100 === 0 ? {} : null }));
  const whole = DAY / 20 - DAY / 100;
  type Chain = { ignoresStart?: boolean; startsAt?: number; floor?: number; noBlocks?: boolean; /** Seconds after the day's end. */ age?: number; /** The node's newest block, when it is behind. */ stalledAt?: number; stopAt?: number };
  const chain = (o: Chain = {}) => {
    const now = (end + (o.age ?? 30 * DAY)) * 1000;
    const newest = o.stalledAt ?? now / 1000;
    const head = (newest - slotTime(0)) * 4 + 1;
    const calls: string[] = [];
    const fetchImpl = (async (_u: string, init: { body: string }) => {
      const { method, params } = JSON.parse(init.body) as { method: string; params: [never, never] };
      calls.push(method);
      const answer = (): unknown => {
        if (method === "getSlot") return head;
        if (method === "getBlockTime") return Number(params[0]) % 7 === 0 ? null : slotTime(Number(params[0]));
        if (method === "getBlock") return o.noBlocks ? null : { blockTime: slotTime(Number(params[0])), signatures: [`b${slotTime(Number(params[0]))}`] };
        const before = (params[1] as { before?: string }).before;
        if (!before) return rowsFrom(newest, 1000, o.floor);
        if (before[0] === "b" && o.ignoresStart) return [];
        return rowsFrom(before[0] === "b" && o.startsAt ? o.startsAt : Number(before.slice(1)), 1000, o.floor);
      };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: answer() }), { status: 200 });
    }) as unknown as typeof fetch;
    return { calls, read: () => recountSolanaDay("https://rpc.test", "ACCT", day, { fetchImpl, now, delayMs: 0, retryMs: 0, stopAt: o.stopAt }) };
  };
  const pages = (c: { calls: string[] }) => c.calls.filter((m) => m === "getSignaturesForAddress").length;
  const good = chain();
  assert.equal((await good.read()).value, whole);
  assert.ok(pages(good) <= 6, `one day's pages, not a month's: ${pages(good)}`);
  assert.ok(good.calls.length - pages(good) <= 20, `small calls: ${good.calls.length - pages(good)}`);
  // No start point, or a node that does not honour it: a day 3 days old is paged from the newest signature,
  // the same count; one out of that way's reach is no count, and no pages are spent on it.
  for (const o of [{ noBlocks: true }, { ignoresStart: true }, { startsAt: start + 3600 }]) {
    const slow = chain({ ...o, age: 3 * DAY });
    assert.equal((await slow.read()).value, whole);
    assert.ok(pages(slow) > 12, `paged from the newest: ${pages(slow)}`);
    const old = chain(o);
    assert.equal((await old.read()).value, null);
    assert.ok(pages(old) <= 1, `no paging out of reach: ${pages(old)}`);
  }
  // A node that is behind, its chain ending 6 hours into the day: no count on a day just ended, 3 days old or 29.
  for (const [age, error] of [[3600, "start_not_after_day_end"], [3 * DAY, "start_not_after_day_end"], [29 * DAY, "no_start_point"]] as const) {
    const behind = await chain({ age, stalledAt: start + 6 * 3600 }).read();
    assert.deepEqual([behind.value, behind.error], [null, error], `stalled, ${age} s after the day`);
  }
  // A day just ended, on a node that is up to date, still counts.
  assert.equal((await chain({ age: 3600 }).read()).value, whole);
  // Out of time: no request is made and there is no count.
  for (const age of [3600, 3 * DAY, 29 * DAY]) {
    const late = chain({ age, stopAt: 1 });
    assert.equal((await late.read()).value, null);
    assert.equal(late.calls.length, 0);
  }
  // History that ends inside the day is no count, on either way.
  const cut = await chain({ floor: start + 3600 }).read();
  assert.deepEqual([cut.value, cut.error], [null, "history_ends_inside_day"]);
});
check("with whole set, the page reader refuses a read that starts inside the day or ends inside it", async () => {
  const day = "2026-10-05", start = Date.parse(`${day}T00:00:00Z`) / 1000, end = start + 86_400;
  const read = (times: number[], whole: boolean) => countSolanaDay("https://rpc.test", "ACCT", day, {
    fetchImpl: (async () => new Response(JSON.stringify({ result: times.map((t, i) => ({ signature: `s${i}`, blockTime: t, err: null })) }), { status: 200 })) as unknown as typeof fetch,
    delayMs: 0, retryMs: 0, whole,
  });
  const answer = async (times: number[], whole: boolean) => { const r = await read(times, whole); return [r.value, r.error]; };
  // Both ends held: the count, either way.
  assert.deepEqual(await answer([end + 5, end - 10, start + 10, start - 1], true), [2, undefined]);
  assert.deepEqual(await answer([end + 5, end - 10, start + 10, start - 1], false), [2, undefined]);
  // The newest signature is inside the day: the default reader counts what it sees, the whole one gives no count.
  assert.deepEqual(await answer([end - 10, start + 10, start - 1], false), [2, undefined]);
  assert.deepEqual(await answer([end - 10, start + 10, start - 1], true), [null, "start_not_after_day_end"]);
  // The history stops before the day's start is passed.
  assert.deepEqual(await answer([end + 5, end - 10, start + 10], false), [2, undefined]);
  assert.deepEqual(await answer([end + 5, end - 10, start + 10], true), [null, "history_ends_inside_day"]);
  // No signature at all is no proof of an empty day.
  assert.deepEqual(await answer([], true), [null, "start_not_after_day_end"]);
});

Promise.all(pending).then(() => console.log(`\n${passed} passed`), () => process.exit(1));
