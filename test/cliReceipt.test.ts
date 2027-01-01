/**
 * The tickerz command checks receipts with its own code and no dependency, in Node (cli/node/src/receipt.ts) and Python
 * (cli/python/src/tickerz/receipt.py), and a web page checks them with cli/rust, run here from the .wasm it ships as. Here
 * all three answer as src/receipt.ts does, check by check, on over a thousand damaged receipts and Bitcoin proofs, and
 * the packages as @noble/post-quantum does on ML-DSA-65 signatures. The keys and renamed tickers they pin are the ones in
 * oracle/. No network. The damage is drawn from a fixed seed, so a failure repeats.
 * Run: node --import tsx test/cliReceipt.test.ts
 */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mldsaVerify } from "../cli/node/src/mldsa";
import * as node from "../cli/node/src/receipt";
import { load } from "../cli/rust/pkg/verify.mjs";
import { TICKER_TO_STORE } from "../oracle/src/lib/indices/registry";
import { PQ_PUBLISHER_FINGERPRINTS } from "../oracle/src/lib/oracle/pq";
import { SOLANA_PUBLISHER } from "../oracle/src/lib/oracle/report";
import * as repo from "../src/receipt";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
type Json = Record<string | number, unknown>;
type Case = { receipt: unknown; close_key?: string };
let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok ${name}`);
}

let seed = 20261230;
const rand = (n: number) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return Math.floor((seed / 2 ** 32) * n);
};
const pick = <T>(xs: readonly T[]): T => xs[rand(xs.length)];

/** Every place in a value: its parent and key. */
function* places(v: unknown): Generator<[Json, string | number]> {
  if (!v || typeof v !== "object") return;
  for (const k of Object.keys(v)) {
    yield [v as Json, k];
    yield* places((v as Json)[k]);
  }
}
const ODD = [null, "", "0", "-1", "é", "00", [], {}, 0, -0, 1, -1, 1.5, 1e300, 2 ** 53, true, false, "ab".repeat(32), [null], { by: "x", signature: "1" }] as const;
function damaged(v: unknown): unknown {
  if (typeof v === "string" && v.length && rand(2)) {
    const at = rand(v.length);
    return pick([v.slice(0, at), v.slice(0, at) + pick(["0", "1", "a", "A", "=", " "]) + v.slice(at + 1), v + "0", v.toUpperCase()]);
  }
  if (typeof v === "number" && rand(2)) return pick([v + 1, -v, v / 2, String(v)]);
  return structuredClone(pick(ODD));
}
/** A Bitcoin proof with one byte changed, added or taken out. */
function damagedProof(b64: string): string {
  const b = [...Buffer.from(b64, "base64")], at = rand(b.length);
  b.splice(at, rand(3) ? 1 : 0, ...(rand(3) ? [pick([0, 1, 8, 0xf0, 0xf1, 0xf2, 0xff, rand(256)])] : []));
  return Buffer.from(b).toString("base64");
}

const cases: Case[] = [];
for (const name of ["mints-2026-12-26", "forecast-mints-2026-12-28", "forecast-test-seal", "factory-test-key", "tariff-2026-11-01-no-seal"]) {
  const file = JSON.parse(readFileSync(path.join(ROOT, `test/fixtures/receipt-${name}.json`), "utf8")) as { receipt?: Json; close_key?: string } & Json;
  const receipt = file.receipt ?? file, close_key = file.close_key;
  cases.push({ receipt, close_key });
  for (let i = 0; i < 200; i++) {
    const r = structuredClone(receipt);
    for (let n = 1 + rand(2); n > 0; n--) {
      const all = [...places(r)];
      if (!all.length) break;
      const [parent, key] = pick(all);
      if (rand(5) || Array.isArray(parent)) parent[key] = damaged(parent[key]);
      else delete parent[key];
    }
    cases.push({ receipt: r, close_key });
  }
  const anchors = receipt.anchors as { seal: { ots_proof_base64: string } | null; factory_close: { opentimestamps: string } | null };
  for (let i = 0; i < 100 && (anchors.seal?.ots_proof_base64 || anchors.factory_close?.opentimestamps); i++) {
    const r = structuredClone(receipt), a = r.anchors as typeof anchors;
    if (a.seal) a.seal.ots_proof_base64 = damagedProof(a.seal.ots_proof_base64);
    else a.factory_close!.opentimestamps = damagedProof(a.factory_close!.opentimestamps);
    cases.push({ receipt: r, close_key });
  }
}
/** The $MINTS receipt as if it were for `ticker`, in a seal that holds its row as `held`. The signatures fail; the seal's own checks do not read them. */
function sealedAs(ticker: string, held: string): Case {
  const { receipt } = JSON.parse(readFileSync(path.join(ROOT, "test/fixtures/receipt-mints-2026-12-26.json"), "utf8")) as { receipt: Json & { anchors: Json & { seal: Json } } };
  const { seal } = receipt.anchors, canonical_json = String(seal.canonical_json).replaceAll('"ticker":"MINTS"', `"ticker":"${held}"`);
  const named = JSON.parse(JSON.stringify(receipt).replaceAll('"ticker":"MINTS"', `"ticker":"${ticker}"`)) as typeof receipt;
  return { receipt: { ...named, anchors: { ...named.anchors, seal: { ...seal, canonical_json, digest_sha256: createHash("sha256").update(canonical_json).digest("hex") } } } };
}
const reused = [...TICKER_TO_STORE].flatMap(([now, held]) => [{ now, held, want: "pass" }, { now, held: now, want: "fail" }]), firstReused = cases.length;
cases.push(...reused.map((c) => sealedAs(c.now, c.held)));
const key = ml_dsa65.keygen(new Uint8Array(32).fill(9));
const signatures = Array.from({ length: 60 }, (_, i) => {
  const message = Uint8Array.from({ length: i }, () => rand(256)), context = Uint8Array.from({ length: i % 3 }, () => rand(256));
  const signature = ml_dsa65.sign(message, key.secretKey, { context, extraEntropy: false });
  if (i % 2) signature[pick([rand(48), 48 + rand(3200), 3248 + rand(61)])] ^= 1 << rand(8);
  return { key: key.publicKey, message, signature, context };
});

const python = spawnSync("python3", ["-c", `
import json, sys
sys.path.insert(0, "cli/python/src")
from tickerz import _mldsa, receipt as rc
job = json.load(sys.stdin)
answer = lambda c: rc.check_receipt(c["receipt"], recount_keys=rc.RECOUNT_KEYS, close_key=c.get("close_key") or rc.CLOSE_KEY)
print(json.dumps({
    "receipts": [[v.ok, [list(x) for x in v.checks]] for v in map(answer, job["cases"])],
    "signatures": [_mldsa.verify(*(bytes.fromhex(s[k]) for k in ("key", "message", "signature", "context"))) for s in job["signatures"]],
    "pins": [rc.PUBLISHER, list(rc.PQ_KEYS), rc.CLOSE_KEY, list(rc.RECOUNT_KEYS), rc.SEALED_UNDER],
}))`], { cwd: ROOT, encoding: "utf8", maxBuffer: 2 ** 28, input: JSON.stringify({ cases, signatures: signatures.map((s) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Buffer.from(v).toString("hex")]))) }) });
assert.equal(python.status, 0, python.stderr);
const py = JSON.parse(python.stdout) as { receipts: [boolean, [string, string, string][]][]; signatures: boolean[]; pins: unknown[] };

const rust = await load(readFileSync(path.join(ROOT, "cli/rust/pkg/tickerz_verify.wasm")));

check(`${cases.length} receipts get the repo's answer from both packages and from Rust`, () => {
  let refused = 0;
  cases.forEach(({ receipt, close_key }, i) => {
    // Through JSON, as a receipt comes: -0 and an undefined do not exist there.
    const r = JSON.parse(JSON.stringify(receipt)) as never;
    const want = repo.verifyReceipt(r, { cosigners: [repo.COSIGNER], ...(close_key ? { closeKey: close_key } : {}) });
    const got = node.checkReceipt(r, { recountKeys: node.RECOUNT_KEYS, closeKey: close_key });
    const lines = (cs: readonly { id: string; status: string }[]) => cs.map((c) => `${c.id} ${c.status}`);
    assert.deepEqual([got.ok, lines(got.checks)], [want.ok, lines(want.checks)], `node, case ${i}`);
    assert.deepEqual(py.receipts[i], [got.ok, got.checks.map((c) => [c.id, c.status, c.detail])], `python says what node says, case ${i}`);
    assert.deepEqual(rust.ask({ receipt: r, close_key, offline: true }), { ...got, wants: [] }, `rust says what node says, case ${i}`);
    if (!want.ok) refused++;
  });
  assert.ok(refused > cases.length / 2 && refused < cases.length, `${refused} refused`);
});
check("a reused ticker's number is found under its sealed name, and the retired index's row never stands for it", () => {
  assert.ok(reused.some((c) => c.held === "MODELS.OR"));
  reused.forEach(({ now, held, want }, i) => {
    const of = (checks: [string, string][]) => ["seal_digest", "seal_entry"].map((id) => checks.find((c) => c[0] === id)?.[1]);
    const { receipt } = cases[firstReused + i]!, n = node.checkReceipt(receipt as never, { recountKeys: node.RECOUNT_KEYS });
    const w = rust.ask({ receipt, offline: true }) as { checks: { id: string; status: string }[] };
    const answers = { node: of(n.checks.map((c) => [c.id, c.status])), python: of(py.receipts[firstReused + i]![1].map((c) => [c[0], c[1]])), rust: of(w.checks.map((c) => [c.id, c.status])) };
    assert.deepEqual(answers, { node: ["pass", want], python: ["pass", want], rust: ["pass", want] }, `$${now} sealed as ${held}`);
  });
});
check(`${signatures.length} ML-DSA-65 signatures get the library's answer from both packages`, () => {
  const want = signatures.map((s) => ml_dsa65.verify(s.signature, s.message, s.key, { context: s.context }));
  assert.ok(want.includes(true) && want.includes(false));
  assert.deepEqual(signatures.map((s) => mldsaVerify(s.key, s.message, s.signature, s.context)), want);
  assert.deepEqual(py.signatures, want);
});
check("both packages pin the keys and the renamed tickers oracle/ has", () => {
  const pins = [node.PUBLISHER, node.PQ_KEYS, node.CLOSE_KEY, node.RECOUNT_KEYS, node.SEALED_UNDER];
  assert.deepEqual(py.pins, pins);
  assert.deepEqual(pins, [SOLANA_PUBLISHER, [...PQ_PUBLISHER_FINGERPRINTS], repo.CLOSE_KEY, [repo.COSIGNER], Object.fromEntries(TICKER_TO_STORE)]);
});

// Online, against a world made here: GitHub and the explorers answer truly, wrongly, or not at all.
const saved = (name: string) => (JSON.parse(readFileSync(path.join(ROOT, `test/fixtures/receipt-${name}.json`), "utf8")) as { receipt: { anchors: { seal: Json | null } } }).receipt;
const mints = saved("mints-2026-12-26"), forecast = saved("forecast-test-seal");
const BLOCK = "00000000000000000001749aef2afd9ba337552c632e118fed7dbb020115c05b";
const HEADER = "00c00620fdb05de17c5a9d94ac572ef9b67ffda2ee9fbd8a1c0500000000000000000000c13f2c845bc767eedc7f322be00924de8db61b0449770f2f16e66770a9ff95921209316bda380217dc18a678";
const kept = (r: unknown) => JSON.stringify({ canonical_json: (r as typeof mints).anchors.seal!.canonical_json });
let held = 0;
for (let i = 0; i < 400; i++) {
  const from = pick([mints, mints, forecast]), receipt = structuredClone(from), seal = receipt.anchors.seal!;
  if (!rand(4)) seal.day = pick(["1969-12-31", "2026-02-30", "2999-01-01", "2026-12-01", "x", "2026-12-28T"]);
  const truth = { status: 200, text: kept(from) }, mirror = pick([truth, truth, truth, truth, { status: 200, text: pick(["", "{}", "[]", "\ufeff{}", kept(pick([mints, forecast]))]) }, { status: pick([404, 429, 500]), text: "" }, null]);
  const id = pick([BLOCK, BLOCK, BLOCK, BLOCK, BLOCK, BLOCK, `${BLOCK}\n`, `${BLOCK}\x1c`, "0".repeat(64), "", "<html>"]), header = pick([HEADER, HEADER, HEADER, HEADER, HEADER, HEADER, ` ${HEADER}\r\n`, HEADER.toUpperCase(), HEADER.replace("fdb0", "fdb1"), ""]);
  const down = rand(4), asked: string[][] = [[], []];
  const world = (who: number) => async (url: string) => {
    asked[who]!.push(url);
    const at = url.startsWith(node.MIRROR) ? mirror : down === 0 ? null : down === 1 && url.includes("blockstream") ? { status: 429, text: "" } : { status: 200, text: url.includes("/block-height/") ? id : header };
    if (!at) throw new Error("not read yet");
    return at;
  };
  const require = pick([[], [], ["bitcoin_stamp"], ["seal_mirrored", "cosignatures"], ["nothing"]]);
  const want = await node.confirmReceipt(receipt, world(0), { recountKeys: node.RECOUNT_KEYS, require });
  const got = await rust.verify(receipt, { get: world(1), require });
  const words = (v: typeof want) => ({ ...v, checks: v.checks.map((c) => ({ ...c, detail: c.detail.replaceAll("no answer", "not read yet") })) });
  assert.deepEqual(words(got), words(want), `online, case ${i}`);
  assert.deepEqual([...new Set(asked[1])].sort(), [...new Set(asked[0])].sort(), `both ask for the same, case ${i}`);
  if (want.anchored) held++;
}
check("400 receipts checked online get Node's answer from Rust, and it asks for no other address", () => assert.ok(held > 10 && held < 200, `${held} held by Bitcoin`));
console.log(`${passed} passed`);
