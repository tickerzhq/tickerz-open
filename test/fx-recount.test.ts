/**
 * The recount reads the stablecoin FX indexes ($NAIRA, $REAIS) through its own transport, so every JSON RPC answer
 * is part of the snapshot the report hash is built on (Codex on #83, fixed in tickerz #1589). No network: the fixture
 * holds every Swap event of Dec 6 2026 on the Celo cNGN / USDT pool (41 swaps, read Dec 7 2026 from Forno), and a fake
 * JSON RPC serves them with one block a second from 00:00 UTC, as Celo runs.
 * Run: node --import tsx test/fx-recount.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { poolDay, parseSwap } from "../oracle/src/lib/indices/fx";
import { NAIRA_POOLS, countsPeriod, indexByTicker } from "../oracle/src/lib/indices/registry";
import { readPeriod } from "../oracle/src/lib/oracle/recount";

declare global {
  interface RequestInit {
    cache?: "default" | "force-cache" | "no-cache" | "no-store" | "only-if-cached" | "reload";
  }
}

type Log = { blockNumber: string; address: string; topics: string[]; data: string };
const FIX = JSON.parse(readFileSync(new URL("./fixtures/fx-naira-2026-12-06.json", import.meta.url), "utf8")) as { firstBlock: number; logs: Log[] };
const DAY_START = Date.parse("2026-12-06T00:00:00Z") / 1000;
const NOW = Date.parse("2026-12-07T08:00:00Z");

/** A chain where block `firstBlock` is at 00:00 UTC Dec 6 and each block is one second; its head is `now`. */
function answer(body: { method: string; params: unknown[] }, now = NOW): { status: number; json: unknown } {
  const head = FIX.firstBlock + (now / 1000 - DAY_START);
  const ok = (result: unknown) => ({ status: 200, json: { jsonrpc: "2.0", id: 1, result } });
  if (body.method === "eth_blockNumber") return ok(`0x${head.toString(16)}`);
  if (body.method === "eth_getBlockByNumber") {
    const n = Number.parseInt(body.params[0] as string, 16);
    return ok({ number: body.params[0], timestamp: `0x${(DAY_START + (n - FIX.firstBlock)).toString(16)}` });
  }
  if (body.method === "eth_getLogs") {
    const q = body.params[0] as { address: string; topics: string[]; fromBlock: string; toBlock: string };
    const a = Number.parseInt(q.fromBlock, 16);
    const b = Number.parseInt(q.toBlock, 16);
    return ok(FIX.logs.filter((l) => l.address.toLowerCase() === q.address.toLowerCase() && l.topics[0] === q.topics[0] && Number.parseInt(l.blockNumber, 16) >= a && Number.parseInt(l.blockNumber, 16) <= b));
  }
  return { status: 400, json: { error: { message: "unknown" } } };
}

let passed = 0;

const def = indexByTicker("NAIRA");
assert.ok(def, "$NAIRA is in the registry");
const answers: string[] = [];
const fetchImpl = (async (_url: string, init?: RequestInit) => {
  const { status, json } = answer(JSON.parse(String(init?.body)));
  answers.push(JSON.stringify(json));
  return new Response(JSON.stringify(json), { status });
}) as unknown as typeof fetch;

const r = await readPeriod(def, "2026-12-06", { now: NOW, fetchImpl });
assert.equal(r.value, 1460.27, "the $NAIRA fix for Dec 6 2026");
passed++;
assert.ok(answers.length > 0, "every RPC call went through the recount's fetch");
passed++;
assert.equal(r.bytes.toString("utf8"), answers.map((a) => a + "\n").join(""), "the snapshot is every RPC answer as read");
passed++;

// Sixty days later the day is past the reader's 40 day window; the recount still reads it from the chain (Codex on #83).
const LATER = Date.parse("2027-02-04T08:00:00Z");
const laterFetch = (async (_url: string, init?: RequestInit) => {
  const { status, json } = answer(JSON.parse(String(init?.body)), LATER);
  return new Response(JSON.stringify(json), { status });
}) as unknown as typeof fetch;
const old = await readPeriod(def, "2026-12-06", { now: LATER, fetchImpl: laterFetch });
assert.equal(old.error, undefined);
assert.equal(old.value, 1460.27, "the same fix, recounted 60 days later");
passed++;

// Dec 25 2026: a sale took nearly every dollar out of the pool. Rule version 2 gives the pool no price, so the day has no fix.
const drained = JSON.parse(gunzipSync(readFileSync(new URL("./fixtures/fx-naira-2026-12-25.json.gz", import.meta.url))).toString("utf8")) as { endBlock: number; logs: (Log & { logIndex: string })[] };
const pool = NAIRA_POOLS[0];
assert.ok(pool);
const swaps = drained.logs.map((l) => ({ ...parseSwap(l.data, pool), block: Number.parseInt(l.blockNumber, 16), index: Number.parseInt(l.logIndex, 16) }));
assert.equal(swaps.length, 160);
assert.equal(poolDay(pool.address, swaps, drained.endBlock - 1).price, null, "a drained pool has no price");
assert.equal(countsPeriod("NAIRA", "2026-12-25"), false, "the number published for that day is withdrawn");
passed++;

console.log(`${passed} passed`);
