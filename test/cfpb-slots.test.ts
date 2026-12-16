/**
 * The CFPB complaint readers share three request slots (tickerz #1949, Dec 16 2026). The 04:40 UTC run that first read
 * $LATER, $SCAMMED and $SHARK together sent five requests each to an API that answers one after another, and every
 * one timed out. No network: a fake getter and fetch stand in for the API.
 * Run: node --import tsx test/cfpb-slots.test.ts
 */
import assert from "node:assert/strict";
import { readSource, type Getter } from "../oracle/src/lib/indices/fetchers";
import { CFPB_SLOTS, cfpbTurns } from "../oracle/src/lib/indices/human";
import { indexByTicker } from "../oracle/src/lib/indices/registry";
import { readPeriod } from "../oracle/src/lib/oracle/recount";

let passed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`ok ${name}`);
}
const NOW = Date.parse("2026-12-16T07:00:00Z");
const def = (t: string) => indexByTicker(t)!;
const total = (value: number) => JSON.stringify({ hits: { total: { value, relation: "eq" } }, _meta: { license: "CC0", is_data_stale: false } });
const readerOf = (u: URL) => (u.searchParams.has("company") ? "LATER" : u.searchParams.has("issue") ? "SCAMMED" : u.searchParams.get("product") === "Debt collection" ? "BROKE" : "SHARK");

async function main() {
  await check("four weekly and monthly readers at once wait for the three slots: the peak is CFPB_SLOTS, one each at a time", async () => {
    let inFlight = 0, peak = 0, asked = 0;
    const each: Record<string, number> = {}, eachPeak: Record<string, number> = {};
    const get: Getter = async (url) => {
      const u = new URL(url), r = readerOf(u);
      inFlight++; asked++; each[r] = (each[r] ?? 0) + 1;
      peak = Math.max(peak, inFlight); eachPeak[r] = Math.max(eachPeak[r] ?? 0, each[r]);
      await new Promise((res) => setTimeout(res, 10));
      inFlight--; each[r]--;
      return { status: 200, text: total(5) };
    };
    // Four readers, one request each at a time: without the shared slots the peak would be four (Codex on #128).
    const reads = await Promise.all(["LATER", "SCAMMED", "SHARK", "BROKE"].map((t) => readSource(def(t), { now: NOW, get, window: 120 })));
    assert.equal(peak, CFPB_SLOTS, `peak ${peak}`);
    assert.ok(asked > 4 * CFPB_SLOTS);
    assert.deepEqual(eachPeak, { LATER: 1, SCAMMED: 1, SHARK: 1, BROKE: 1 });
    assert.equal(reads[0].at(-1)!.period, "2026-11-21");
    assert.equal(reads[1].at(-1)!.period, "2026-10-01");
    assert.equal(reads[2].at(-1)!.period, "2026-11-21");
  });

  await check("a failed request gives its slot back: the readers go on and the limit holds", async () => {
    let inFlight = 0, peak = 0, n = 0;
    const get: Getter = async () => {
      inFlight++; peak = Math.max(peak, inFlight); n++;
      await new Promise((res) => setTimeout(res, 5));
      inFlight--;
      if (n % 3 === 0) throw new Error("timeout");
      return { status: 200, text: total(7) };
    };
    const reads = await Promise.all(["LATER", "SCAMMED", "SHARK", "BROKE"].map((t) => readSource(def(t), { now: NOW, get, window: 120 })));
    assert.equal(peak, CFPB_SLOTS, `peak ${peak}`);
    // Every third request fails; each reader still prints, and the weekly ones most of their weeks.
    for (const r of reads) assert.ok(r.length >= 1, `${r.length} periods read despite failures`);
    assert.ok(reads.reduce((n, r) => n + r.length, 0) > 15);
  });

  await check("rereads and missing periods are asked in turn, so a slow run still adds history", () => {
    assert.deepEqual(cfpbTurns(["r1", "r2", "r3"], ["m1"]), ["r1", "m1", "r2", "r3"]);
    assert.deepEqual(cfpbTurns(["r1"], ["m1", "m2"]), ["r1", "m1", "m2"]);
  });

  await check("the recount of one older week asks for it second, not after the eight rereads", async () => {
    const asked: string[] = [];
    const fetchImpl = (async (url: string) => {
      asked.push(new URL(url).searchParams.get("date_received_max")!);
      return new Response(total(79), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await readPeriod(def("SHARK"), "2026-09-12", { now: NOW, fetchImpl });
    assert.equal(r.value, 79);
    assert.equal(asked[1], "2026-09-12", asked.join(" "));
  });
}

main().then(() => console.log(`\n${passed} passed`), (e) => { console.error(e); process.exit(1); });
