/**
 * Which node a chain read goes to. Three keyed providers, each switched on by its env name (values never in code, logs
 * or responses):
 *
 *   HELIUS_API_KEY   Helius, Solana only, free plan (1M credits a month, 10 requests a second; most calls 1 credit).
 *                    Its terms (Cloud Services Agreement, Sep 28 2026, sec 3.1) allow use for "Customer's business
 *                    purposes, including integration of the Services into Customer's own products and services", and
 *                    sec 9.1 says the Solana blockchain is "not a part of the Services". So Helius is the source of
 *                    record for Solana when set: Helius first, the public node second, Alchemy last.
 *   DRPC_API_KEY     dRPC, EVM chains (DRPC_NODE_CLOUD_API_KEY when DRPC_API_KEY is not set). Free plan: 210M compute
 *                    units per 30 days, 20 a call, about 100 calls a second, batches of at most 3. Its terms restrict
 *                    its website and software, not what is done with chain data. The key goes in the Drpc-Key header
 *                    (rpcHeaders), never in the URL.
 *   ALCHEMY_API_KEY  Alchemy, both. Its terms license use "solely for your internal business purposes", so it is last
 *                    wherever a provider with clean terms is set. Where it is the only key, as before:
 *
 * Alchemy (ALCHEMY_API_KEY, free plan) is used where its free plan is as good as the
 * public node and costs few compute units; the public node stays where Alchemy's free plan is worse.
 *
 *   Solana signatures ($MINTS)        Alchemy first (40 CU a page of 1,000), the two public endpoints after it.
 *   Base EAS Close (the proof)        Alchemy first, mainnet.base.org after it; BASE_RPC_URL still overrides both.
 *
 * With DRPC_API_KEY set: the EAS Close adds dRPC after the public node. With HELIUS_API_KEY set: every Solana read and
 * the Solana record go to Helius first. Notes and quoted terms: docs/RPC Sources 2026-10-07.md. The Base readers of
 * $GIGS and $WAGE (eth_getLogs, sampled receipts, Goldsky's receipts) were removed with them on Nov 18 2026.
 *
 * With no key every list is exactly the public one it was before, and with only ALCHEMY_API_KEY every list is exactly
 * what it was before Helius and dRPC. Keys live only inside URLs (Alchemy, Helius) or a header (dRPC): errors and logs
 * name a node by label ("alchemy", "helius", "drpc", or the public host), never by URL.
 */
import { fallback, http, type Transport } from "viem";
import { ALCHEMY_PLANS, alchemyPlan } from "./alchemyPlan";

export type Env = Record<string, string | undefined>;

export const PUBLIC_BASE = "https://mainnet.base.org";

const envKey = (env: Env, name: string): string | null => {
  const k = env[name]?.trim();
  return k ? k : null;
};
const alchemyKey = (env: Env) => envKey(env, "ALCHEMY_API_KEY");
export const heliusKey = (env: Env = process.env) => envKey(env, "HELIUS_API_KEY");
/** The env name the dRPC key for JSON-RPC reads is taken from: DRPC_API_KEY, else DRPC_NODE_CLOUD_API_KEY. */
export function drpcKeyName(env: Env = process.env): "DRPC_API_KEY" | "DRPC_NODE_CLOUD_API_KEY" | null {
  if (envKey(env, "DRPC_API_KEY")) return "DRPC_API_KEY";
  if (envKey(env, "DRPC_NODE_CLOUD_API_KEY")) return "DRPC_NODE_CLOUD_API_KEY";
  return null;
}
export const drpcKey = (env: Env = process.env) => {
  const n = drpcKeyName(env);
  return n ? envKey(env, n) : null;
};
/** Every env name whose value is a secret a chain read could carry: all are cut from logged text. */
export const SECRET_ENV = [
  "ALCHEMY_API_KEY", "HELIUS_API_KEY", "DRPC_API_KEY", "DRPC_NODE_CORE_API_KEY", "DRPC_NODE_CLOUD_API_KEY", "DRPC_STATS_API_KEY",
  "DRPC_URL_ETH_MAINNET",
  // Dec 7 2026: EIA's API key, sent in the query string by $GRID's reader (src/lib/indices/energy.ts).
  "EIA_API_KEY",
] as const;

/** Alchemy's network slugs for the chains read here. A launched ticker's come from launchpad/networks.ts. */
const ALCHEMY_SLUG = { base: "base-mainnet", solana: "solana-mainnet", ethereum: "eth-mainnet", optimism: "opt-mainnet", arbitrum: "arb-mainnet" } as const;

/** The Alchemy endpoint for a chain, or null when no key is set. */
export function alchemyUrl(chain: keyof typeof ALCHEMY_SLUG, env: Env = process.env): string | null {
  const key = alchemyKey(env);
  if (!key) return null;
  return `https://${ALCHEMY_SLUG[chain]}.g.alchemy.com/v2/${key}`;
}

export const isAlchemy = (url: string) => /\.g\.alchemy\.com\//.test(url);

export const HELIUS_SOLANA = "https://mainnet.helius-rpc.com/";
/** Helius's Solana endpoint, or null when no key is set. The key is a query parameter, cut by redactKey. */
export function heliusUrl(env: Env = process.env): string | null {
  const k = heliusKey(env);
  return k ? `${HELIUS_SOLANA}?api-key=${encodeURIComponent(k)}` : null;
}
export const isHelius = (url: string) => /^https:\/\/[a-z0-9.-]*helius-rpc\.com\//.test(url);

export const DRPC_HOST = "lb.drpc.live";
/**
 * dRPC's endpoint for a network, or null when no key is set. The URL holds no key: rpcHeaders adds it as the Drpc-Key
 * header, which dRPC documents as the recommended way to authenticate (drpc.org/docs/gettingstarted/firstrequest).
 */
export function drpcUrl(network: string, env: Env = process.env): string | null {
  return drpcKey(env) ? `https://${DRPC_HOST}/${network}` : null;
}
export const isDrpc = (url: string) => url.startsWith(`https://${DRPC_HOST}/`);
/** A provider that holds a key (Alchemy, Helius, dRPC), as against a public node. */
export const isKeyed = (url: string) => isAlchemy(url) || isHelius(url) || isDrpc(url);

/** Headers a request to this URL needs: the Drpc-Key for dRPC, nothing for anyone else. */
export function rpcHeaders(url: string, env: Env = process.env): Record<string, string> {
  if (!isDrpc(url)) return {};
  const k = drpcKey(env);
  return k ? { "Drpc-Key": k } : {};
}

/** dRPC's free plan answers batches of at most 3 calls ("Batch requests are limited to 3 items", docs/howitworks/ratelimiting). */
export const DRPC_BATCH = 3;

/** A node's name for logs and errors: "alchemy", "helius", "drpc", or the public host. Never the URL, which can hold the key. */
export function rpcLabel(url: string): string {
  if (isAlchemy(url)) return "alchemy";
  if (isHelius(url)) return "helius";
  if (isDrpc(url)) return "drpc";
  try { return new URL(url).host; } catch { return "node"; }
}

/**
 * Removes every key from any text before it is logged, stored or served: each configured secret (SECRET_ENV), whatever
 * follows /v2/ in an Alchemy URL, an api-key= or dkey= parameter, and the key segment of a dRPC URL.
 */
export function redactKey(text: string, env: Env = process.env): string {
  let cut = text;
  for (const n of SECRET_ENV) {
    const k = envKey(env, n);
    if (k && k.length >= 6) cut = cut.split(k).join("***");
  }
  return cut
    .replace(/(\.g\.alchemy\.com\/v2\/)[^\s"'/?#]+/g, "$1***")
    .replace(/([?&](?:api-key|api_key|apikey|dkey)=)[^\s"'&#]+/gi, "$1***")
    .replace(/(drpc\.(?:live|org)\/[a-z0-9-]+\/)[^\s"'/?#]+/gi, "$1***");
}

/** One line in the runtime log each time a read leaves its first node, named by label. */
export function logFallback(what: string, from: string, to: string, reason: string, env: Env = process.env): void {
  console.warn(`rpc_fallback ${what}: ${rpcLabel(from)} -> ${rpcLabel(to)} (${redactKey(reason, env).slice(0, 160)})`);
}

/**
 * Endpoints for Solana reads ($MINTS, the launchpad, the Solana record). With Helius: Helius first, the public ones,
 * Alchemy last. With Alchemy only: Alchemy first, then the public ones, as before.
 */
export function solanaRpcs(publicNodes: readonly string[], env: Env = process.env): readonly string[] {
  const a = alchemyUrl("solana", env);
  const h = heliusUrl(env);
  if (h) return [h, ...publicNodes, ...(a ? [a] : [])];
  return a ? [a, ...publicNodes] : publicNodes;
}

/**
 * Alchemy's free plan allows 300 compute units a second (a 10 second rolling window). Calls to Alchemy wait their turn
 * at 200 a second, so the Terminal's price reads keep room and a read is not refused for speed. Pay as you go allows
 * more (src/lib/alchemyPlan.ts).
 */
export const ALCHEMY_CU_PER_SEC = ALCHEMY_PLANS.free.cuPerSec;
/** Compute units per call, from https://www.alchemy.com/docs/reference/compute-unit-costs (read Oct 6 2026). */
export const ALCHEMY_CU: Readonly<Record<string, number>> = {
  eth_blockNumber: 10,
  eth_getBlockByNumber: 20,
  eth_getTransactionReceipt: 20,
  eth_call: 26,
  eth_getLogs: 60,
  getSignaturesForAddress: 40,
  getTransactions: 50, // Stellar
};
/** A pacer: each call waits until Alchemy has room for its compute units under cuPerSec, the free plan's unless given. */
export function alchemyPacer(now: () => number = Date.now, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)), cuPerSec: number = ALCHEMY_CU_PER_SEC) {
  let nextFreeAt = 0;
  return async (cu: number): Promise<void> => {
    const t = now();
    const start = Math.max(t, nextFreeAt);
    nextFreeAt = start + (cu * 1000) / cuPerSec;
    if (start > t) await sleep(start - t);
  };
}

/** The one pacer every Alchemy call in this process shares. */
export const alchemyTurn = alchemyPacer(undefined, undefined, alchemyPlan().cuPerSec);

/**
 * Helius's free plan allows 10 requests a second. Calls to Helius wait their turn at 8 a second (a batch counts each
 * call in it), so a read is not refused for speed. Every call costs 1 credit on the free plan's 1M a month.
 */
export const HELIUS_PER_SEC = 8;
export function heliusPacer(now: () => number = Date.now, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {
  let nextFreeAt = 0;
  return async (calls: number): Promise<void> => {
    const t = now();
    const start = Math.max(t, nextFreeAt);
    nextFreeAt = start + (Math.max(1, calls) * 1000) / HELIUS_PER_SEC;
    if (start > t) await sleep(start - t);
  };
}
/**
 * mainnet.base.org names its limit in its refusals: "25/second request limit reached" (code -32007), and it counts every
 * call inside a batch (measured Nov 11 2026: of 76 receipt batches of 10 sent for one hour, 21 came back with 4 to 7 of
 * their calls refused and 8 with HTTP 429, so 47 batches cost 76 requests). Calls to it wait their turn at 20 a second,
 * a batch counting each call in it, so nothing is refused and asked again.
 */
export const PUBLIC_BASE_PER_SEC = 20;
export function publicBasePacer(now: () => number = Date.now, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {
  let nextFreeAt = 0;
  return async (calls: number): Promise<void> => {
    const t = now();
    const start = Math.max(t, nextFreeAt);
    nextFreeAt = start + (Math.max(1, calls) * 1000) / PUBLIC_BASE_PER_SEC;
    if (start > t) await sleep(start - t);
  };
}
/** The one pacer every call to mainnet.base.org in this process shares. */
export const publicBaseTurn = publicBasePacer();
/** The one pacer every Helius call in this process shares. */
export const heliusTurn = heliusPacer();
/** Calls in one request body. */
export const bodyCalls = (body: unknown) => (Array.isArray(body) ? body.length : 1);

/**
 * dRPC's free plan allows 120,000 compute units a minute for an address, 20 a call: 100 calls a second, and it says
 * 50,400 a minute at busy times, 42 a second (docs/RPC Sources 2026-10-07.md). Calls to dRPC wait their turn at 30 a
 * second, a batch counting each call in it.
 */
export const DRPC_PER_SEC = 30;
export function drpcPacer(now: () => number = Date.now, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {
  let nextFreeAt = 0;
  return async (calls: number): Promise<void> => {
    const t = now();
    const start = Math.max(t, nextFreeAt);
    nextFreeAt = start + (Math.max(1, calls) * 1000) / DRPC_PER_SEC;
    if (start > t) await sleep(start - t);
  };
}
/** The one pacer every call to dRPC in this process shares. */
export const drpcTurn = drpcPacer();

/** Waits the turn a provider's limit needs before a request: Alchemy's compute units, Helius's calls, dRPC's calls, Base's public node's requests. */
export async function providerTurn(url: string, body: unknown): Promise<void> {
  if (isAlchemy(url)) await alchemyTurn(bodyCu(body));
  else if (isHelius(url)) await heliusTurn(bodyCalls(body));
  else if (isDrpc(url)) await drpcTurn(bodyCalls(body));
  else if (url === PUBLIC_BASE) await publicBaseTurn(bodyCalls(body));
}

/**
 * Posts a JSON-RPC body to dRPC within its free plan's batch cap: a batch larger than DRPC_BATCH goes as several,
 * answers joined in order. Anything else is posted as it is. `postOne` returns the parsed answer.
 */
export async function drpcSplit<T>(body: unknown, postOne: (part: unknown) => Promise<T>): Promise<T | unknown[]> {
  if (!Array.isArray(body) || body.length <= DRPC_BATCH) return postOne(body);
  const out: unknown[] = [];
  for (let i = 0; i < body.length; i += DRPC_BATCH) {
    const ans = await postOne(body.slice(i, i + DRPC_BATCH));
    if (!Array.isArray(ans)) return ans as T;
    out.push(...ans);
  }
  return out;
}

/** The compute units one request body costs: a batch costs each call in it. */
export function bodyCu(body: unknown): number {
  const calls = Array.isArray(body) ? body : [body];
  return calls.reduce((s: number, c) => s + (ALCHEMY_CU[String((c as { method?: string })?.method)] ?? 20), 0);
}

/**
 * The viem transport for Base's EAS Close: BASE_RPC_URL when set; otherwise Alchemy, falling back to mainnet.base.org
 * and then dRPC (each logged); with no key, mainnet.base.org alone, as before.
 */
export function baseTransport(env: Env = process.env, opts: { timeout?: number; retryCount?: number } = {}): Transport {
  const override = env.BASE_RPC_URL;
  if (override !== undefined) return http(override, opts);
  const a = alchemyUrl("base", env);
  const d = drpcUrl("base", env);
  if (!a && !d) return http(PUBLIC_BASE, opts);
  const first = a ?? PUBLIC_BASE;
  const list: Transport[] = [];
  if (a) list.push(http(a, opts));
  list.push(http(PUBLIC_BASE, a ? { ...opts, onFetchRequest: () => logFallback("base_eas", a, PUBLIC_BASE, "alchemy did not answer", env) } : opts));
  if (d) list.push(http(d, { ...opts, fetchOptions: { headers: rpcHeaders(d, env) }, onFetchRequest: () => logFallback("base_eas", first, d, "earlier node did not answer", env) }));
  return fallback(list, { retryCount: 0 });
}
