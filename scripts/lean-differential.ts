/**
 * Differential test between the Lean model in lean/Recount.lean and the TypeScript that recounts $MINTS
 * (countSolanaDay in oracle/src/lib/oracle/recount.ts, which pages with tallySigs). The Lean theorems are about the
 * model. This test checks that the model and the code give the same answer on generated chains, so the theorems
 * hold for the code on every case run here.
 *
 * Each case is a chain answered newest first (the order getSignaturesForAddress returns), with successful and failed
 * signatures, signatures with no block time, signatures newer than the day and older than it. The TypeScript reads it
 * through a fake RPC that pages with `before` and `limit`, so there is no network. Both sides must give the same count,
 * or both must stop at the page cap.
 *
 * Needs the model built first: (cd lean && lake build). Run: node --import tsx scripts/lean-differential.ts [cases]
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SIGS_PAGE } from "../oracle/src/lib/indices/fetchers";
import { countSolanaDay } from "../oracle/src/lib/oracle/recount";

declare global {
  interface RequestInit {
    cache?: "default" | "force-cache" | "no-cache" | "no-store" | "only-if-cached" | "reload";
  }
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODEL = path.join(root, "lean", ".lake", "build", "bin", "recount-model");
const RPC = "http://rpc.invalid/";
const DAY = "2026-11-17";
const LO = Date.parse(`${DAY}T00:00:00Z`) / 1000;
const HI = LO + 86_400;

type Sig = { signature: string; blockTime: number | null; err: unknown };

/** A seeded generator (mulberry32), so a failing case can be run again from its seed. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A chain newest first: block times never rise, some signatures have none, some failed. */
function chain(seed: number): Sig[] {
  const r = rng(seed);
  // Up to three and a half pages, so the page edges and the last short page are crossed.
  const n = Math.floor(r() * SIGS_PAGE * 3.5);
  let t = HI + Math.floor(r() * 7_200) - 3_600; // start inside the day or up to an hour after it
  const step = Math.max(1, Math.floor(r() * 120)); // how fast the chain goes back in time
  const nullShare = r() < 0.3 ? r() * 0.05 : 0;
  const errShare = r() * 0.3;
  const sigs: Sig[] = [];
  for (let i = 0; i < n; i++) {
    t -= Math.floor(r() * step); // equal times are allowed
    const untimed = r() < nullShare;
    sigs.push({ signature: `s${i}`, blockTime: untimed ? null : t, err: r() < errShare ? { InstructionError: [0, "Custom"] } : null });
  }
  return sigs;
}

/** getSignaturesForAddress over `sigs`: `limit` signatures after the `before` cursor. */
function fakeRpc(sigs: Sig[]): typeof fetch {
  const at = new Map(sigs.map((s, i) => [s.signature, i]));
  return (async (_input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { params: [string, { limit: number; before?: string }] };
    const { limit, before } = body.params[1];
    const from = before == null ? 0 : (at.get(before) ?? sigs.length) + 1;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: sigs.slice(from, from + limit) }), { status: 200 });
  }) as typeof fetch;
}

const line = (sigs: Sig[], maxPages: number) =>
  [SIGS_PAGE, LO, HI, maxPages, ...sigs.map((s) => `${s.blockTime ?? "_"}:${s.err == null ? 1 : 0}`)].join(" ");

async function main() {
  const cases = Number(process.argv[2] ?? 300);
  const inputs: { seed: number; sigs: Sig[]; maxPages: number }[] = [];
  for (let seed = 1; seed <= cases; seed++) {
    const sigs = chain(seed);
    // Mostly the code's own cap (400 pages); one case in five with a cap of 1 to 3 pages, so the cap is crossed too.
    const maxPages = seed % 5 === 0 ? 1 + (seed % 3) : 400;
    inputs.push({ seed, sigs, maxPages });
  }

  const run = spawnSync(MODEL, [], { input: inputs.map((c) => line(c.sigs, c.maxPages)).join("\n") + "\n", encoding: "utf8", maxBuffer: 1 << 28 });
  assert.equal(run.status, 0, `the Lean model did not run (build it with: cd lean && lake build): ${run.error ?? run.stderr}`);
  const lean = run.stdout.trim().split("\n");
  assert.equal(lean.length, inputs.length, "the Lean model answered a different number of cases");

  let counted = 0;
  let capped = 0;
  for (const [i, c] of inputs.entries()) {
    const ts = await countSolanaDay(RPC, "acct", DAY, { fetchImpl: fakeRpc(c.sigs), delayMs: 0, retryMs: 0, maxPages: c.maxPages });
    const tsAnswer = ts.value == null ? (ts.error === "page_cap" ? "cap" : `error ${ts.error}`) : String(ts.value);
    assert.equal(tsAnswer, lean[i], `seed ${c.seed}: TypeScript ${tsAnswer}, Lean ${lean[i]} (${c.sigs.length} signatures, ${c.maxPages} pages)`);
    if (tsAnswer === "cap") capped++;
    else counted++;
  }
  assert.ok(counted > 0 && capped > 0, "the cases must cover both a count and the page cap");
  console.log(`ok ${counted} counts and ${capped} page caps agree between the TypeScript and the Lean model`);
  console.log(`${inputs.length} passed`);
}

await main();
