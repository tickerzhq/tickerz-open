// The receipt check on the frozen receipts in test/fixtures, which hold the answer Tickerz's own verifier gave to every
// check. No network: the Bitcoin explorer and GitHub are stand-ins.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cases, play } from "./commands.mjs";
import { mldsaVerify } from "../dist/mldsa.js";
import { MIRROR, RECOUNT_KEYS, checkReceipt, confirmReceipt, readMirror, scaled } from "../dist/receipt.js";

const json = (url) => JSON.parse(readFileSync(new URL(url, import.meta.url), "utf8"));
const files = Object.fromEntries(["mints-2026-12-26", "forecast-mints-2026-12-28", "forecast-test-seal", "factory-test-key"].map((n) => [n, json(`../../../test/fixtures/receipt-${n}.json`)]));
// Saved before envelopes carried it, as test/receipt.test.ts says.
files["mints-2026-12-26"].receipt.proof.envelope.provisional_at = "2026-12-27T15:10:12.400Z";
let checks = 0;
const ok = (fn) => { fn(); checks++; };

const changed = (receipt, set) => {
  const r = structuredClone(receipt);
  for (const { path, value } of set) path.slice(0, -1).reduce((at, k) => at[k], r)[path.at(-1)] = value;
  return r;
};
const swap = (s) => `${s.slice(0, s.length >> 1)}${s[s.length >> 1] === "1" ? "2" : "1"}${s.slice((s.length >> 1) + 1)}`;
const leaves = (v, at = []) => (v && typeof v === "object"
  ? Object.keys(v).flatMap((k) => leaves(v[k], [...at, Array.isArray(v) ? Number(k) : k]))
  : [{ path: at, value: typeof v === "string" ? swap(v) : typeof v === "number" ? v + 1 : typeof v === "boolean" ? !v : "x" }]);
const status = (v, id) => v.checks.find((c) => c.id === id)?.status;
const genuine = files["mints-2026-12-26"].receipt;

for (const [name, f] of Object.entries(files)) {
  const opts = f.close_key ? { closeKey: f.close_key } : {};
  for (const [as, r] of [["genuine", f.receipt], ...f.altered.map((a) => [a.name, changed(f.receipt, a.set)])]) {
    const v = checkReceipt(r, opts);
    ok(() => assert.deepEqual({ ok: v.ok, checks: Object.fromEntries(v.checks.map((c) => [c.id, c.status])) }, f.answers[as], `${name}: ${as}`));
  }
  ok(() => assert.deepEqual(leaves(f.receipt).filter((x) => checkReceipt(changed(f.receipt, [x]), opts).ok).map((x) => x.path.join(".")), f.not_refused, `${name}: every value changed, one at a time`));
}
ok(() => assert.equal(checkReceipt(files["factory-test-key"].receipt).ok, false, "a close signed by any key but Tickerz's"));
ok(() => assert.deepEqual(checkReceipt(JSON.stringify(genuine)), checkReceipt(genuine)));
for (const bad of [null, undefined, 1, "", "{", "[]", {}, [], "[".repeat(1e5), '{"schema":"tickerz-receipt/2","kind":[]}', '{"schema":"tickerz-receipt/1"}']) {
  ok(() => assert.deepEqual([checkReceipt(bad).ok, checkReceipt(bad).checks.map((c) => `${c.id} ${c.status}`)], [false, ["shape fail"]]));
}

// What a caller requires must have run and passed.
ok(() => assert.equal(checkReceipt(genuine, { require: ["signature", "seal_entry"] }).ok, true));
ok(() => assert.equal(checkReceipt(genuine, { require: ["bitcoin_stamp"] }).ok, false, "a skipped check did not pass"));
ok(() => assert.equal(checkReceipt(genuine, { require: ["no_such_check"] }).ok, false));
ok(() => assert.equal(status(checkReceipt(genuine, { recountKeys: RECOUNT_KEYS }), "cosignatures"), "pass"));

// Online: the block and the copy on GitHub.
const id = "00000000000000000001749aef2afd9ba337552c632e118fed7dbb020115c05b";
const header = "00c00620fdb05de17c5a9d94ac572ef9b67ffda2ee9fbd8a1c0500000000000000000000c13f2c845bc767eedc7f322be00924de8db61b0449770f2f16e66770a9ff95921209316bda380217dc18a678";
const world = (header, mirror) => async (url) => {
  if (url.startsWith(MIRROR)) return mirror ? { status: 200, text: mirror } : { status: 404, text: "" };
  return { status: 200, text: url.endsWith("/block-height/981835") ? id : header };
};
const mirror = JSON.stringify({ canonical_json: genuine.anchors.seal.canonical_json });
const good = await confirmReceipt(genuine, world(header, mirror), { require: ["bitcoin_stamp", "seal_mirrored", "first_recorded"] });
ok(() => assert.deepEqual([good.ok, good.anchored], [true, true]));
ok(() => assert.match(good.checks.find((c) => c.id === "bitcoin_stamp").detail, /^Bitcoin block 981835, timed 2026-12-27 \d\d:\d\d UTC, holds the digest \(its number by blockstream\.info\)$/));
for (const [why, w] of [["a seal that is not the one on GitHub", world(header, '{"canonical_json":"{}"}')]]) {
  const v = await confirmReceipt(genuine, w);
  ok(() => assert.deepEqual([v.ok, v.anchored], [false, false], why));
}
for (const [why, forged] of [["a root nobody mined", header.slice(0, 72) + "ab".repeat(32) + header.slice(136)], ["a time nobody mined", header.slice(0, 136) + "00000000" + header.slice(144)], ["no header", "x"], ["a header cut short", header.slice(2)]]) {
  const v = await confirmReceipt(genuine, world(forged, mirror));
  ok(() => assert.deepEqual([v.ok, v.anchored, status(v, "bitcoin_stamp")], [true, false, "skip"], why));
}
const lost = async (url) => (url.startsWith(MIRROR) ? { status: 404, text: "" } : world(header, mirror)(url));
const day = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
for (const [d, want] of [[day(9), ""], [day(1), null], [day(-2), ""], ["2026-13-45", ""], ["../x", ""]]) {
  const m = await readMirror(d, lost);
  ok(() => assert.equal(m.digest, want, `no copy on GitHub for ${d}`));
}
const dead = await confirmReceipt(genuine, async () => { throw new Error("no route"); });
ok(() => assert.deepEqual([dead.ok, dead.anchored, ...["bitcoin_stamp", "seal_mirrored", "first_recorded"].map((x) => status(dead, x))], [true, false, "skip", "skip", "skip"]));

ok(() => assert.deepEqual([scaled(4.2, 1), scaled(0.005, 6), scaled(-2.5, 0), scaled(1.005, 2), scaled(0, 3)], ["42", "5000", "-3", "101", "0"]));
// Signatures made by @noble/post-quantum, whose answer is beside each. test/cliReceipt.test.ts compares many more.
for (const v of json("../../fixtures/mldsa.json").vectors) {
  const [key, message, signature, context] = ["key", "message", "signature", "context"].map((k) => Buffer.from(v[k], "hex"));
  ok(() => assert.equal(mldsaVerify(key, message, signature, context), v.valid, v.name));
}
// Every command in cli/fixtures/commands.json, to the letter. The Python command is held to the same file.
for (const c of cases) {
  const got = await play(c);
  ok(() => assert.deepEqual(got, { code: c.code, out: c.out, err: c.err }, c.name));
}
console.log(`${checks} passed`);
