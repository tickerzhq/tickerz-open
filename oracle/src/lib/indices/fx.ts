/**
 * The stablecoin FX fixes (Dec 7 2026): how many naira ($NAIRA) and how many reais ($REAIS) one US dollar bought on
 * public blockchains in a UTC day, counted by Tickerz from the swaps themselves. No exchange's market data, no vendor
 * dataset: every input is a Swap event a public pool wrote to its chain, read over public JSON RPC. The pools, the
 * rule and why each other venue was left out are in docs/Source Contracts Fringe Indexes 2026-11-12.md (the tenth
 * batch).
 *
 * The rule, version 2, for UTC day D and one currency:
 *   1. Every Uniswap v3 style Swap event of each listed pool in the blocks whose timestamps fall in D.
 *   2. Each swap gives its dollar leg (the stablecoin side, USDC or USDT taken as one dollar) and the pool's mid price
 *      after it (sqrtPriceX96 in the event), in local currency per dollar. A swap under FX_MIN_SWAP_USD is left out,
 *      so dust neither meets the swap floor nor sets a price.
 *   3. A pool's price for the day is its mid price weighted by time, counted in blocks: each block from the pool's
 *      first swap of the day to the day's last block counts once, at the mid price the last swap at or before it left.
 *      A round trip inside one block (push the price, swap back) has no weight, where a dollar weighted price, by mid
 *      or by execution, moves by about half the push for the fees alone (the verifier's finding, Dec 7 2026). Holding
 *      the price away for hours means trading against everyone who arbitrages it back. The mid price also leaves out
 *      the pool fee, so a one-way day does not tilt the number.
 *      A pool whose price at the end of any block is more than FX_MAX_SWING times the median of its own day, or under
 *      the median divided by it, has no price that day (version 2, Dec 26 2026).
 *   4. Across pools: the dollar-weighted median of the pool prices; a pool more than FX_MAX_GAP from it is left out.
 *   5. The fix is the dollar-weighted mean of the pools left in, if they traded at least `minUsd` dollars in at least
 *      `minSwaps` swaps. A thinner day has no fix: it is never carried forward or filled in.
 *
 * Why version 2. On Dec 25 2026 one sale of 50,000,000 cNGN took nearly every dollar out of the one pool $NAIRA reads.
 * A Uniswap v3 pool with one side empty has a price near the end of its range: 302 trillion naira per dollar, in force
 * for 23 blocks. Version 1 averaged those blocks with the rest and published 80,782,100,293.48. Step 4 could not catch
 * it, as one pool is its own median. With several pools, one that carries half the dollars or more is the median too,
 * and the good pools are the ones left out. fxIndices.test.ts runs that day's swaps.
 *
 * Chain data is final once the day is FX_SETTLE_SECONDS behind the chain head, so a day is read once and never revised.
 * Nothing here writes. Every parser fails closed: an answer that does not look like the one the rule describes throws.
 */
import { addDays, dayOf, USER_AGENT, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";
import type { FxChain, FxPool, FxRule } from "./registry";
import { must } from "../must";

class FxSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new FxSourceError(code); };

export type { FxChain, FxPool, FxRule };

/**
 * Public JSON RPC endpoints, tried in order (the second only when the first fails), and their block range caps for
 * eth_getLogs. Only endpoints whose terms let chain data be used in Tickerz's own service: Celo's Forno ("no terms of
 * service") and PublicNode ("You may use it in your own applications and services"), read Dec 7 2026.
 */
export const FX_RPC: Record<FxChain, { urls: readonly string[]; maxRange: number }> = {
  celo: { urls: ["https://forno.celo.org", "https://celo-rpc.publicnode.com"], maxRange: 5_000 },
  polygon: { urls: ["https://polygon-bor-rpc.publicnode.com"], maxRange: 10_000 },
};

/** keccak256("Swap(address,address,int256,int256,uint160,uint128,int24)"), the Uniswap v3 pool event. */
export const SWAP_TOPIC = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
/** A pool more than this far from the cross-pool median is left out of the day. */
export const FX_MAX_GAP = 0.02;
/**
 * How far a pool's price at the end of a block may go from its own median of the day, as a multiple either way, before
 * the pool has no price that day. Read again on Dec 26 2026, the $NAIRA pool
 * stayed within 1.04 on every other day since Nov 1, and the $REAIS pools on every day since Nov 17.
 */
export const FX_MAX_SWING = 1.5;
/** A day is read only once the chain head is this far past its end. */
export const FX_SETTLE_SECONDS = 1_800;
/** Until this hour UTC, a missing yesterday is read on every run: the daily seal is stamped after 12:00 UTC. */
export const FX_YESTERDAY_UNTIL_HOUR = 12;
/** Days read in one run at most: a busy day is about 100 requests and 15 s, and a source has 28 s in the cron. */
export const FX_DAYS_PER_RUN = 1;

/** POST one JSON RPC call. Tests pass their own. */
export type RpcPost = (url: string, body: unknown, opts?: { timeoutMs?: number }) => Promise<{ status: number; json: unknown }>;

export const fetchRpc: RpcPost = async (url, body, opts = {}) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": USER_AGENT },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
  });
  const text = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* a non-JSON answer stays null and fails below */ }
  return { status: res.status, json };
};

const HEX = /^0x[0-9a-fA-F]*$/;

/** One call on one chain: the first endpoint, then the next when it fails. A JSON RPC error fails closed. */
export async function chainCall(post: RpcPost, chain: FxChain, method: string, params: unknown[]): Promise<unknown> {
  let last = "rpc_failed";
  for (const url of FX_RPC[chain].urls) {
    try {
      const res = await post(url, { jsonrpc: "2.0", id: 1, method, params });
      const j = res.json as { result?: unknown; error?: { message?: string } } | null;
      if (res.status === 200 && j && "result" in j && j.result !== undefined && j.result !== null) return j.result;
      last = `rpc_${chain}_${res.status}${j?.error ? "_error" : ""}`;
    } catch {
      last = `rpc_${chain}_unreachable`;
    }
  }
  return fail(last);
}

const hexNum = (v: unknown, code: string): number => {
  if (typeof v !== "string" || !HEX.test(v) || v.length < 3) return fail(code);
  return Number.parseInt(v, 16);
};

async function blockTime(post: RpcPost, chain: FxChain, n: number): Promise<number> {
  const b = await chainCall(post, chain, "eth_getBlockByNumber", [`0x${n.toString(16)}`, false]) as { timestamp?: unknown };
  return hexNum(b?.timestamp, "fx_bad_block");
}

/** The first block whose timestamp is at or after `ts` (seconds), searched between `lo` and `hi`. */
export async function firstBlockAt(post: RpcPost, chain: FxChain, ts: number, head: { number: number; time: number }): Promise<number> {
  // Start near the answer from the chain's recent pace, then search.
  const back = Math.max(1, Math.min(10_000, head.number));
  const pace = (head.time - (await blockTime(post, chain, head.number - back))) / back;
  if (!(pace > 0)) return fail("fx_bad_pace");
  const guess = Math.round(head.number - (head.time - ts) / pace);
  let lo = Math.max(0, guess - 20_000);
  let hi = Math.min(head.number, guess + 20_000);
  if ((await blockTime(post, chain, lo)) > ts) lo = 0;
  if ((await blockTime(post, chain, hi)) < ts) {
    // The pace guess fell short: widen to the head rather than call the day unread.
    if (head.time < ts) return fail("fx_day_past_head");
    lo = hi;
    hi = head.number;
  }
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if ((await blockTime(post, chain, mid)) >= ts) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

const signed256 = (hex: string): bigint => {
  const v = BigInt(`0x${hex}`);
  return v >= 1n << 255n ? v - (1n << 256n) : v;
};

/** Swaps of less than this many dollars are left out of the day. */
export const FX_MIN_SWAP_USD = 1;

/**
 * One swap: its dollar leg, its local leg, the pool's mid price after it (local currency per dollar), and its dollar flow
 * (signed: dollars into the pool positive, out negative). Without a flow, the dollar leg counts as the flow.
 */
export type FxSwap = { usd: number; local: number; price: number; flow?: number };
/** A swap where it sits on the chain: its block, then its place in the block. */
export type FxPlacedSwap = FxSwap & { block: number; index: number };

/**
 * A Swap event's data: amount0 and amount1 (int256), sqrtPriceX96 (uint160), liquidity, tick. Fails closed on any
 * other shape or a zero price. A zero leg is returned as it is; poolDay leaves swaps under FX_MIN_SWAP_USD out.
 */
export function parseSwap(data: string, pool: Pick<FxPool, "usd" | "decimals0" | "decimals1">): FxSwap {
  if (typeof data !== "string" || !HEX.test(data) || data.length !== 2 + 64 * 5) return fail("fx_bad_swap");
  const d = data.slice(2);
  const amount0 = signed256(d.slice(0, 64));
  const amount1 = signed256(d.slice(64, 128));
  const sqrtPriceX96 = BigInt(`0x${d.slice(128, 192)}`);
  if (sqrtPriceX96 === 0n) return fail("fx_zero_price");
  const abs = (v: bigint) => Number(v < 0n ? -v : v);
  const usd = abs(pool.usd === 0 ? amount0 : amount1) / 10 ** (pool.usd === 0 ? pool.decimals0 : pool.decimals1);
  const local = abs(pool.usd === 0 ? amount1 : amount0) / 10 ** (pool.usd === 0 ? pool.decimals1 : pool.decimals0);
  const usdSigned = pool.usd === 0 ? amount0 : amount1;
  const flow = usdSigned < 0n ? -usd : usd;
  // token1 per token0 in whole tokens: (sqrtP / 2^96)^2 * 10^(decimals0 - decimals1). In floating point, which keeps
  // about 16 significant digits at any size; a fixed-point shift kept only six on a pool whose raw price is 1e-13.
  const root = Number(sqrtPriceX96) / 2 ** 96;
  const oneIn0 = root * root * 10 ** (pool.decimals0 - pool.decimals1);
  const price = pool.usd === 0 ? oneIn0 : 1 / oneIn0;
  if (!(price > 0) || !Number.isFinite(price)) return fail("fx_zero_price");
  return { usd, local, price, flow };
}

export type FxPoolDay = { address: string; usd: number; swaps: number; price: number | null };

/**
 * One pool's day from its swaps of at least FX_MIN_SWAP_USD, in blocks [.., lastBlock]: the swaps that meet the floor,
 * the dollars traded counted as each block's net flow (so a round trip inside one block adds nothing, to the floor or
 * to the pool's weight among pools; Codex's finding on #1543), and the mid price weighted by blocks from the first such
 * swap to lastBlock. Within a block only its last swap's price counts. A pool with no such swap has no price, and nor
 * has one whose price in force was ever more than FX_MAX_SWING from its median over the same blocks: it was drained.
 */
export function poolDay(address: string, swaps: readonly FxPlacedSwap[], lastBlock: number): FxPoolDay {
  const kept = swaps.filter((s) => s.usd >= FX_MIN_SWAP_USD && s.local > 0).sort((a, b) => a.block - b.block || a.index - b.index);
  const net = new Map<number, number>();
  for (const s of kept) net.set(s.block, (net.get(s.block) ?? 0) + (s.flow ?? s.usd));
  const usd = [...net.values()].reduce((t, f) => t + Math.abs(f), 0);
  if (!kept.length) return { address, usd: 0, swaps: 0, price: null };
  if (kept.some((s) => s.block > lastBlock)) return fail("fx_swap_after_day");
  // The price in force from each block that has a swap to the next one, then to the day's last block.
  let weighted = 0;
  const inForce: { price: number; weight: number }[] = [];
  for (let i = 0; i < kept.length; i++) {
    if (i + 1 < kept.length && must(kept[i + 1]).block === must(kept[i]).block) continue;
    const next = kept.slice(i + 1).find((s) => s.block > must(kept[i]).block)?.block ?? lastBlock + 1;
    const blocks = next - must(kept[i]).block;
    weighted += must(kept[i]).price * blocks;
    inForce.push({ price: must(kept[i]).price, weight: blocks });
  }
  const usual = weightedMedian(inForce);
  if (inForce.some((p) => p.price > usual * FX_MAX_SWING || p.price < usual / FX_MAX_SWING)) return { address, usd, swaps: kept.length, price: null };
  return { address, usd, swaps: kept.length, price: weighted / (lastBlock + 1 - must(kept[0]).block) };
}

/** The weighted median of prices, by dollars across pools and by blocks within one: the lowest price at which half the weight is at or below it. */
export function weightedMedian(points: readonly { price: number; weight: number }[]): number {
  const sorted = [...points].sort((a, b) => a.price - b.price);
  const total = sorted.reduce((s, p) => s + p.weight, 0);
  let run = 0;
  for (const p of sorted) {
    run += p.weight;
    if (run >= total / 2) return p.price;
  }
  return fail("fx_no_pools");
}

export type FxFix = { value: number | null; usd: number; swaps: number; kept: string[]; left: string[] };

/** The day's fix from its pools (steps 4 and 5 of the rule). value is null on a day too thin to fix, or with no pool that has a price. */
export function fixFromPools(pools: readonly FxPoolDay[], rule: Pick<FxRule, "minUsd" | "minSwaps">): FxFix {
  const traded = pools.filter((p): p is FxPoolDay & { price: number } => p.price != null && p.usd > 0);
  if (!traded.length) return { value: null, usd: 0, swaps: 0, kept: [], left: pools.map((p) => p.address) };
  const median = weightedMedian(traded.map((p) => ({ price: p.price, weight: p.usd })));
  const kept = traded.filter((p) => Math.abs(p.price / median - 1) <= FX_MAX_GAP);
  const usd = kept.reduce((s, p) => s + p.usd, 0);
  const swaps = kept.reduce((s, p) => s + p.swaps, 0);
  const keptSet = new Set(kept.map((p) => p.address));
  const left = pools.map((p) => p.address).filter((a) => !keptSet.has(a));
  if (usd < rule.minUsd || swaps < rule.minSwaps) return { value: null, usd, swaps, kept: [...keptSet], left };
  const value = kept.reduce((s, p) => s + p.usd * p.price, 0) / usd;
  return { value, usd, swaps, kept: [...keptSet], left };
}

type Head = { number: number; time: number };

async function chainHead(post: RpcPost, chain: FxChain): Promise<Head> {
  const number = hexNum(await chainCall(post, chain, "eth_blockNumber", []), "fx_bad_head");
  return { number, time: await blockTime(post, chain, number) };
}

/** Log ranges asked at once on one chain. */
export const FX_RANGES_AT_ONCE = 3;

/** Every swap of one pool in blocks [from, to], read in the chain's largest allowed ranges, FX_RANGES_AT_ONCE at a time. */
async function poolSwaps(post: RpcPost, pool: FxPool, from: number, to: number): Promise<FxPlacedSwap[]> {
  const step = FX_RPC[pool.chain].maxRange;
  const ranges: [number, number][] = [];
  for (let a = from; a <= to; a += step) ranges.push([a, Math.min(to, a + step - 1)]);
  const parts: FxPlacedSwap[][] = Array.from({ length: ranges.length }, () => []);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(FX_RANGES_AT_ONCE, ranges.length) }, async () => {
    while (next < ranges.length) {
      const i = next++;
      const [a, b] = must(ranges[i]);
      const logs = await chainCall(post, pool.chain, "eth_getLogs", [{ address: pool.address, topics: [SWAP_TOPIC], fromBlock: `0x${a.toString(16)}`, toBlock: `0x${b.toString(16)}` }]);
      if (!Array.isArray(logs)) return fail("fx_bad_logs");
      const swaps: FxPlacedSwap[] = [];
      for (const log of logs as { address?: string; topics?: string[]; data?: string; removed?: boolean; blockNumber?: unknown; logIndex?: unknown }[]) {
        if (log.removed) continue;
        if (log.address?.toLowerCase() !== pool.address.toLowerCase() || log.topics?.[0] !== SWAP_TOPIC) return fail("fx_bad_log");
        const block = hexNum(log.blockNumber, "fx_bad_log");
        if (block < a || block > b) return fail("fx_log_outside_range");
        swaps.push({ ...parseSwap(log.data ?? "", pool), block, index: log.logIndex === undefined ? 0 : hexNum(log.logIndex, "fx_bad_log") });
      }
      parts[i] = swaps;
    }
  }));
  return parts.flat();
}

/** The fix for one UTC day, or null when that day is not yet final on every chain the rule reads. */
export async function readFxDay(rule: FxRule, day: string, post: RpcPost, heads: Map<FxChain, Head>): Promise<FxFix | null> {
  const start = Date.parse(`${day}T00:00:00Z`) / 1000;
  const end = start + 86_400;
  const chains = [...new Set(rule.pools.map((p) => p.chain))];
  // Each chain's head and the day's block range, the chains at once.
  const bounds = new Map<FxChain, [number, number]>();
  let ready = true;
  await Promise.all(chains.map(async (chain) => {
    let head = heads.get(chain);
    if (!head) {
      head = await chainHead(post, chain);
      heads.set(chain, head);
    }
    if (head.time < end + FX_SETTLE_SECONDS) { ready = false; return; }
    const [a, b] = await Promise.all([firstBlockAt(post, chain, start, head), firstBlockAt(post, chain, end, head)]);
    bounds.set(chain, [a, b - 1]);
  }));
  if (!ready) return null;
  const pools = await Promise.all(rule.pools.map(async (pool) => {
    const [a, b] = bounds.get(pool.chain)!;
    return poolDay(pool.address, await poolSwaps(post, pool, a, b), b);
  }));
  return fixFromPools(pools, rule);
}

/** Round to the index's decimals, half away from zero. */
const round = (v: number, decimals: number) => Math.sign(v) * Math.round(Math.abs(v) * 10 ** decimals) / 10 ** decimals;

/**
 * The reader: one complete day not on file a run (FX_DAYS_PER_RUN), from the index's window and never before `from`.
 * Yesterday, while missing, is read on every run until FX_YESTERDAY_UNTIL_HOUR UTC, so it prints before the day's
 * seal. Otherwise the missing days take turns by the hour, so a day too thin to fix (it gives no observation and stays
 * missing) never keeps the others from being read.
 */
export async function readFxFix(rule: FxRule & { decimals: number }, ctx: HumanCtx, post: RpcPost = fetchRpc, day?: string): Promise<Observation[]> {
  const today = dayOf(ctx.now);
  // The backfill names each day it wants (backfill.ts); the cron does not.
  if (day) {
    if (day >= today || day < rule.from || ctx.have.has(day)) return [];
    const fix = await readFxDay(rule, day, post, new Map());
    return fix?.value != null ? [{ period: day, value: round(fix.value, rule.decimals) }] : [];
  }
  const oldest = [rule.from, addDays(today, -ctx.window)].sort().pop()!;
  const missing: string[] = [];
  for (let d = addDays(today, -1); d >= oldest; d = addDays(d, -1)) if (!ctx.have.has(d)) missing.push(d);
  const hour = new Date(ctx.now).getUTCHours();
  const turn = Math.floor(ctx.now / 3_600_000) % Math.max(1, missing.length);
  const yesterdayFirst = missing[0] === addDays(today, -1) && hour < FX_YESTERDAY_UNTIL_HOUR;
  const wanted = (yesterdayFirst ? missing : [...missing.slice(turn), ...missing.slice(0, turn)]).slice(0, FX_DAYS_PER_RUN);
  const heads = new Map<FxChain, Head>();
  const out: Observation[] = [];
  for (const day of wanted) {
    const fix = await readFxDay(rule, day, post, heads);
    if (fix?.value != null) out.push({ period: day, value: round(fix.value, rule.decimals) });
  }
  return out.sort((a, b) => a.period.localeCompare(b.period));
}

