/**
 * The receipt checker (src/receipt.ts, npm run receipt) on a real $MINTS receipt and its 8 altered copies. The fixture
 * also holds the answer Tickerz's own verifier gave to each check, so the two are held to the same answers here. It is
 * written in Tickerz's repo (src/lib/__tests__/receiptPublicParity.test.ts) and copied by its open-sync script.
 * Plain asserts, no network: the Bitcoin explorer is a stand-in that answers with block 981835 as read on Dec 28 2026.
 * Run: node --import tsx test/receipt.test.ts
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { confirmReceipt, COSIGNER, mirrorProofDays, verifyReceipt, type PrintReceipt, type Verdict } from "../src/receipt";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string) => JSON.parse(readFileSync(path.join(ROOT, file), "utf8"));
type Path = (string | number)[];
type Answer = { ok: boolean; checks: Record<string, string> };
const file = read("test/fixtures/receipt-mints-2026-12-26.json") as {
  receipt: PrintReceipt;
  altered: { name: string; set: { path: Path; value: unknown }[] }[];
  answers: Record<string, Answer>;
  not_refused: string[];
};
const genuine = file.receipt;

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`ok ${name}`);
}
function change(...set: { path: Path; value: unknown }[]): PrintReceipt {
  const r = structuredClone(genuine);
  for (const { path: p, value } of set) {
    let at = r as unknown as Record<string | number, unknown>;
    for (const k of p.slice(0, -1)) at = at[k] as typeof at;
    at[p[p.length - 1]] = value;
  }
  return r;
}
const answer = (v: Verdict): Answer => ({ ok: v.ok, checks: Object.fromEntries(v.checks.map((c) => [c.id, c.status])) });
const status = (v: Verdict, id: string) => v.checks.find((c) => c.id === id)?.status;
const altered = new Map(file.altered.map((a) => [a.name, change(...a.set)]));

/** Every value in the receipt, changed one at a time, as Tickerz's own test changes them. */
const swap = (s: string) => `${s.slice(0, s.length >> 1)}${s[s.length >> 1] === "1" ? "2" : "1"}${s.slice((s.length >> 1) + 1)}`;
function* leaves(v: unknown, at: Path = []): Generator<{ path: Path; value: unknown }> {
  if (v && typeof v === "object") for (const k of Object.keys(v)) yield* leaves((v as Record<string, unknown>)[k], [...at, Array.isArray(v) ? Number(k) : k]);
  else if (typeof v === "string") yield { path: at, value: swap(v) };
  else yield { path: at, value: typeof v === "number" ? v + 1 : typeof v === "boolean" ? !v : "x" };
}
const otsAltered = change({ path: ["anchors", "seal", "ots_proof_base64"], value: swap(genuine.anchors.seal!.ots_proof_base64!) });

/** The explorer's two answers for block 981835. `root` stands in for another block's. */
const explorer = (root = "9295ffa97067e6162f0f7749041bb68dde2409e02b327fdcee67c75b842c3fc1"): typeof fetch => async (url) => {
  const id = "00000000000000000001749aef2afd9ba337552c632e118fed7dbb020115c05b";
  return String(url).endsWith("/block-height/981835") ? new Response(id) : Response.json({ id, height: 981835, merkle_root: root, timestamp: 1798375698 });
};

async function main() {
  await check("the receipt is accepted, its 8 altered copies are refused, and every check answers as Tickerz's verifier does", () => {
    assert.equal(altered.size, 8);
    assert.deepEqual(answer(verifyReceipt(genuine)), file.answers.genuine);
    assert.equal(file.answers.genuine.ok, true);
    for (const [name, r] of altered) {
      assert.deepEqual(answer(verifyReceipt(r)), file.answers[name], name);
      assert.equal(file.answers[name].ok, false, name);
    }
  });

  await check("every value changed one at a time is refused, but for the ones the shared file names", () => {
    const all = [...leaves(genuine)];
    assert.ok(all.length > 60);
    const missed = all.filter((l) => verifyReceipt(change(l)).ok).map((l) => l.path.join("."));
    assert.deepEqual(missed, file.not_refused);
    assert.deepEqual(missed, ["anchors.seal.ots_proof_base64"], "the README names this one");
  });

  await check("a changed timestamp proof passes offline and is refused once the Bitcoin block is read", async () => {
    const ots = { fetch: explorer() };
    const good = await confirmReceipt(genuine, {}, ots);
    assert.deepEqual([good.ok, good.anchored, status(good, "bitcoin_stamp")], [true, true, "pass"]);
    const bad = await confirmReceipt(otsAltered, {}, ots);
    assert.deepEqual([bad.ok, bad.anchored, status(bad, "bitcoin_stamp")], [false, false, "fail"]);
    const other = await confirmReceipt(genuine, {}, { fetch: explorer("ab".repeat(32)) });
    assert.deepEqual([other.ok, other.anchored], [false, false]);
    // An altered number is refused however good its timestamp is.
    const value = await confirmReceipt(altered.get("value"), {}, ots);
    assert.deepEqual([value.ok, value.anchored, status(value, "bitcoin_stamp")], [false, false, "pass"]);
  });

  await check("an explorer that does not answer refuses nothing and confirms nothing", async () => {
    const v = await confirmReceipt(genuine, {}, { fetch: async () => new Response("", { status: 500 }) });
    assert.deepEqual([v.ok, v.anchored, status(v, "bitcoin_stamp")], [true, false, "skip"]);
  });

  await check("the mirrored seals show whether the period was recorded as it came out", () => {
    const days = mirrorProofDays("MINTS", "2026-12-27")!;
    assert.equal(days.get("2026-12-26"), "2026-12-27");
    assert.equal(status(verifyReceipt(genuine, { proofDays: days }), "first_published"), "pass");
    // The same claim for a period another seal already held, and for one that came after a later period.
    assert.equal(verifyReceipt(genuine, { proofDays: new Map([...days, ["2026-12-26", "2026-12-26"]]) }).ok, false);
    assert.equal(verifyReceipt(genuine, { proofDays: new Map([...days, ["2026-12-27", "2026-12-26"]]) }).ok, false);
    assert.equal(mirrorProofDays("MINTS", "2099-01-01"), null, "a day the mirror does not hold");
  });

  await check("the recount key's co-signature counts, and a rule hash you give is compared", () => {
    assert.equal(status(verifyReceipt(genuine, { cosigners: [COSIGNER] }), "cosignatures"), "pass");
    assert.equal(status(verifyReceipt(genuine, { ruleHash: genuine.rule.hash }), "rule_hash"), "pass");
    assert.equal(verifyReceipt(genuine, { ruleHash: "0".repeat(64) }).ok, false);
  });

  await check("a TLS proof must be this repo's own, for this number", () => {
    // The live $TARIFF receipt for November, without its seal; its TLS proof is the file in tls-proofs/.
    const tariff = read("test/fixtures/receipt-tariff-2026-11-01-no-seal.json");
    const tls = read("tls-proofs/TARIFF/2026-11-01.json");
    const withTls = (t: unknown, to = tariff) => verifyReceipt({ ...to, source: { ...to.source, tls: t } });
    assert.equal(verifyReceipt(tariff).ok, true);
    assert.deepEqual([withTls(tls).ok, status(withTls(tls), "source_tls")], [true, "pass"]);
    assert.equal(withTls({ ...tls, statement: { ...tls.statement, value: "1.00" } }).ok, false);
    assert.equal(withTls(read("tls-proofs/REFUNDS/2026-11-01.json")).ok, false);
    assert.equal(withTls(tls, genuine).ok, false, "$MINTS has no TLS proof");
  });

  await check("anything that is not a print receipt is refused and never throws", () => {
    const junk = [null, 1, "x", [], {}, { ...genuine, schema: "tickerz-receipt/1" }, { ...genuine, kind: "forecast" }, { ...genuine, proof: {} }, { ...genuine, anchors: null }];
    for (const r of junk) assert.deepEqual([verifyReceipt(r).ok, verifyReceipt(r).checks.length], [false, 1]);
    // Each part missing, one at a time, at the first two levels.
    for (const [k, v] of Object.entries(genuine)) {
      const { [k as "rule"]: _, ...rest } = genuine;
      assert.equal(verifyReceipt(rest).ok, false, k);
      if (v && typeof v === "object") for (const j of Object.keys(v)) {
        const { [j]: __, ...inner } = v as Record<string, unknown>;
        assert.equal(verifyReceipt({ ...genuine, [k]: inner }).ok, false, `${k}.${j}`);
      }
    }
  });

  await check("npm run receipt: 0 for the receipt, 1 for each altered copy, 2 when there is nothing to check; it never reads the verdict beside a receipt", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "receipt-"));
    const run = (body: unknown, ...args: string[]) => {
      const f = path.join(dir, "receipt.json");
      writeFileSync(f, typeof body === "string" ? body : JSON.stringify(body));
      const r = spawnSync(process.execPath, ["--import", "tsx", "scripts/verify-receipt.ts", f, ...args], { cwd: ROOT, encoding: "utf8" });
      return { code: r.status, out: r.stdout + r.stderr };
    };
    try {
      const good = run({ receipt: genuine });
      assert.equal(good.code, 0, good.out);
      assert.match(good.out, /\$MINTS 2026-12-26, final: 65,240 coins/);
      assert.match(good.out, /ACCEPTED/);
      const bad = run({ receipt: altered.get("value"), checked: { ok: true } });
      assert.equal(bad.code, 1);
      assert.match(bad.out, /REFUSED: fields_match/);
      for (const [name, r] of altered) assert.equal(run(r).code, 1, name);
      assert.equal(run(genuine, "--rule", "0".repeat(64)).code, 1);
      assert.equal(run("not json").code, 2);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  console.log(`${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
