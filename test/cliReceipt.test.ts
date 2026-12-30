/**
 * The tickerz command checks receipts with its own code and no dependency, in Node (cli/node/src/receipt.ts) and Python
 * (cli/python/src/tickerz/receipt.py). Here both answer as src/receipt.ts does, check by check, on over a thousand damaged
 * receipts and Bitcoin proofs, and as @noble/post-quantum does on ML-DSA-65 signatures. The keys and renamed tickers
 * they pin are the ones in oracle/. No network. The damage is drawn from a fixed seed, so a failure repeats.
 * Run: node --import tsx test/cliReceipt.test.ts
 */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mldsaVerify } from "../cli/node/src/mldsa";
import * as node from "../cli/node/src/receipt";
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

check(`${cases.length} receipts get the repo's answer from both packages`, () => {
  let refused = 0;
  cases.forEach(({ receipt, close_key }, i) => {
    // Through JSON, as a receipt comes: -0 and an undefined do not exist there.
    const r = JSON.parse(JSON.stringify(receipt)) as never;
    const want = repo.verifyReceipt(r, { cosigners: [repo.COSIGNER], ...(close_key ? { closeKey: close_key } : {}) });
    const got = node.checkReceipt(r, { recountKeys: node.RECOUNT_KEYS, closeKey: close_key });
    const lines = (cs: readonly { id: string; status: string }[]) => cs.map((c) => `${c.id} ${c.status}`);
    assert.deepEqual([got.ok, lines(got.checks)], [want.ok, lines(want.checks)], `node, case ${i}`);
    assert.deepEqual(py.receipts[i], [got.ok, got.checks.map((c) => [c.id, c.status, c.detail])], `python says what node says, case ${i}`);
    if (!want.ok) refused++;
  });
  assert.ok(refused > cases.length / 2 && refused < cases.length, `${refused} refused`);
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
console.log(`${passed} passed`);
