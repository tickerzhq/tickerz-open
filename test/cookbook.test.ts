/**
 * The cookbook (cookbook/): every recipe is a folder with a README and code, the index links each one, the Python
 * parses, the shell scripts pass `bash -n`, and the signed report check works on a real report saved as a fixture.
 * The TypeScript recipes are type-checked by `npm run typecheck`. No network, no keys: the recipes that call an LLM
 * are only parsed here, never run. Run: node --import tsx test/cookbook.test.ts
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { base58Decode, canonicalJson, recountIsOf, signatureValid } from "../cookbook/check-a-signed-report/check-report";
import { atomic, check as checkReceipts, offerOf, BASE, USDC_ON_BASE } from "../cookbook/agent-buys-receipts/buy";
import { settleRows } from "../cookbook/which-tickers-can-list/which-can-list";
import { canonicalJson as oracleCanonicalJson } from "../oracle/src/lib/oracle/canonicalCore";
import { base58Encode } from "../oracle/src/lib/solanaTx";
import { copyProblems } from "./skill-rules";
import { compare } from "../cookbook/check-a-signed-report/context";
import { count as payrollChanges } from "../oracle/src/data/typeshi/jobs.count";
import { replay, vote } from "../cookbook/transfer-forecast/replay";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cookbook = path.join(root, "cookbook");

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok ${name}`);
}

const recipes = readdirSync(cookbook).filter((f) => statSync(path.join(cookbook, f)).isDirectory()).sort();
const filesOf = (r: string) => readdirSync(path.join(cookbook, r)).filter((f) => statSync(path.join(cookbook, r, f)).isFile()).sort();
const CODE = /\.(ts|py|sh|blood)$/;

check("fourteen recipes, each a folder with a README and code", () => {
  assert.deepEqual(recipes, [
    "agent-buys-receipts",
    "check-a-signed-report",
    "claude-mcp-connector",
    "mastra-agent",
    "numbers-as-they-land",
    "openai-responses-mcp",
    "python-stdlib",
    "readme-badge",
    "transfer-forecast",
    "typescript-sdk",
    "verify-a-day",
    "verify-settlement",
    "vintage-attribution",
    "which-tickers-can-list",
  ]);
  for (const r of recipes) {
    assert.ok(filesOf(r).includes("README.md"), `${r}/README.md`);
    assert.ok(filesOf(r).some((f) => CODE.test(f)), `${r} has no code`);
  }
});

check("cookbook/README.md links every recipe, and every README follows the copy rules", () => {
  const index = readFileSync(path.join(cookbook, "README.md"), "utf8");
  for (const r of recipes) assert.ok(index.includes(`(${r})`) || index.includes(`(./${r})`), `cookbook/README.md: ${r}`);
  for (const file of ["README.md", ...recipes.map((r) => `${r}/README.md`)]) {
    const problems = copyProblems(readFileSync(path.join(cookbook, file), "utf8"));
    assert.deepEqual(problems, [], `cookbook/${file}: ${problems.join("; ")}`);
  }
});

check("no recipe holds a key: no sk- token, no key assigned in code", () => {
  for (const r of recipes) {
    for (const f of filesOf(r)) {
      const text = readFileSync(path.join(cookbook, r, f), "utf8");
      assert.ok(!/sk-(ant|proj)-[A-Za-z0-9_-]{10,}/.test(text), `${r}/${f}`);
      assert.ok(!/(API_KEY|api_key)\s*=\s*["'][^"'$]{8,}["']/.test(text), `${r}/${f}`);
    }
  }
});

check("transfer: exclude a whole publisher, count each remaining portal once and keep the control", () => {
  const fit = { n: 8, base: 20, blend: 10 };
  const sources = ["a", "a", "b", "c", "d"].map(domain => ({
    ticker: domain, domain, history_sha256: "", fit: { weekday: fit, weekend: fit },
  }));
  assert.deepEqual(vote(sources, "a", "weekday"), { yes: 3, no: 0, method: "blend" });
  assert.equal(vote(sources.slice(0, 4), "c", "weekday").method, "base");
  const packet: Parameters<typeof replay>[0] = { sources, test: ["2026-09-01", "2026-09-02"], lagDays: 7 };
  const points: [string, number][] = Array.from({ length: 50 }, (_, i) => {
    const date = new Date(Date.UTC(2026, 8, 1 - 49 + i));
    return [date.toISOString().slice(0, 10), date.getUTCDay() === 2 ? 9 : 1];
  });
  const history = { publisher: "https://a/rows", points };
  const result = replay(packet, history);
  assert.deepEqual(result.score, { n: 1, base: 96, alwaysBlend: 48, transfer: 48 });
  points[43][1] = 123;
  assert.deepEqual(replay(packet, history), result);
  assert.throws(() => replay(packet, { ...history, points: points.slice(-20) }), /No test days/);
  assert.throws(() => replay(packet, { ...history, points: [...points, points[49]] }), /increasing/);
});

check("every Python recipe parses", () => {
  const py = recipes.flatMap((r) => filesOf(r).filter((f) => f.endsWith(".py")).map((f) => path.join(cookbook, r, f)));
  assert.ok(py.length >= 3);
  const res = spawnSync("python3", ["-I", "-c", "import ast, sys\nfor p in sys.argv[1:]:\n    ast.parse(open(p, encoding='utf-8').read(), p)", ...py], { encoding: "utf8" });
  assert.equal(res.error, undefined, "python3 is needed to run this test (Python 3.10 or later)");
  assert.equal(res.status, 0, res.stderr);
});

check("the local Merkle journal survives restart and rejects divergent histories", () => {
  const file = path.join(cookbook, "check-a-signed-report", "test_merkle.py");
  const res = spawnSync("python3", ["-B", file], { encoding: "utf8", timeout: 20000 });
  assert.ifError(res.error);
  assert.equal(res.status, 0, res.stderr);
});

check("vintage attribution rejects future records and scores each truth separately", () => {
  const file = path.join(cookbook, "vintage-attribution", "test_replay.py");
  const res = spawnSync("python3", ["-B", file], { encoding: "utf8", timeout: 10000 });
  assert.ifError(res.error);
  assert.equal(res.status, 0, res.stderr);
});

check("every shell recipe passes bash -n", () => {
  const sh = recipes.flatMap((r) => filesOf(r).filter((f) => f.endsWith(".sh")).map((f) => path.join(cookbook, r, f)));
  assert.ok(sh.length >= 2);
  for (const f of sh) {
    const res = spawnSync("bash", ["-n", f], { encoding: "utf8" });
    assert.equal(res.status, 0, `${f}: ${res.stderr}`);
  }
});

check("tsconfig.json type-checks the TypeScript recipes", () => {
  const ts = JSON.parse(readFileSync(path.join(root, "tsconfig.json"), "utf8")) as { include: string[] };
  assert.ok(ts.include.includes("cookbook/**/*.ts"));
});

check("mastra-agent: reads only, and its own tsconfig type-checks it because the root has no Mastra", () => {
  const code = readFileSync(path.join(cookbook, "mastra-agent", "agent.ts"), "utf8");
  const given = /\n    tools: \{([^}]*)\}/.exec(code)?.[1].split(",").map((t) => t.trim()).filter(Boolean);
  assert.deepEqual(given, ["tickerz_number", "tickerz_check_number", "tickerz_get_rule"]);
  const ts = JSON.parse(readFileSync(path.join(root, "tsconfig.json"), "utf8")) as { exclude: string[] };
  assert.ok(ts.exclude.includes("cookbook/mastra-agent"));
  assert.match(readFileSync(path.join(root, ".github/workflows/skills.yml"), "utf8"), /working-directory: cookbook\/mastra-agent/);
});

const signer = JSON.parse(readFileSync(path.join(root, "test/fixtures/tickerz-signer-2026-12-04.json"), "utf8"));
const env = JSON.parse(readFileSync(path.join(root, "test/fixtures/report-layoffs-2026-11-21.json"), "utf8"));

check("check-report: the recipe's canonical JSON equals the oracle's, and hashes the saved report to its hash", () => {
  assert.equal(canonicalJson(env.report), oracleCanonicalJson(env.report));
  assert.equal(createHash("sha256").update(canonicalJson(env.report), "utf8").digest("hex"), env.hash);
  assert.equal(canonicalJson({ b: [2, { d: null, c: true }], a: "x" }), '{"a":"x","b":[2,{"c":true,"d":null}]}');
  assert.throws(() => canonicalJson({ v: 1.5 }));
});

check("check-report: the saved report's publisher signature and co-signature verify against the saved key file", () => {
  assert.equal(env.signature.by, signer.publisher.address);
  assert.ok(signatureValid("tickerz-report-v1:", env.hash, env.signature));
  const target = env.report.finalizes ?? env.hash;
  const cos = env.cosignatures.filter((c: { by: string }) => signer.cosigners.addresses.includes(c.by));
  assert.equal(cos.length, 1);
  assert.ok(signatureValid("tickerz-cosign-v1:", target, cos[0]));
  // When the provisional $LAYOFFS report came out. With it the final one is shown to be the number the recount signed.
  const at = "2026-12-01T15:10:12.579Z";
  assert.ok(recountIsOf({ ...env, provisional_at: at }));
  assert.ok(!recountIsOf(env) && !recountIsOf({ ...env, provisional_at: env.report.published_at }));
  assert.ok(!recountIsOf({ report: { ...env.report, value: "1" }, provisional_at: at }), "another number");
});

check("check-report: a changed hash, a wrong prefix or a wrong key fails, and nothing throws", () => {
  const other = env.hash.replace(/^./, (c: string) => (c === "0" ? "1" : "0"));
  assert.equal(signatureValid("tickerz-report-v1:", other, env.signature), false);
  assert.equal(signatureValid("tickerz-cosign-v1:", env.hash, env.signature), false);
  assert.equal(signatureValid("tickerz-report-v1:", env.hash, { by: signer.cosigners.addresses[0], signature: env.signature.signature }), false);
  assert.equal(signatureValid("tickerz-report-v1:", env.hash, { by: "not base58 0OIl", signature: "x" }), false);
});

check("check-report: base58 round-trips with the oracle's encoder, leading zeros kept, on a fresh Ed25519 key", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const by = base58Encode(raw);
  assert.deepEqual(Buffer.from(base58Decode(by)), Buffer.from(raw));
  assert.deepEqual(Array.from(base58Decode("11")), [0, 0]);
  const hash = createHash("sha256").update("x").digest("hex");
  const sig = sign(null, Buffer.concat([Buffer.from("tickerz-report-v1:", "ascii"), Buffer.from(hash, "hex")]), privateKey);
  assert.ok(signatureValid("tickerz-report-v1:", hash, { by, signature: base58Encode(sig) }));
});

check("which-can-list: reads settleable indexes and their feed accounts from the key file, with --all for the rest", () => {
  const rows = settleRows(signer);
  assert.ok(rows.length > 0 && rows.every((r) => r.settleable && r.feed));
  assert.equal(settleRows(signer, true).length, Object.keys(signer.rules).length);
  assert.ok(existsSync(path.join(cookbook, "which-tickers-can-list", "which-can-list.ts")));
});

check("agent-buys-receipts: picks USDC on Base only, keeps money exact, and catches a changed receipt", () => {
  const header = (accepts: unknown[]) => Buffer.from(JSON.stringify({ x402Version: 2, accepts })).toString("base64");
  const good = { scheme: "exact", network: BASE, asset: USDC_ON_BASE, amount: "100000", payTo: "0x1" };
  assert.deepEqual(offerOf(header([{ ...good, network: "solana:x" }, good])), good);
  assert.equal(offerOf(header([{ ...good, asset: "0x2" }])), null);
  assert.equal(offerOf(null), null);
  assert.equal(atomic("0.10"), 100_000n);
  assert.equal(atomic("1"), 1_000_000n);
  for (const bad of ["", "-1", "1e3", "0.0000001", "ten"]) assert.throws(() => atomic(bad));
  const text = '{"a":1}', digest = createHash("sha256").update(text).digest("hex");
  const row = (canonical_json: string | null) => ({ symbol: "KAS", opened_at: "2026-09-07T13:00:00.000Z", proofs: [{ horizon: "open", digest_sha256: digest, canonical_json }] });
  assert.deepEqual(checkReceipts({ rows: [row(text), row(null)] }), { checked: 1, wrong: [], unreadable: 1 });
  assert.equal(checkReceipts({ rows: [row('{"a":2}')] }).wrong.length, 1);
});

check("context: a correct number without a field identity cannot pass", () => {
  const body = JSON.parse(readFileSync(path.join(root, "pi-roam/test/jobs-receipt.json"), "utf8"));
  const chart = ["JOBS", "2026-11-01", "jobs", "-6000", "first"];
  assert.equal(compare({ views: { chart } }, body).reason, "input");
  assert.equal(compare({ source: "CES0000000001", views: { chart: ["", ...chart.slice(1)] } }, body).reason, "ticker");
});

check("context: a printed positive change differs from the negative signed change", () => {
  const body = JSON.parse(readFileSync(path.join(root, "pi-roam/test/jobs-receipt.json"), "utf8"));
  const table = ["JOBS", "2026-11-01", "jobs", "6000", "first"];
  const result = compare({ source: "CES0000000001", views: { table } }, body);
  assert.equal(result.accepted, false);
  assert.equal(result.reason, "mismatch");
  assert.ok("value" in result);
  assert.equal(result.value, "-6000");
  assert.equal(result.hash, body.receipt.proof.envelope.hash);
});

check("context: compare a saved BLS response to the signed receipt and refuse ambiguous views", () => {
  const body = JSON.parse(readFileSync(path.join(root, "pi-roam/test/jobs-receipt.json"), "utf8"));
  const raw = readFileSync(path.join(root, "cre/tickerz-recount/fixtures/bls-ces-read-2026-12-13.json"), "utf8");
  const period = "2026-11-01";
  const jobs = payrollChanges(raw, { today: "2026-12-13" }).get(period);
  assert.equal(jobs, -6000);
  const table = ["JOBS", period, "jobs", String(jobs), "first"];
  const input = { source: "CES0000000001", views: { table } };
  const match = compare(input, body);
  assert.ok(match.accepted);
  assert.equal(match.hash, body.receipt.proof.envelope.hash);
  assert.equal(match.snapshot, body.receipt.proof.envelope.report.sources[0].snapshot_sha256);
  assert.equal(match.seal, body.receipt.anchors.seal.digest_sha256);
  for (const [i, value] of ["UNKNOWN", "2026-10-01", "thousands", "6000", "revised"].entries()) {
    const changed = table.slice();
    changed[i] = value;
    assert.equal(compare({ ...input, views: { table: changed } }, body).accepted, false);
    assert.equal(compare({ ...input, views: { table, chart: changed } }, body).reason, "conflict");
  }
  assert.equal(compare({ ...input, source: "other" }, body).accepted, false);
  assert.equal(compare({ ...input, views: { table, chart: null } }, body).accepted, false);
  body.receipt.vintage.first_published.seal_digest_sha256 = "0".repeat(64);
  assert.equal(compare(input, body).accepted, false);
  body.receipt.proof.envelope.report.value = "6000";
  assert.equal(compare(input, body).reason, "bad_signature");
});

console.log(`\n${passed} passed`);
