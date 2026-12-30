/**
 * Differential tests between the Lean models in lean/ and the TypeScript they model. The Lean theorems are about the
 * models. These tests check that each model and its code give the same answer on generated inputs, so the theorems
 * hold for the code on every case run here.
 *
 * 1. lean/Recount.lean and countSolanaDay in oracle/src/lib/oracle/recount.ts (which pages with tallySigs), the
 *    $MINTS recount. Then the co-sign rule and recountAndCosign in oracle/src/lib/oracle/cosign.ts, with a number signed
 *    again under a new publisher's key.
 * 2. lean/Mirror.lean and planPrints in scripts/mirror.ts, the mirror's rule that the record only grows.
 * 3. lean/Seal.lean and src/seal.ts: firstPrintFromSeals, the first print a venue settles on, and the verdict of
 *    checkSeal. For the verdict, SHA-256, JSON.parse, canonicalSealJson and otsDigestHex are run here and their
 *    results passed to the model, which checks only how checkSeal combines them.
 * 4. lean/Settle.lean and evm/settle.ts: what a question on a signed number pays, and which report decides it. Then
 *    lean/Keys.lean and src/keysetSettle.ts: the same when the signing keys change. And lean/Together.lean and
 *    evm/recounts.ts: the same when several recount keys each have to give the answer.
 * 5. lean/Final.lean and signFinals, cosignFinal and turn in oracle/: which final reports the recount signs, one a period.
 * 6. lean/Ranges.lean and evm/src/TickerzReporter.sol: what a market of ranges pays. The contract runs in evm/, which has
 *    its own packages, so the two meet in evm/test/fixtures/ranges.json: here the model must give every answer in it, and
 *    evm/test/reporter.test.ts asks the contract for the same ones. After a change to the model or the cases, run
 *    node --import tsx scripts/lean-differential.ts --write-ranges
 *
 * Recount cases:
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
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { signFinals } from "../oracle/scripts/cosign";
import { indexByTicker, WITHDRAWN } from "../oracle/src/lib/indices/registry";
import { MISREAD } from "../oracle/src/lib/indices/misreads";
import { cosignFinal, recountAndCosign, type CountFile } from "../oracle/src/lib/oracle/cosign";
import { cosign, signReport, type Renewal, type Report, type ReportEnvelope } from "../oracle/src/lib/oracle/report";
import { ruleHash, signedRule } from "../oracle/src/lib/oracle/rules";
import { base58Decode } from "../oracle/src/lib/solanaTx";
import { turn } from "../oracle/src/lib/oracle/turn";
import { planPrints } from "./mirror";
import { bare, COSIGN, seenBy, settleAll } from "../evm/recounts";
import { onchain, read, seenWhenSigned, settle, type KeysFor, type Question, type Seen } from "../evm/settle";
import { KEYS, made } from "../evm/test/settle-made";
import { loggedKeysets, readLogs } from "../src/keyset";
import { open, settleUnder, stretch, stretches } from "../src/keysetSettle";
import { history, pays } from "../test/keyset-make";
import { timeOf } from "./key-drill";
import { address, finalOf, report as fields, rng as lcg, RULE, seal, secret, sign, to58 } from "../evm/test/signing";
import { canonicalSealJson, checkSeal, firstPrintFromSeals, otsDigestHex, type SealedFile, type SealProof, type SealRecord, type SealRow } from "../src/seal";

declare global {
  interface RequestInit {
    cache?: "default" | "force-cache" | "no-cache" | "no-store" | "only-if-cached" | "reload";
  }
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODEL = path.join(root, "lean", ".lake", "build", "bin", "recount-model");
const MIRROR_MODEL = path.join(root, "lean", ".lake", "build", "bin", "mirror-model");
const SEAL_MODEL = path.join(root, "lean", ".lake", "build", "bin", "seal-model");
const SETTLE_MODEL = path.join(root, "lean", ".lake", "build", "bin", "settle-model");
const FINAL_MODEL = path.join(root, "lean", ".lake", "build", "bin", "final-model");
const RANGES_MODEL = path.join(root, "lean", ".lake", "build", "bin", "ranges-model");
const RANGES_FILE = path.join(root, "evm", "test", "fixtures", "ranges.json");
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

async function recountCases(cases: number): Promise<number> {
  const inputs: { seed: number; sigs: Sig[]; maxPages: number }[] = [];
  for (let seed = 1; seed <= cases; seed++) {
    const sigs = chain(seed);
    // Mostly the code's own cap (400 pages); one case in five with a cap of 1 to 3 pages, so the cap is crossed too.
    const maxPages = seed % 5 === 0 ? 1 + (seed % 3) : 400;
    inputs.push({ seed, sigs, maxPages });
  }

  // Each case twice: the plain reader, and the whole-day read the public recount uses (`whole`).
  const modes = [false, true];
  const run = spawnSync(MODEL, [], { input: inputs.flatMap((c) => modes.map((whole) => (whole ? "whole " : "") + line(c.sigs, c.maxPages))).join("\n") + "\n", encoding: "utf8", maxBuffer: 1 << 28 });
  assert.equal(run.status, 0, `the Lean model did not run (build it with: cd lean && lake build): ${run.error ?? run.stderr}`);
  const lean = run.stdout.trim().split("\n");
  assert.equal(lean.length, inputs.length * modes.length, "the Lean model answered a different number of cases");

  let counted = 0;
  let capped = 0;
  const whole = { counted: 0, capped: 0, start: 0, ends: 0 };
  for (const [i, c] of inputs.entries()) {
    for (const [m, isWhole] of modes.entries()) {
      const ts = await countSolanaDay(RPC, "acct", DAY, { fetchImpl: fakeRpc(c.sigs), delayMs: 0, retryMs: 0, maxPages: c.maxPages, whole: isWhole });
      const tsAnswer = ts.value == null ? (ts.error === "page_cap" ? "cap" : `error ${ts.error}`) : String(ts.value);
      const leanAnswer = lean[i * modes.length + m];
      assert.equal(tsAnswer, leanAnswer, `seed ${c.seed}${isWhole ? ", whole" : ""}: TypeScript ${tsAnswer}, Lean ${leanAnswer} (${c.sigs.length} signatures, ${c.maxPages} pages)`);
      if (!isWhole) {
        if (tsAnswer === "cap") capped++;
        else counted++;
      } else if (tsAnswer === "cap") whole.capped++;
      else if (tsAnswer === "error start_not_after_day_end") whole.start++;
      else if (tsAnswer === "error history_ends_inside_day") whole.ends++;
      else whole.counted++;
    }
  }
  assert.ok(counted > 0 && capped > 0, "the cases must cover both a count and the page cap");
  assert.ok(whole.counted > 0 && whole.capped > 0 && whole.start > 0 && whole.ends > 0, `the whole-day cases must cover a count and each refusal: ${JSON.stringify(whole)}`);
  console.log(`ok ${counted} counts and ${capped} page caps agree between countSolanaDay and lean/Recount.lean`);
  console.log(`ok whole-day read: ${whole.counted} counts, ${whole.start} that start inside the day, ${whole.ends} that end inside it and ${whole.capped} page caps agree`);
  return inputs.length * modes.length;
}

/**
 * The co-sign rule on a real $JOBS report. In most cases the number was signed before by a key that is now closed, and one
 * thing is off or nothing: the list, the recount's file for the old report, whose signature it is, or the signature. The
 * Bureau's answer is made here. The model is told only what is off, what was counted and the times.
 */
async function againCases(cases: number): Promise<number> {
  const r = rng(29), pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!, HOUR = 3_600_000, LIMIT = 6 * HOUR, FIRST = Date.parse("2026-12-04T15:10:12.246Z");
  const key = (i: number) => to58(Buffer.concat([secret(i), base58Decode(address(i))])), iso = (ms: number) => new Date(ms).toISOString();
  const rule = signedRule(indexByTicker("JOBS")!, "2026-11-01", 1)!;
  const report = (publisher: string, at: number, value: string): Report => ({
    schema: "tickerz-report/1", kind: "index", ticker: "JOBS", period: "2026-11-01", period_start: 1793491200, value, decimals: rule.decimals, unit: rule.unit, cadence: rule.cadence, rule: { version: 1, hash: ruleHash(rule) },
    sources: [{ provider: "x", value, snapshot_sha256: "cd".repeat(32), fetched_at: iso(FIRST) }], agreement: "official", settleable: rule.settleable, status: "provisional", corrects: null, finalizes: null, published_at: iso(at), publisher,
  }) as Report;
  const sign = (x: Report, k: number) => signReport(x, key(k), undefined, { pqSeed: null });
  const OFF = ["nothing", "nothing", "no list", "another list", "another value", "no file", "another file", "another key", "bad signature"] as const;
  // One report in three is final, or not what the published rule says.
  const WRONG: Record<string, (old: ReportEnvelope) => Partial<Report>> = {
    provisional: (old) => ({ status: "final", finalizes: old.hash }), start: () => ({ period_start: 1793491200 + 60 }), rule: () => pick([{ rule: { version: 1, hash: "ab".repeat(32) } }, { rule: { version: 9, hash: ruleHash(rule) } }]),
    says: () => pick<Partial<Report>>([{ unit: "other" }, { settleable: !rule.settleable }, { decimals: rule.decimals + 1 }]),
  };
  const lines: string[] = [], ts: string[] = [], reached = new Map<string, number>();
  for (let i = 0; i < cases; i++) {
    const wrong = pick(["", "", "", "", "", "", "", "", ...Object.keys(WRONG)]);
    const off = pick(OFF), signedAt = FIRST + pick([1, HOUR, 30 * 24 * HOUR]), old = sign(report(address(3), FIRST, "-6000"), 3);
    const now = pick([FIRST, signedAt]) + LIMIT + pick([-1, 0, 1, HOUR]);
    const env = sign({ ...report(address(1), signedAt, off === "another value" ? "-7000" : "-6000"), ...WRONG[wrong]?.(old) }, 1), other = sign(report(address(3), FIRST + 5, "-6000"), 3);
    const entry = (e: ReportEnvelope): Renewal => ({ ticker: "JOBS", period: "2026-11-01", hash: e.hash, publisher: address(3), published_at: e.report.published_at });
    const renewals = off === "no list" ? [] : [entry(off === "another list" ? { ...old, hash: "ef".repeat(32) } : old)];
    const about = off === "another file" ? other : old, by = cosign(about.hash, key(off === "another key" ? 4 : 2));
    const earlier: CountFile | null = off === "no file" ? null : { report_hash: about.hash, ticker: "JOBS", period: "2026-11-01", value: "-6000", publisher: address(3), ...by, ...(off === "bad signature" ? { signature: cosign(other.hash, key(2)).signature } : {}), at: iso(FIRST + HOUR) };
    // What the Bureau says now: the signed number, another one, or nothing for the month.
    const count = pick([env.report.value, env.report.value, "-9000", null]);
    const data = [{ year: "2026", period: "M10", value: "159500" }, ...(count == null ? [] : [{ year: "2026", period: "M11", value: String(159500 + Number(count) / 1000) }])];
    let asked = 0;
    const fetchImpl = (async (url: string | URL | Request) => { asked++; return String(url) === "https://api.bls.gov/publicAPI/v1/timeseries/data/" ? new Response(JSON.stringify({ status: "REQUEST_SUCCEEDED", Results: { series: [{ data }] } })) : new Response("", { status: 404 }); }) as typeof fetch;
    const got = await recountAndCosign(env, key(2), { publisher: address(1), earlier, renewals, now, fetchImpl });
    if (got.status === "cosigned") assert.deepEqual(got.cosignature, cosign(env.hash, key(2)), "the recount signs this report, with its own key");
    const facts = [!["no list", "another list", "another value"].includes(off), !["no file", "another file"].includes(off), !["no file", "another key"].includes(off), !["no file", "bad signature"].includes(off)];
    assert.equal(asked === 0, wrong !== "" || facts.every(Boolean), `again case ${i + 1} (${off}, ${wrong}): the source is read unless the report is refused or the number was signed before`);
    lines.push(`again ${[...Object.keys(WRONG).map((k) => k !== wrong), ...facts].map(Number).join(",")} ${count ?? "_"} ${env.report.value} ${now} ${signedAt} ${FIRST} ${LIMIT}`);
    ts.push(got.status === "rejected" ? `rejected ${got.reason}` : got.status);
    const how = wrong ? `refused ${wrong}` : `${facts.every(Boolean) ? "again" : facts[0] ? "listed" : "new"} ${got.status}`;
    reached.set(how, (reached.get(how) ?? 0) + 1);
  }
  const run = spawnSync(MODEL, [], { input: lines.join("\n") + "\n", encoding: "utf8" });
  assert.equal(run.status, 0, `the Lean model did not run (build it with: cd lean && lake build): ${run.error ?? run.stderr}`);
  const lean = run.stdout.trim().split("\n");
  for (const [i, line] of lines.entries()) assert.equal(ts[i], lean[i], `again case ${i + 1}: ${line}`);
  for (const how of ["again cosigned", "listed cosigned", "listed late", "listed dispute", "new cosigned", "new late", "new dispute", ...Object.keys(WRONG).map((k) => `refused ${k}`)]) assert.ok(reached.has(how), `no case reached: ${how}`);
  const again = reached.get("again cosigned")!, refused = Object.keys(WRONG).reduce((n, k) => n + reached.get(`refused ${k}`)!, 0);
  console.log(`ok ${again} numbers signed again without a count, ${refused} refused and ${cases - again - refused} counted agree between recountAndCosign and lean/Recount.lean`);
  return cases;
}

// ---------------------------------------------------------------------------------------------------------------
// The mirror
// ---------------------------------------------------------------------------------------------------------------

type MRow = { period: string; value: string; settlement: string; revised: boolean };
const HEADER = "ticker,period,value,settlement_value,revised,revised_on,band,z,proof_day,bitcoin_height,proof_url\n";
const csv = (rows: MRow[]) => HEADER + rows.map((r) => `LONELY,${r.period},${r.value},${r.settlement},${r.revised},,Quiet,0.1,,,\n`).join("");
const enc = (rows: MRow[]) => rows.map((r) => `${r.period},${r.value},${r.settlement},${r.revised ? 1 : 0}`).join(";");

/** A file held here and the next download: a window that moves on, with first prints, revisions and every way to break the record. */
function mirrorCase(seed: number): { old: MRow[] | null; fresh: MRow[] } {
  const r = rng(seed);
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const day = (i: number) => `2026-01-${String(i).padStart(2, "0")}`;
  const values = ["", "1", "2", "3"];
  const start = 1 + Math.floor(r() * 5), len = Math.floor(r() * 12);
  const old: MRow[] = [];
  for (let i = start; i < start + len; i++) {
    const v = pick(values.slice(1));
    old.push({ period: day(i), value: v, settlement: r() < 0.7 ? v : "", revised: false });
  }
  // The download: the same periods from a later start, with new periods after them.
  const shift = Math.floor(r() * 4), extra = Math.floor(r() * 4);
  const fresh: MRow[] = old.slice(shift).map((x) => {
    const y = { ...x };
    if (!y.settlement && r() < 0.6) y.settlement = r() < 0.8 ? y.value : pick(values); // its first print arrives
    if (r() < 0.15) { y.value = pick(values); y.revised = r() < 0.5; } // a new value, a revision or not
    if (r() < 0.06) y.settlement = pick(values); // a first print changes
    return y;
  });
  for (let i = 0; i < extra; i++) fresh.push({ period: day(start + len + i), value: pick(values), settlement: pick(values), revised: false });
  if (fresh.length > 2 && r() < 0.1) fresh.splice(1 + Math.floor(r() * (fresh.length - 1)), 1); // a period disappears
  if (fresh.length && r() < 0.05) fresh.push({ ...pick(fresh) }); // a period twice
  if (r() < 0.04) fresh.length = 0; // an empty download
  return { old: r() < 0.1 ? null : old, fresh };
}

class Exit extends Error {}

/** planPrints as the run uses it: null is skip, a problem or a stop is fail, else the rows it would write. */
function runPlan(old: MRow[] | null, fresh: MRow[]): string {
  const exit = process.exit, error = console.error;
  process.exit = (() => { throw new Exit(); }) as typeof process.exit;
  console.error = () => {};
  try {
    const p = planPrints("LONELY", old === null ? null : csv(old), csv(fresh));
    if (p === null) return "skip";
    if (p.problems.length) return "fail";
    const rows = (p.text ?? "").split("\n").slice(1).filter(Boolean).map((l) => l.split(","));
    return rows.map((f) => `${f[1]},${f[2]},${f[3]},${f[4] === "true" ? 1 : 0}`).join(";");
  } catch (e) {
    if (e instanceof Exit) return "fail";
    throw e;
  } finally {
    process.exit = exit;
    console.error = error;
  }
}

function mirrorCases(cases: number): number {
  const inputs = Array.from({ length: cases }, (_, i) => ({ seed: i + 1, ...mirrorCase(i + 1) }));
  const run = spawnSync(MIRROR_MODEL, [], { input: inputs.map((c) => `${c.old === null ? "-" : enc(c.old)}\t${enc(c.fresh)}`).join("\n") + "\n", encoding: "utf8" });
  assert.equal(run.status, 0, `the Lean mirror model did not run (build it with: cd lean && lake build): ${run.error ?? run.stderr}`);
  const lean = run.stdout.split("\n").slice(0, inputs.length);
  const seen = { skip: 0, fail: 0, write: 0 };
  for (const [i, c] of inputs.entries()) {
    const ts = runPlan(c.old, c.fresh);
    assert.equal(ts, lean[i], `mirror seed ${c.seed}: TypeScript ${ts}, Lean ${lean[i]}`);
    seen[ts === "skip" || ts === "fail" ? ts : "write"]++;
  }
  assert.ok(seen.fail > 0 && seen.write > 0 && seen.skip > 0, "the cases must cover a skip, a failure and a write");
  console.log(`ok ${seen.write} writes, ${seen.fail} failures and ${seen.skip} skips agree between planPrints and lean/Mirror.lean`);
  return inputs.length;
}

// ---------------------------------------------------------------------------------------------------------------
// The seal
// ---------------------------------------------------------------------------------------------------------------

type GenRow = { ticker: string; period: string; value: number | string | null };
type GenSeal = { day: string; digest: string; rows: GenRow[] | "bad_json" | "no_rows" };

/** Seals in any order, some sharing a day, some unreadable, with rows the code skips beside rows it keeps. */
function sealSet(seed: number): { seals: GenSeal[]; ticker: string; period: string } {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const tickers = ["MINTS", "mints", "Gigs", "GIGS", ""];
  const periods = ["2026-01-01", "2026-01-02", "2026-01-01T05:00:00Z", "2026-1-01", "x"];
  const days = ["2026-02-01", "2026-02-02", "2026-02-03", "2026-02-04", "2026-02-05"];
  const seals: GenSeal[] = Array.from({ length: Math.floor(r() * 6) }, (_, i) => {
    const kind = r();
    const rows: GenRow[] = Array.from({ length: Math.floor(r() * 4) }, () => ({
      ticker: pick(tickers), period: pick(periods), value: pick([null, "x", 0, 7, -3, 42, 45107]),
    }));
    return { day: pick(days), digest: `d${i}`, rows: kind < 0.08 ? "bad_json" : kind < 0.14 ? "no_rows" : rows };
  });
  return { seals, ticker: pick(["MINTS", "mints", "GIGS"]), period: pick(["2026-01-01", "2026-01-02"]) };
}

const record = (s: GenSeal): SealRecord => ({
  day: s.day, digest_sha256: s.digest, bitcoin_height: null,
  canonical_json: s.rows === "bad_json" ? "{" : s.rows === "no_rows" ? '{"rows":5}' : JSON.stringify({ kind: "index_seal", rows: s.rows }),
});
const encSeal = (s: GenSeal) =>
  `${s.day};${s.digest};` + (s.rows === "bad_json" || s.rows === "no_rows" ? "-"
    : s.rows.map((x) => `${x.ticker},${x.period},${typeof x.value === "number" ? x.value : "_"}`).join("~"));

const sha = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");

/** A copy of a .ots file that commits to `hex` instead: magic (31 bytes), version, hash op, then the 32-byte digest. */
function restamp(ots: Uint8Array, hex: string): Uint8Array {
  const out = ots.slice();
  out.set(Buffer.from(hex, "hex"), 33);
  return out;
}

/** A real seal changed the ways a served seal can be wrong: digest, day, text, rows, the .ots file or its copy. */
function sealProofCase(seed: number, fixtures: SealProof[]): { proof: SealProof; ots: Uint8Array; day: string } {
  const r = rng(seed);
  const base = fixtures[seed % fixtures.length];
  const proof: SealProof = { ...base };
  let ots: Uint8Array = new Uint8Array(Buffer.from(base.ots_proof_base64!, "base64"));
  let day = base.day;
  const m = Math.floor(r() * 15);
  if (m === 1) proof.digest_sha256 = sha("other");
  if (m === 2) day = "2026-10-04";
  if (m === 3) proof.day = "2026-10-04";
  if (m === 4) proof.canonical_json = base.canonical_json.replace('"rows":[', '"rows": [');
  if (m === 5) { proof.canonical_json = base.canonical_json.replace('"kind":"index_seal"', '"kind":"other"'); proof.digest_sha256 = sha(proof.canonical_json); }
  // A different seal text with the published digest left as it was: only the digest check can catch it.
  if (m === 14) proof.canonical_json = base.canonical_json.replace(/"revisions":0/, '"revisions":1');
  if (m === 6) { ots = ots.slice(); ots[40] ^= 1; }
  if (m === 7) delete proof.ots_proof_base64;
  if (m === 8) proof.ots_proof_base64 = Buffer.from(ots.slice(0, -1)).toString("base64");
  if (m === 9) { proof.canonical_json = "{"; proof.digest_sha256 = sha("{"); }
  if (m === 10) (proof as unknown as { canonical_json: unknown }).canonical_json = 5;
  // The .ots file commits to another digest, and the JSON has no copy of it, or the same wrong copy: only the ots check
  // can catch these.
  if (m === 12) { ots = ots.slice(); ots[40] ^= 1; delete proof.ots_proof_base64; }
  if (m === 13) { ots = ots.slice(); ots[40] ^= 1; proof.ots_proof_base64 = Buffer.from(ots).toString("base64"); }
  if (m === 11) {
    // Rows out of order: the text hashes to its digest, but does not rebuild.
    const j = JSON.parse(base.canonical_json) as { rows: SealRow[] };
    const text = base.canonical_json.replace(JSON.stringify(j.rows), JSON.stringify([...j.rows].reverse()));
    proof.canonical_json = text;
    proof.digest_sha256 = sha(text);
  }
  // A text changed with its digest is stamped again, so the .ots checks pass and only the check meant for it fails.
  if (m === 5 || m === 9 || m === 11) {
    ots = restamp(ots, proof.digest_sha256);
    if (proof.ots_proof_base64 != null) proof.ots_proof_base64 = Buffer.from(ots).toString("base64");
  }
  return { proof, ots, day };
}

/** What checkSeal reads, computed here and passed to the model as its Reading. */
function reading(proof: SealProof, ots: Uint8Array): string {
  const text = typeof proof.canonical_json === "string" ? proof.canonical_json : null;
  let parsed: { kind?: unknown; day?: unknown; since?: unknown; rows?: unknown; files?: unknown } | null = null;
  try { parsed = JSON.parse(text ?? ""); } catch { parsed = null; }
  let rebuilt: string | null = null;
  if (parsed && Array.isArray(parsed.rows) && (parsed.since === null || typeof parsed.since === "string") && (parsed.files === undefined || Array.isArray(parsed.files))) {
    try { rebuilt = canonicalSealJson(String(parsed.day), parsed.since as string | null, parsed.rows as SealRow[], (parsed.files ?? []) as SealedFile[]); } catch { rebuilt = null; }
  }
  const same = proof.ots_proof_base64 == null ? "_"
    : typeof proof.ots_proof_base64 === "string" && Buffer.from(proof.ots_proof_base64, "base64").equals(Buffer.from(ots)) ? "1" : "0";
  return [
    text === null ? "_" : sha(text), proof.digest_sha256, parsed?.kind === "index_seal" ? "1" : "0",
    typeof parsed?.day === "string" ? parsed.day : "_", proof.day,
    text === null ? "_" : sha(text), rebuilt === null ? "_" : sha(rebuilt), otsDigestHex(ots) ?? "_", same,
  ].join("|");
}

function sealCases(cases: number): number {
  const sets = Array.from({ length: cases }, (_, i) => sealSet(i + 1));
  const fixtures = ["seal-2026-10-03.json", "seal-2026-12-09.json"].map((f) => JSON.parse(readFileSync(path.join(root, "test", "fixtures", f), "utf8")) as SealProof);
  const proofs = Array.from({ length: cases }, (_, i) => sealProofCase(i + 1, fixtures));
  const lines = [
    ...sets.map((c) => `F\t${c.ticker.toUpperCase()}:${c.period}\t${c.seals.map(encSeal).join("|")}`),
    ...proofs.map((c) => `V\t${c.day}\t${reading(c.proof, c.ots)}`),
  ];
  const run = spawnSync(SEAL_MODEL, [], { input: lines.join("\n") + "\n", encoding: "utf8" });
  assert.equal(run.status, 0, `the Lean seal model did not run (build it with: cd lean && lake build): ${run.error ?? run.stderr}`);
  const lean = run.stdout.split("\n").slice(0, lines.length);
  let found = 0, none = 0, pass = 0, fail = 0;
  for (const [i, c] of sets.entries()) {
    const fp = firstPrintFromSeals(c.seals.map(record), c.ticker, c.period);
    const ts = fp ? `${fp.value},${fp.sealed_day},${fp.digest_sha256}` : "none";
    assert.equal(ts, lean[i], `first print seed ${i + 1}: TypeScript ${ts}, Lean ${lean[i]}`);
    if (fp) found++; else none++;
  }
  for (const [i, c] of proofs.entries()) {
    const ts = checkSeal(c.proof, c.ots, c.day).every((x) => x.ok) ? "pass" : "fail";
    assert.equal(ts, lean[sets.length + i], `verdict seed ${i + 1}: TypeScript ${ts}, Lean ${lean[sets.length + i]}`);
    if (ts === "pass") pass++; else fail++;
  }
  assert.ok(found > 0 && none > 0 && pass > 0 && fail > 0, "the cases must cover a first print, none, a pass and a failure");
  console.log(`ok ${found} first prints and ${none} with none, ${pass} passing and ${fail} failing seals agree between src/seal.ts and lean/Seal.lean`);
  return lines.length;
}

// ---------------------------------------------------------------------------------------------------------------
// Settlement
// ---------------------------------------------------------------------------------------------------------------

/** Hashes and names as the small numbers the model reads. The same text is the same number in every case. */
const numbered = new Map<string, number>();
const n = (text: string) => numbered.get(text) ?? (numbered.set(text, numbered.size + 1), numbered.size);

/** The reports out by `now`, in order, as the model takes them: only those whose shape and signatures are good. Whether a recount counts is for the model to say. */
function events(seen: readonly Seen[], now: number, keys: KeysFor = KEYS): string {
  const line = (f: ReturnType<typeof read>["f"], hash: string) =>
    [n(hash), n(f.ticker), n(f.rule), f.periodStart, f.value, f.decimals, f.publishedAt, f.status[0], f.settleable ? 1 : 0, f.replaces ? n(f.replaces) : "_"].join(",");
  return [...seen].sort((a, b) => a.at - b.at).filter((s) => s.at <= now).flatMap((s) => {
    try {
      const { f, recounted } = read(s, typeof keys === "function" ? keys(s) : keys);
      return [[line(f, s.report.hash), recounted ? 1 : 0, s.at].join("/")];
    } catch { return []; }
  }).join("|");
}

/** Every reason a report made at random can be refused. If one is never reached, the test says nothing about that rule. */
const REFUSED = ["already_here", "not_newer", "not_the_one_it_corrects", "wrong_time", "only_a_final_report_is_recounted", "not_signed_by_tickerz", "not_signed_by_the_recount"];

const asked = (q: Question) => { const o = onchain(q); return [n(q.ticker), n(q.rule), o.periodStart, o.periodEnd, o.above, o.decimals, o.deadline].join(","); };

function settleCases(cases: number): number {
  const r = lcg(7), all = Array.from({ length: cases }, () => { const { q, seen, moments } = made(r); return { q, seen, now: moments[Math.floor(r() * moments.length)]! }; });
  const lines = all.map(({ q, seen, now }) => {
    return `${asked(q)}\t${now}\t${events(seen, now)}`;
  });
  const run = spawnSync(SETTLE_MODEL, [], { input: lines.join("\n") + "\n", encoding: "utf8" });
  assert.equal(run.status, 0, `the Lean settlement model did not run (build it with: cd lean && lake build): ${run.error ?? run.stderr}`);
  const lean = run.stdout.split("\n").slice(0, lines.length), tally = { yes: 0, no: 0, void: 0, open: 0 }, reached = new Set<string>();
  for (const [i, { q, seen, now }] of all.entries()) {
    const { answer, report, refused } = settle(q, seen, now, KEYS), read = refused.filter((x) => !/^not_signed/.test(x.why)).length;
    const ts = `${answer === "yes" || answer === "no" ? `${answer} ${n(report!)}` : answer}, ${read} refused`;
    assert.equal(ts, lean[i], `settlement case ${i + 1}: TypeScript ${ts}, Lean ${lean[i]}\n${lines[i]}`);
    tally[answer]++;
    for (const x of refused) reached.add(x.why);
  }
  assert.ok(Object.values(tally).every((x) => x > 0), "the cases must cover yes, no, void and open");
  assert.deepEqual(REFUSED.filter((x) => !reached.has(x)), [], "the cases must reach every reason a report is refused");
  console.log(`ok ${tally.yes} yes, ${tally.no} no, ${tally.void} void and ${tally.open} open agree between evm/settle.ts and lean/Settle.lean`);
  return lines.length;
}

/** Every way settleAll reaches its answer, and a yes or a no with no one report behind it. */
const TOGETHER = ["above", "not_above", "recounts_disagree", "came_late", "corrected_in_time", "no_recounted_number", "waiting_for_corrections", "waiting_for_the_number", "two reports"];

/**
 * One to three recount keys, each with its own files: for one of up to three final reports of the same number, or for none.
 * A file can be from before its report, from the last second before the deadline or from the deadline itself.
 */
function togetherCases(cases: number): number {
  const r = lcg(13), pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!, dir = mkdtempSync(path.join(tmpdir(), "together-"));
  const T = 1796396400, DAY = 86_400, iso = (t: number) => new Date(t * 1000).toISOString(), plain = (t: number) => iso(t).replace(".000Z", "Z");
  const lines: string[] = [], says: string[] = [], reached = new Map<string, number>();
  try {
    for (let i = 0; i < cases; i++) {
      const folder = path.join(dir, String(i)), due = T + pick([2, 3, 4]) * DAY, prov = seal(fields({ value: pick(["3", "5"]), published_at: iso(T) }));
      const finals = Array.from({ length: pick([1, 1, 2, 3]) }, (_, k) => finalOf(prov, { published_at: iso(T + DAY + k), ...(k ? { value: pick(["3", "5", "9"]) } : {}) }));
      const reports = [prov, ...finals.map((f) => (r() < 0.8 ? bare(f) : f))];
      if (r() < 0.3) reports.push(seal(fields({ status: "corrected", corrects: pick(finals).hash, value: "1", published_at: iso(T + pick([1, 2, 3, 4]) * DAY) })));
      if (r() < 0.2) reports.reverse();
      const names = Array.from({ length: pick([1, 2, 2, 2, 3]) }, (_, k) => k + 3), same = pick(finals);
      const files = names.map((key) => new Map(r() < 0.12 ? [] : [r() < 0.65 ? same : pick(finals), ...(r() < 0.1 ? [pick(finals)] : [])].map((f) => [f.hash, pick([T, T + DAY, T + 1.5 * DAY, T + 2 * DAY, due - 1, due])])));
      for (const [k, key] of names.entries()) for (const [hash, at] of files[k]!) {
        const to = path.join(folder, address(key), "finals");
        mkdirSync(to, { recursive: true });
        writeFileSync(path.join(to, `${hash}.json`), JSON.stringify({ ...sign(key, COSIGN, hash), at: iso(at) }));
      }
      const q: Question = { ticker: "TEST", rule: RULE, period_start: "2026-11-01T00:00:00Z", period_end: "2026-12-01T00:00:00Z", above: "4", decimals: 0, deadline: plain(due) };
      const now = pick([T + 2 * DAY, T + 2.5 * DAY, T + 3 * DAY, due - 1, due, due + DAY - 2, due + DAY - 1, T + 9 * DAY]), list = reports.map((report) => ({ report }));
      const got = settleAll(q, list, now, address(1), names.map(address), folder);
      // The model is told when each report came and what is on file. Which signature counts, and from when, is for the model to say.
      const came = seenWhenSigned(reports.map((report) => ({ report: bare(report) })), { publisher: address(1), recount: address(3) }), all = events(came, Infinity, { publisher: address(1), recount: address(3) });
      const line = new Map(all.split("|").map((e) => [Number(e.split(",")[0]), e.split("/")[0]!]));
      lines.push(["together", asked(q), now, all, ...files.map((f) => reports.flatMap(({ hash }) => (f.has(hash) ? [`${line.get(n(hash))}/${f.get(hash)}`] : [])).join("|"))].join("\t"));
      says.push((got.answer === "yes" || got.answer === "no") && got.report ? `${got.answer} ${n(got.report)}` : got.answer);
      const way = (got.answer === "yes" || got.answer === "no") && !got.report ? "two reports" : got.why;
      reached.set(way, (reached.get(way) ?? 0) + 1);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const run = spawnSync(SETTLE_MODEL, [], { input: lines.join("\n") + "\n", encoding: "utf8" });
  assert.equal(run.status, 0, `the Lean settlement model did not run: ${run.error ?? run.stderr}`);
  const lean = run.stdout.split("\n");
  for (const [i, ts] of says.entries()) assert.equal(ts, lean[i], `recount keys case ${i + 1}: TypeScript ${ts}, Lean ${lean[i]}\n${lines[i]}`);
  assert.deepEqual(TOGETHER.filter((w) => !reached.has(w)), [], `the cases must reach every way to an answer: ${JSON.stringify([...reached])}`);
  console.log(`ok ${lines.length} questions asked of up to three recount keys agree between evm/recounts.ts and lean/Together.lean (${reached.get("recounts_disagree")} where they disagree)`);
  return lines.length;
}

/** When the keys change: every worked case in test/fixtures/keyset-cases.json, and histories made at random. */
function keysCases(cases: number): number {
  const r = lcg(11), all = [...pays, ...Array.from({ length: cases }, () => { const { question, now, w } = history(r); return { question, now, evidence: w.evidence(now), reports: w.seen }; })];
  const lines: string[] = [], says: string[] = [], tally: Record<string, number> = { yes: 0, no: 0, void: 0, open: 0 };
  let changed = 0, stopped = 0;
  for (const { question, now, evidence, reports } of all) {
    // The log up to now. What comes later is not there yet.
    const logs = evidence.logs.filter((l) => timeOf(l) <= now), e = { ...evidence, logs, places: evidence.places.map((p) => (p.log === readLogs(evidence.logs).head ? { ...p, log: readLogs(logs).head! } : p)) };
    let paid: ReturnType<typeof settleUnder>;
    try { paid = settleUnder(question, reports, e, now); } catch { stopped++; continue; }
    const log = readLogs(logs), parts = stretches(loggedKeysets(e.lists, e.pin, log), now);
    const under = parts.flatMap(({ from, ring }, i) => { const s = ring && stretch(ring, log, from, parts[i + 1]?.from ?? now, open(reports).reports); return ring && s ? [`${ring.version > 1 ? parts.find((p) => p.ring && p.ring.version >= ring.version)!.from : 0};${s.at};${events(s.seen, s.at, s.keys)}`] : []; });
    lines.push(["keys", asked(question), ...under].join("\t"));
    says.push(paid.answer === "yes" || paid.answer === "no" ? `${paid.answer} ${n(paid.report!)}` : paid.answer);
    tally[paid.answer]!++;
    if (under.length > 1) changed++;
  }
  const run = spawnSync(SETTLE_MODEL, [], { input: lines.join("\n") + "\n", encoding: "utf8" });
  assert.equal(run.status, 0, `the Lean settlement model did not run: ${run.error ?? run.stderr}`);
  const lean = run.stdout.split("\n");
  for (const [i, ts] of says.entries()) assert.equal(ts, lean[i], `key list case ${i + 1}: TypeScript ${ts}, Lean ${lean[i]}\n${lines[i]}`);
  assert.ok(Object.values(tally).every((x) => x >= cases / 100), `the cases must cover yes, no, void and open: ${JSON.stringify(tally)}`);
  assert.ok(changed >= cases / 4 && stopped <= all.length / 2, `too few cases change the keys (${changed}) or too many stop (${stopped})`);
  console.log(`ok ${tally.yes} yes, ${tally.no} no, ${tally.void} void and ${tally.open} open agree between src/keysetSettle.ts and lean/Keys.lean, ${changed} of them under more than one list (${stopped} give no answer)`);
  return lines.length;
}

/** Every answer cosignFinal has. */
const VERDICTS = ["signed", "invalid", "not_final", "not_the_number_it_finalizes", "not_counted_here", "disputed", "misread", "withdrawn", "signed_later_than_now", "dispute_time_not_over", "not_the_start_of_the_period", "not_the_rule_published_here", "not_what_the_rule_says"];

/**
 * Two runs of the job over up to four counted numbers, each with one thing off or nothing, some of one period: two counts
 * and two final reports of the same number, as someone with the publisher's key could make. The job runs as it does each
 * day, on a folder of files, and the model is told only what is off. The folder also holds a count and a final of the
 * same period under another publisher key. The model is not told: they must change nothing.
 */
async function finalCases(cases: number): Promise<number> {
  const r = rng(17), pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!, HOUR = 3_600_000, T0 = Date.parse("2026-12-04T15:10:12.246Z");
  const key = (i: number) => to58(Buffer.concat([secret(i), base58Decode(address(i))]));
  const def = indexByTicker("JOBS")!, rule = signedRule(def, "2026-11-01", 1)!;
  const sign = (x: Report) => signReport(x, key(1), undefined, { pqSeed: null });
  const base: Report = {
    schema: "tickerz-report/1", kind: "index", ticker: "JOBS", period: "2026-11-01", period_start: 1793491200, value: "-6000", decimals: rule.decimals, unit: rule.unit, cadence: rule.cadence, rule: { version: 1, hash: ruleHash(rule) },
    sources: [{ provider: "x", value: "-6000", snapshot_sha256: "cd".repeat(32), fetched_at: "2026-12-04T15:10:12.246Z" }], agreement: "official", settleable: rule.settleable, status: "provisional", corrects: null, finalizes: null, published_at: new Date(T0).toISOString(), publisher: address(1),
  } as Report;
  const made = (off: string, id: number, month: number) => {
    const m = MISREAD[0]!, w = WITHDRAWN[0]!, start = Date.UTC(2026, month, 1);
    const over: Partial<Report> = {
      period: new Date(start).toISOString().slice(0, 10), period_start: start / 1000, value: String(id),
      ...(off === "misread" ? { ticker: m.ticker, period: m.period, value: String(m.first), decimals: 0 } : off === "withdrawn" ? { ticker: w.ticker, period: w.period } : off === "start" ? { period_start: start / 1000 + 86_400 } : off === "spelled" ? { period: new Date(start).toISOString().slice(0, 7) } : {}),
      ...(off === "rule" ? { rule: { version: 1, hash: "ab".repeat(32) } } : off === "says" ? pick([{ settleable: !base.settleable }, { unit: "other" }, { cadence: "hour" as const }]) : {}),
    };
    const first = sign({ ...base, ...over, sources: base.sources.map((s) => ({ ...s, value: over.value! })) }), hourly = first.report.cadence === "hour";
    const at = T0 + (hourly ? 2 : 24) * HOUR + (off === "early" ? -1 : pick([0, 0, 1, HOUR]));
    let env: ReportEnvelope = { ...sign({ ...first.report, status: "final", finalizes: first.hash, published_at: new Date(at).toISOString(), ...(off === "other" ? { value: "77" } : {}) }), provisional_at: first.report.published_at };
    if (off === "invalid") env = { ...env, hash: "0".repeat(64) };
    if (off === "provisional") env = first;
    const count: CountFile = { publisher: address(1), report_hash: first.hash, ticker: first.report.ticker, period: off === "filed" ? "elsewhere" : first.report.period, value: first.report.value, ...cosign(off === "uncounted" ? "1".repeat(64) : first.hash, key(2)), at: new Date(T0 + id).toISOString() };
    const facts = [off !== "invalid", off !== "provisional", off !== "other", off !== "uncounted" && off !== "filed", off === "disputed", off === "misread", off === "withdrawn", hourly, off !== "start" && off !== "spelled" && !hourly, off !== "rule", off !== "says"].map(Number).join("");
    return { env, count, off, at, line: (p: number) => `${p},${id},${facts},${at},${T0}` };
  };
  const OFF = ["nothing", "nothing", "nothing", "nothing", "invalid", "provisional", "other", "uncounted", "filed", "disputed", "misread", "withdrawn", "early", "start", "spelled", "rule", "says"];
  const lines: string[] = [], ts: string[] = [], reached = new Set<string>();
  let given = 0, kept = 0;
  for (let i = 0; i < cases; i++) {
    const all = Array.from({ length: 1 + Math.floor(r() * 4) }, (_, k) => made(pick(OFF), k + 1, pick([8, 9, 10])));
    const last = Math.max(...all.map((x) => x.at)), nows = [last + pick([-1, 0, HOUR]), last + pick([0, 24 * HOUR])], of = (x: (typeof all)[number]) => `${x.env.report.ticker}|${x.env.report.period.slice(0, 7)}`, keys = [...new Set(all.map(of))], p = (x: (typeof all)[number]) => keys.indexOf(of(x));
    const out = mkdtempSync(path.join(tmpdir(), "finals-"));
    try {
      for (const d of ["cosigns", "disputes"]) mkdirSync(path.join(out, d));
      for (const x of all) writeFileSync(path.join(out, "cosigns", `${x.count.report_hash}.json`), JSON.stringify(x.count));
      for (const x of all) if (x.off === "disputed") writeFileSync(path.join(out, "disputes", `${x.count.report_hash}.json`), "{}");
      const other = made("nothing", 9, Number(all[0]!.env.report.period.slice(5, 7)) - 1), theirs = "ab".repeat(32);
      mkdirSync(path.join(out, "finals"));
      writeFileSync(path.join(out, "cosigns", `${other.count.report_hash}.json`), JSON.stringify({ ...other.count, publisher: address(3) }));
      writeFileSync(path.join(out, "finals", `${theirs}.json`), JSON.stringify({ ...all[0]!.count, publisher: address(3), report_hash: theirs, finalizes: theirs }));
      // The job asks for the newest count first, and not again for a period that has its signature.
      const order = [...all].reverse(), judged: string[] = [];
      for (const now of nows) {
        for (const x of order) { const v = cosignFinal(x.env, x.count, key(2), { now, disputed: x.off === "disputed", publisher: address(1) }); const w = v.ok ? "signed" : ["hash_mismatch", "bad_signature"].includes(v.reason) ? "invalid" : v.reason; judged.push(w); reached.add(w); }
        await signFinals(out, key(2), () => now, async (c) => [...all, other].find((x) => x.count.report_hash === c.report_hash)!.env, () => {}, address(1));
      }
      const files = readdirSync(path.join(out, "finals")).filter((f) => f !== `${theirs}.json`).map((f) => { const x = all.find((y) => `${y.env.hash}.json` === f); assert.ok(x, "a final under another key was signed"); return x; });
      given += files.length;
      kept += order.length - files.length;
      ts.push(`${judged.join(" ")} / ${files.map((x) => `${p(x)}:${all.indexOf(x) + 1}`).sort().join(" ")}`);
      lines.push(`run\t${nows.map((now) => `${now}=${order.map((x) => x.line(p(x))).join("|")}`).join(";")}`);
    } finally { rmSync(out, { recursive: true }); }
  }
  for (let i = 0; i < cases; i++) {
    const [n, tick, newest, within] = [Math.floor(r() * 90), Math.floor(r() * 40_000), Math.floor(r() * 25), 1 + Math.floor(r() * 25)];
    const own = Array.from({ length: n }, () => Math.floor(r() * 2 ** 32));
    lines.push(`turn\t${tick},${newest},${within}\t${own.join(",")}`);
    ts.push(turn(own.map((_, k) => k), tick, newest, within, (k) => own[k]!.toString(16).padStart(8, "0") + "f".repeat(56)).join(" "));
  }
  const run = spawnSync(FINAL_MODEL, [], { input: lines.join("\n") + "\n", encoding: "utf8" });
  assert.equal(run.status, 0, `the Lean final-signature model did not run (build it with: cd lean && lake build): ${run.error ?? run.stderr}`);
  const lean = run.stdout.split("\n").slice(0, lines.length).map((l) => (l.includes(" / ") ? l.replace(/ \/ (.*)$/, (_, s: string) => ` / ${s.split(" ").sort().join(" ")}`) : l));
  for (const [i, line] of lines.entries()) assert.equal(ts[i], lean[i], `final case ${i + 1}: ${line}`);
  assert.deepEqual(VERDICTS.filter((v) => !reached.has(v)), [], "the cases must reach every answer");
  console.log(`ok ${given} final reports signed and ${kept} not, one a period, and ${cases} turns agree between the recount job and lean/Final.lean`);
  return lines.length;
}

/** Markets on one number: its lines, its slots, and what the model says each condition pays. No `pays` is a market not taken. */
type Ranges = { number: string | null; markets: { kind: number; slots: number; lines: string[]; pays?: Record<string, string> }[] }[];

function rangesCases(write: boolean): number {
  const r = rng(20261230), upTo = (n: number) => Math.floor(r() * n), [LOW, HIGH] = [-(2n ** 63n), 2n ** 63n - 1n];
  const asked: { kind: number; slots: number; lines: bigint[]; ranges: number[]; number: bigint | null }[] = [];
  for (const number of [4n, 0n, -3n, 1137n, LOW, HIGH, null]) for (let kind = 0; kind < 5; kind++) for (let i = 0; i < 8; i++) {
    // Lines at the number, beside it and further off, mostly in order.
    const near = Array.from({ length: kind === 0 ? 1 + upTo(2) * upTo(2) : upTo(6) }, () => (number ?? 4n) + BigInt(upTo(9) - 4)).filter((l) => l >= LOW && l <= HIGH);
    const sorted = [...new Set(near)].sort((a, b) => (a < b ? -1 : 1)), lines = i % 8 === 7 ? near : sorted, n = lines.length + 1;
    const slots = kind === 0 ? 0 : kind < 3 ? [n, n + 1, n + 3, 128, 65_535, n, n - 1, n][i]! : [n, n, n, n, n, n + 1, n - 1, n][i]!;
    const ranges = kind === 0 || kind === 2 || kind === 3 ? [0] : [...new Set([...Array(n + 2).keys(), slots - 1, slots])].filter((x) => x >= 0 && x <= 65_535);
    asked.push({ kind, slots, lines, ranges, number });
  }
  const lines = asked.flatMap((a) => a.ranges.map((range) => [a.kind, a.slots, range, a.number ?? "void", ...a.lines].join(" ")));
  const run = spawnSync(RANGES_MODEL, [], { input: lines.join("\n") + "\n", encoding: "utf8" });
  assert.equal(run.status, 0, `the Lean ranges model did not run (build it with: cd lean && lake build): ${run.error ?? run.stderr}`);
  const said = run.stdout.trim().split("\n");
  assert.equal(said.length, lines.length);
  const reached = new Set(said.map((x) => (/^\d+$/.test(x) && !["0", "500000", "1000000"].includes(x) ? "a winner" : x)));
  assert.deepEqual([...reached].sort(), ["0", "1000000", "500000", "a winner", "none", "refused", "void"], "the cases must reach every answer");
  const out: Ranges = [];
  let at = 0;
  for (const a of asked) {
    const answers = a.ranges.map((range) => [String(range), said[at++]!] as const), number = a.number === null ? null : String(a.number);
    if (out.at(-1)?.number !== number || !out.length) out.push({ number, markets: [] });
    out.at(-1)!.markets.push({ kind: a.kind, slots: a.slots, lines: a.lines.map(String), ...(answers[0]![1] === "refused" ? {} : { pays: Object.fromEntries(answers) }) });
  }
  const text = `[\n${out.map((g) => `{"number":${JSON.stringify(g.number)},"markets":[\n${g.markets.map((m) => JSON.stringify(m)).join(",\n")}\n]}`).join(",\n")}\n]\n`;
  if (write) writeFileSync(RANGES_FILE, text);
  assert.equal(readFileSync(RANGES_FILE, "utf8"), text, "evm/test/fixtures/ranges.json is not what lean/Ranges.lean says: run this with --write-ranges");
  console.log(`ok ${lines.length} answers in evm/test/fixtures/ranges.json are the ones lean/Ranges.lean gives, for ${asked.length} markets`);
  return lines.length;
}

if (process.argv.includes("--write-ranges")) {
  rangesCases(true);
  process.exit();
}
const cases = Number(process.argv[2] ?? 300);
const total = (await recountCases(cases)) + (await againCases(cases)) + mirrorCases(cases) + sealCases(cases) + settleCases(cases) + togetherCases(cases) + keysCases(Math.ceil(cases / 2)) + (await finalCases(cases)) + rangesCases(false);
console.log(`${total} passed`);
