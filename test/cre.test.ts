/**
 * The Chainlink CRE workflow in cre/: its receipt check accepts the real $JOBS 2026-11-01 report saved in
 * test/fixtures (fetched Dec 14 2026) and refuses every change a resolver must catch. The handler itself is tested
 * in the CRE test runtime with `bun test` in cre/tickerz-receipt. No network, no keys.
 * Run: node --import tsx test/cre.test.ts
 */
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { base58Decode as cookbookBase58, canonicalJson as cookbookCanonical } from "../cookbook/check-a-signed-report/check-report";
import { base58Encode } from "../oracle/src/lib/solanaTx";
import { base58Decode, canonicalJson, checkReceipt, signatureValid, type Envelope, type Expect } from "../cre/tickerz-receipt/receipt";
import { copyProblems } from "./skill-rules";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");
// Saved before envelopes carried provisional_at: the time the provisional report came out.
const served = { ...(JSON.parse(read("test/fixtures/report-jobs-2026-11-01.json")) as Envelope), provisional_at: "2026-12-04T15:10:12.246Z" };
const config = JSON.parse(read("cre/tickerz-receipt/config.staging.json"));
const TEMPLATE = "cre/official-number-market/official-number-market-ts";
const want: Expect = {
  ticker: config.ticker,
  period: config.period,
  ruleHash: config.ruleHash,
  publisher: config.publisher,
  cosigners: config.cosigners,
  requireCosign: config.requireCosign,
};
const fresh = () => structuredClone(served);

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok ${name}`);
}

check("the real $JOBS 2026-11-01 report passes and gives -6000 jobs", () => {
  const r = checkReceipt(fresh(), want);
  assert.equal(r.value, "-6000");
  assert.equal(r.decimals, "0");
  assert.equal(r.reportHash, "fb86980b13c1bb018c26ce6765eb8ad5579870aeb83b7712bb4517aa743d6535");
  assert.equal(r.cosigner, "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3");
});

check("the config pins the keys and rule the signer file of Dec 4 2026 lists", () => {
  const signer = JSON.parse(read("test/fixtures/tickerz-signer-2026-12-04.json"));
  assert.equal(config.publisher, signer.publisher.address);
  assert.deepEqual(config.cosigners, signer.cosigners.addresses);
  assert.equal(config.ruleHash, served.report.rule?.hash);
});

check("canonical JSON and base58 agree with the cookbook check", () => {
  assert.equal(canonicalJson(served.report), cookbookCanonical(served.report));
  for (const s of [served.signature.by, served.signature.signature, "1111", "1A"]) {
    assert.deepEqual([...base58Decode(s)], [...cookbookBase58(s)]);
  }
});

check("a co-signature that is not shown to be of this number is refused", () => {
  for (const at of [undefined, "", "2026-12-04T15:10:12.247Z", served.report.published_at as string]) {
    assert.throws(() => checkReceipt({ ...fresh(), provisional_at: at }, want), /not shown to be of this number/);
    assert.equal(checkReceipt({ ...fresh(), provisional_at: at }, { ...want, requireCosign: false }).cosigner, "");
  }
});

check("a changed value fails the hash", () => {
  const e = fresh();
  e.report.value = "60000";
  assert.throws(() => checkReceipt(e, want), /hash mismatch/);
});

check("a changed signature fails", () => {
  const e = fresh();
  const s = base58Decode(e.signature.signature);
  s[0] ^= 1;
  e.signature.signature = base58Encode(s);
  assert.throws(() => checkReceipt(e, want), /publisher signature not valid/);
});

check("a report signed by an unpinned key fails even when its signature is valid", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(12);
  const by = base58Encode(raw);
  const e = fresh();
  e.report.publisher = by;
  e.hash = createHash("sha256").update(canonicalJson(e.report)).digest("hex");
  const msg = Buffer.concat([Buffer.from("tickerz-report-v1:"), Buffer.from(e.hash, "hex")]);
  e.signature = { by, signature: base58Encode(sign(null, msg, privateKey)) };
  assert.ok(signatureValid("tickerz-report-v1:", e.hash, e.signature));
  assert.throws(() => checkReceipt(e, want), /not the pinned publisher/);
});

check("a missing co-signature fails when the market requires one, and passes when it does not", () => {
  const e = fresh();
  e.cosignatures = [];
  assert.throws(() => checkReceipt(e, want), /no valid co-signature/);
  assert.equal(checkReceipt(e, { ...want, requireCosign: false }).cosigner, "");
});

check("another ticker, period or rule fails", () => {
  assert.throws(() => checkReceipt(fresh(), { ...want, ticker: "CPI" }), /ticker/);
  assert.throws(() => checkReceipt(fresh(), { ...want, period: "2026-10-01" }), /period/);
  assert.throws(() => checkReceipt(fresh(), { ...want, ruleHash: "00".repeat(32) }), /rule hash/);
  assert.equal(checkReceipt(fresh(), { ...want, ticker: "$jobs" }).ticker, "JOBS");
});

check("the Chainlink template checks reports with the same code and the same pinned keys", () => {
  assert.equal(read(`${TEMPLATE}/market-resolution/receipt.ts`), read("cre/tickerz-receipt/receipt.ts"));
  const theirs = JSON.parse(read(`${TEMPLATE}/market-resolution/config.staging.json`));
  assert.deepEqual(theirs.keys, { publisher: config.publisher, recount: config.cosigners });
});

check("cre/ READMEs follow the copy rules", () => {
  for (const f of ["cre/README.md", "cre/OTHER-ORACLES.md", "cre/official-number-market/README.md", `${TEMPLATE}/README.md`]) {
    const problems = copyProblems(read(f));
    assert.deepEqual(problems, [], `${f}: ${problems.join("; ")}`);
  }
});

console.log(`${passed} passed`);
