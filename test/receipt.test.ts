/**
 * The receipt checker (src/receipt.ts, npm run receipt) on a receipt of each kind and its altered copies: a real $MINTS
 * print, a real $MINTS forecast, and a factory count made for the tests and signed by a test key. Each fixture also
 * holds the answer Tickerz's own verifier gave to each check, so the two are held to the same answers here. They are
 * written in Tickerz's repo (src/lib/__tests__/receiptPublicParity.test.ts) and copied by its open-sync script.
 * Plain asserts, no network: the Bitcoin explorer is a stand-in that answers with block 981835 as read on Dec 28 2026.
 * Run: node --import tsx test/receipt.test.ts
 */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { signingMessage } from "../oracle/src/lib/oracle/report";
import { base58Encode } from "../oracle/src/lib/solanaTx";
import { checkRuleText, checkSourceBytes, readFactoryCount, readForecast, recountNow } from "../src/receiptOnline";
import { confirmReceipt, COSIGNER, mirrorDigests, mirrorProofDays, unmet, verifyReceipt, type FactoryReceipt, type ForecastReceipt, type PrintReceipt, type Verdict } from "../src/receipt";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string) => JSON.parse(readFileSync(path.join(ROOT, file), "utf8"));
type Path = (string | number)[];
type Answer = { ok: boolean; checks: Record<string, string> };
type Frozen<R> = { receipt: R; close_key?: string; altered: { name: string; set: { path: Path; value: unknown }[] }[]; answers: Record<string, Answer>; not_refused: string[] };
const file = read("test/fixtures/receipt-mints-2026-12-26.json") as Frozen<PrintReceipt>;
const forecast = read("test/fixtures/receipt-forecast-mints-2026-12-28.json") as Frozen<ForecastReceipt>;
const sealed = read("test/fixtures/receipt-forecast-test-seal.json") as Frozen<ForecastReceipt>;
const factory = read("test/fixtures/receipt-factory-test-key.json") as Frozen<FactoryReceipt>;
const genuine = file.receipt;
// Saved before envelopes carried it: when the provisional report came out, found from the hash the final one names.
genuine.proof.envelope.provisional_at = "2026-12-27T15:10:12.400Z";

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`ok ${name}`);
}
const change = (...set: { path: Path; value: unknown }[]) => changed(genuine, set);
function changed<R>(receipt: R, set: { path: Path; value: unknown }[]): R {
  const r = structuredClone(receipt);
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

type Obj = Record<string, unknown>;
/** Writes the receipt a new seal from its own, edited, with a digest to match and no timestamp proof, and points its claims at it. */
function reseal(r: PrintReceipt, edit: (doc: Obj, row: Obj) => void) {
  const seal = r.anchors.seal!;
  const doc = JSON.parse(seal.canonical_json) as Obj;
  edit(doc, (doc.rows as Obj[]).find((x) => x.ticker === "MINTS" && x.period === "2026-12-26")!);
  const canonical_json = JSON.stringify(doc);
  const digest_sha256 = createHash("sha256").update(canonical_json).digest("hex");
  r.anchors.seal = { day: String(doc.day), digest_sha256, canonical_json, ots_proof_base64: null, bitcoin_height: null };
  r.vintage.first_recorded = r.vintage.first_published = { seal_day: String(doc.day), seal_digest_sha256: digest_sha256, value: 65240 };
}

/** Runs `fn` with the network answered from `routes`, by path. Anything else is a 404. */
async function answering<T>(routes: Record<string, () => Response>, fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input) => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input));
    const hit = Object.keys(routes).find((p) => pathname.startsWith(p));
    return hit ? routes[hit]() : new Response("", { status: 404 });
  }) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
}

/** The explorer's two answers for block 981835. `root` stands in for another block's. */
const explorer = (root = "9295ffa97067e6162f0f7749041bb68dde2409e02b327fdcee67c75b842c3fc1"): typeof fetch => async (url) => {
  const id = "00000000000000000001749aef2afd9ba337552c632e118fed7dbb020115c05b";
  return String(url).endsWith("/block-height/981835") ? new Response(id) : Response.json({ id, height: 981835, merkle_root: root, timestamp: 1798375698 });
};

async function main() {
  await check("the receipt is accepted, its 14 altered copies are refused, and every check answers as Tickerz's verifier does", () => {
    assert.equal(altered.size, 14);
    assert.deepEqual(answer(verifyReceipt(genuine)), file.answers.genuine);
    assert.equal(file.answers.genuine.ok, true);
    for (const [name, r] of altered) {
      assert.deepEqual(answer(verifyReceipt(r)), file.answers[name], name);
      assert.equal(file.answers[name].ok, false, name);
    }
  });

  await check("every value changed one at a time is refused, but for the ones the shared file names", () => {
    const all = [...leaves(genuine)];
    assert.equal(all.length, 71);
    const missed = all.filter((l) => verifyReceipt(change(l)).ok).map((l) => l.path.join("."));
    assert.deepEqual(missed, file.not_refused);
    assert.deepEqual(missed, ["anchors.seal.ots_proof_base64"], "the README names this one");
  });

  await check("a forecast and a factory count are held to the same answers, their altered copies refused, and so is every value changed one at a time but the ones named", () => {
    for (const [f, count, open] of [[forecast, 11, ["value.unit"]], [sealed, 17, ["value.unit"]], [factory, 15, []]] as const) {
      const opts = { closeKey: f.close_key };
      assert.equal(f.altered.length, count);
      assert.deepEqual(answer(verifyReceipt(f.receipt, opts)), f.answers.genuine);
      assert.equal(f.answers.genuine.ok, true);
      for (const a of f.altered) {
        assert.deepEqual(answer(verifyReceipt(changed<unknown>(f.receipt, a.set), opts)), f.answers[a.name], a.name);
        assert.equal(f.answers[a.name].ok, false, a.name);
      }
      const missed = [...leaves(f.receipt)].filter((l) => verifyReceipt(changed<unknown>(f.receipt, [l]), opts).ok).map((l) => l.path.join("."));
      assert.deepEqual(missed, f.not_refused);
      assert.deepEqual(missed, open);
    }
    assert.equal(verifyReceipt(factory.receipt).ok, false, "a close signed by any key but Tickerz's is refused");
  });

  await check("a TLS proof on a forecast or a count is refused, and so is a crawl run the signed close does not name", () => {
    const tls = read("tls-proofs/TARIFF/2026-11-01.json");
    assert.equal(verifyReceipt(changed(forecast.receipt, [{ path: ["source", "tls"], value: tls }])).ok, false);
    assert.equal(verifyReceipt(changed(factory.receipt, [{ path: ["source", "tls"], value: tls }]), { closeKey: factory.close_key }).ok, false);
    // A close that names no run, signed by a key made here.
    const f = factory.receipt.proof.factory;
    const canonical = JSON.stringify({ ...JSON.parse(f.canonical), run: null });
    const hash = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");
    const key = ml_dsa65.keygen(new Uint8Array(32).fill(9));
    const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
    const closeKey = hash(key.publicKey);
    const signature = b64(ml_dsa65.sign(Buffer.from(canonical, "utf8"), key.secretKey, { context: Buffer.from("tickerz-factory-close-v1") }));
    const pq = { ...f.pq, message_sha256: hash(canonical), public_key: b64(key.publicKey), public_key_sha256: closeKey, signature };
    const at = (run_root: string | null) => verifyReceipt(changed(factory.receipt, [
      { path: ["proof", "factory", "canonical"], value: canonical }, { path: ["proof", "factory", "pq"], value: pq },
      { path: ["anchors", "factory_close"], value: null }, { path: ["source", "run_root"], value: run_root }]), { closeKey });
    assert.deepEqual([at(null).ok, status(at(null), "run_root")], [true, "skip"]);
    assert.deepEqual([at("a".repeat(64)).ok, status(at("a".repeat(64)), "run_root")], [false, "fail"]);
  });

  await check("a forecast or a close signed by another key is refused, whatever key it names", () => {
    const { virgil } = forecast.receipt.proof;
    const at = (set: Record<string, unknown>) => status(verifyReceipt(changed(forecast.receipt, Object.entries(set).map(([k, value]) => ({ path: ["proof", "virgil", k], value })))), "signature");
    const message = signingMessage(virgil.hash, "tickerz-virgil-receipt-v1:");
    const ed = generateKeyPairSync("ed25519");
    const signature = base58Encode(sign(null, message, ed.privateKey));
    const by = base58Encode(ed.publicKey.export({ format: "der", type: "spki" }).subarray(-32));
    assert.equal(at({}), "pass");
    assert.equal(at({ signature: { by, signature } }), "fail", "a good signature by another key");
    assert.equal(at({ signature: { by: virgil.signature.by, signature } }), "fail");
    // The publisher's own signature, with a good post-quantum signature by another key beside it.
    const pq = ml_dsa65.keygen(new Uint8Array(32).fill(7));
    const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
    assert.equal(at({ signature_pq: { ...virgil.signature_pq, public_key: b64(pq.publicKey), signature: b64(ml_dsa65.sign(message, pq.secretKey)) } }), "fail");
    // A close by another key that writes the pinned key's fingerprint beside it.
    const f = factory.receipt.proof.factory;
    const text = Buffer.from(f.canonical, "utf8");
    const forged = { ...f.pq, public_key: b64(pq.publicKey), signature: b64(ml_dsa65.sign(text, pq.secretKey, { context: Buffer.from("tickerz-factory-close-v1") })) };
    assert.equal(status(verifyReceipt(changed(factory.receipt, [{ path: ["proof", "factory", "pq"], value: forged }]), { closeKey: factory.close_key }), "signature"), "fail");
  });

  await check("a receipt read from tickerz.com is built as the format says", async () => {
    await answering({ "/api/virgil/receipt/mints": () => Response.json({ ...forecast.receipt.proof.virgil, checked: { ok: true } }) }, async () => assert.deepEqual(await readForecast("MINTS"), forecast.receipt));
    const { factory: f } = factory.receipt.proof;
    const served = { ...f, run: { root: factory.receipt.source.run_root }, ...factory.receipt.anchors.factory_close };
    await answering({ "/api/crawler/close": () => Response.json(served) }, async () => assert.deepEqual(await readFactoryCount("T3"), factory.receipt));
  });

  await check("a forecast is read with the seal that stamps it, and never with one that stamps another", async () => {
    const seal = sealed.receipt.anchors.seal!;
    const { forecasts, ...proof } = seal;
    const { virgil } = sealed.receipt.proof;
    const from = (served: object, text: string | null, day?: string) => answering({
      "/api/virgil/receipt/mints": () => Response.json(virgil),
      "/api/indices/proof": () => Response.json({ ...served, stamped_at: "x" }),
      ...(text === null ? {} : { "/api/virgil/sealed": () => new Response(text) }),
    }, () => readForecast("MINTS", day));
    assert.deepEqual(await from(proof, forecasts!), sealed.receipt);
    assert.deepEqual(await from(proof, forecasts!, seal.day), sealed.receipt);
    // The next forecast: a seal that stamps none, one that stamps another, or a file that cannot be read leaves it undated.
    const none = { ...proof, canonical_json: '{"day":"2026-12-28","rows":[]}' };
    for (const [served, text] of [[none, forecasts!], [proof, forecasts!.replace("57688100000", "57688100001")], [proof, null]] as const) assert.equal((await from(served, text)).anchors.seal, null);
    // One day's: what does not match is handed to the verifier, which refuses it, and what cannot be read is an error.
    const other = await from(proof, forecasts!.replace("57688100000", "57688100001"), seal.day);
    assert.equal(status(verifyReceipt(other), "forecast_sealed"), "fail");
    await assert.rejects(from(proof, null, seal.day), /answered 404/);
  });

  await check("a forecast counts as made first only when no seal up to its own holds the number", async () => {
    const at = (days?: [string, string][]) => {
      const v = verifyReceipt(sealed.receipt, days ? { proofDays: new Map(days) } : {});
      return [v.ok, status(v, "before_number")];
    };
    assert.deepEqual(at(), [true, "skip"]);
    assert.deepEqual(at([["2026-12-27", "2026-12-28"]]), [true, "pass"]);
    assert.deepEqual(at([["2026-12-28", "2026-12-29"]]), [true, "pass"], "the number came in the next seal");
    assert.deepEqual(at([["2026-12-28", "2026-12-28"]]), [false, "fail"]);
    assert.deepEqual(at([["2026-12-28", "2026-12-20"]]), [false, "fail"]);
    // The seal here is a test's, so the mirror of the real ones refuses it.
    assert.equal(status(verifyReceipt(sealed.receipt, { sealDigests: mirrorDigests() }), "seal_mirrored"), "fail");
    // Tied to a block only through the file the seal stamps.
    const { digest_sha256 } = sealed.receipt.anchors.seal!;
    const root = Buffer.from(digest_sha256, "hex").reverse().toString("hex");
    const block: typeof fetch = async (url) => String(url).endsWith("/block-height/912400") ? new Response("ab".repeat(32)) : Response.json({ id: "ab".repeat(32), height: 912400, merkle_root: root, timestamp: 1 });
    const ots = Buffer.from(factory.receipt.anchors.factory_close!.opentimestamps!, "base64");
    const mine = Buffer.from(factory.receipt.anchors.factory_close!.digest_sha256, "hex");
    const stamp = Buffer.concat([ots.subarray(0, ots.indexOf(mine)), Buffer.from(digest_sha256, "hex"), ots.subarray(ots.indexOf(mine) + 32)]).toString("base64");
    const stamped = changed(sealed.receipt, [{ path: ["anchors", "seal", "ots_proof_base64"], value: stamp }]);
    const good = await confirmReceipt(stamped, {}, { fetch: block });
    assert.deepEqual([good.ok, good.anchored, status(good, "bitcoin_stamp")], [true, true, "pass"]);
    const forged = changed(stamped, [{ path: ["anchors", "seal", "forecasts"], value: "{}" }]);
    assert.equal((await confirmReceipt(forged, {}, { fetch: block })).anchored, false);
  });

  await check("the rule in words must hash to the signed rule hash", async () => {
    const rule = { version: 1, counts: "New coins per day." };
    const own = change({ path: ["rule", "hash"], value: createHash("sha256").update('{"counts":"New coins per day.","version":1}').digest("hex") });
    const at = (current: unknown, r: PrintReceipt = own) => answering({ "/api/indices/mints/rule": () => Response.json({ current }) }, () => checkRuleText(r));
    assert.deepEqual([(await at(rule)).status, (await at({ ...rule, counts: "Anything." })).status, (await at(rule, genuine)).status], ["pass", "fail", "fail"]);
    assert.equal((await at({ ...rule, version: 2 })).status, "skip", "a newer published rule says nothing of this one");
    assert.equal((await answering({}, () => checkRuleText(own))).status, "skip");
    assert.equal((await checkRuleText(factory.receipt)).status, "pass");
    assert.equal((await checkRuleText(changed(factory.receipt, [{ path: ["proof", "factory", "leaf", "rule"], value: "Anything." }]))).status, "fail");
  });

  await check("the source response behind a factory count must hash to the signed one, be that dataset's and give the count", async () => {
    const body = '[{"d":"2026-12-08T00:00:00.000","n":"103"}]';
    const sha256 = createHash("sha256").update(body).digest("hex");
    const url = "https://data.example.gov/resource/abcd-0003.json?$select=date_trunc_ymd(day) as d, count(*) as n";
    const leaf = { ...factory.receipt.proof.factory.leaf, recount: "GET https://data.example.gov/resource/abcd-0003.json?$select=count(*)&$where=day >= '{day}'", source: { url, fetched_at: "2026-12-09T03:00:00.000Z", sha256, extract: "socrata-daily-count/1" } };
    const at = (sent: string, l: object = {}) => answering({ [`/api/crawler/source/${sha256}`]: () => new Response(sent) }, () => checkSourceBytes(changed(factory.receipt, [{ path: ["proof", "factory", "leaf"], value: { ...leaf, ...l } }])));
    assert.equal((await at(body)).status, "pass");
    assert.equal((await at(body.replace("103", "104"))).status, "fail", "other bytes");
    assert.equal((await at(body, { value: 104 })).status, "fail", "another count");
    assert.equal((await at(body, { resource: "abcd-0004" })).status, "fail", "another dataset");
    assert.equal((await at(body, { source: { ...leaf.source, sha256: "../../rule" } })).status, "fail", "a hash that is not one is never asked for");
    assert.equal((await answering({}, () => checkSourceBytes(changed(factory.receipt, [{ path: ["proof", "factory", "leaf"], value: leaf }])))).status, "skip");
    assert.equal((await checkSourceBytes(factory.receipt)).status, "skip", "a leaf that names no source");
  });

  await check("a recount that differs is reported apart from a refusal, and one that cannot run is a skip", async () => {
    // A real report for $JOBS, counted from a stand-in for the BLS API.
    const env = read("test/fixtures/report-jobs-2026-11-01.json");
    const jobs = changed(genuine, [{ path: ["subject", "ticker"], value: "JOBS" }, { path: ["value", "scaled"], value: env.report.value }, { path: ["proof", "envelope"], value: env }]);
    const bls = (change: number) => () => Response.json({ status: "REQUEST_SUCCEEDED", Results: { series: [{ seriesID: "CES0000000001", data: [{ year: "2026", period: "M11", value: String(159000 + change / 1000) }, { year: "2026", period: "M10", value: "159000" }] }] } });
    const same = await answering({ "/publicAPI/v1/timeseries/data/": bls(Number(env.report.value)) }, () => recountNow(jobs));
    assert.deepEqual([same.check.status, same.differs], ["pass", false], same.check.detail);
    const other = await answering({ "/publicAPI/v1/timeseries/data/": bls(12000) }, () => recountNow(jobs));
    assert.deepEqual([other.check.status, other.differs], ["skip", true]);
    const none = await answering({}, () => recountNow(jobs));
    assert.deepEqual([none.check.status, none.differs], ["skip", false]);
    const closed = await answering({}, () => recountNow(changed(jobs, [{ path: ["subject", "ticker"], value: "NOTANINDEX" }])));
    assert.match(closed.check.detail, /is not recounted in public/);
  });

  await check("a changed timestamp proof passes offline and is refused once the Bitcoin block is read", async () => {
    const ots = { fetch: explorer() };
    const good = await confirmReceipt(genuine, {}, ots);
    assert.deepEqual([good.ok, good.anchored, status(good, "bitcoin_stamp")], [true, true, "pass"]);
    const bad = await confirmReceipt(otsAltered, {}, ots);
    assert.deepEqual([bad.ok, bad.anchored, status(bad, "bitcoin_stamp")], [false, false, "fail"]);
    const other = await confirmReceipt(genuine, {}, { fetch: explorer("ab".repeat(32)) });
    assert.deepEqual([other.ok, other.anchored], [false, false]);
    // A count is tied to the block only when it is in the close the block holds.
    const root = Buffer.from(factory.receipt.anchors.factory_close!.digest_sha256, "hex").reverse().toString("hex");
    const block: typeof fetch = async (url) => String(url).endsWith("/block-height/912400") ? new Response("ab".repeat(32)) : Response.json({ id: "ab".repeat(32), height: 912400, merkle_root: root, timestamp: 1 });
    const count = (r: FactoryReceipt) => confirmReceipt(r, { closeKey: factory.close_key }, { fetch: block });
    assert.equal((await count(factory.receipt)).anchored, true);
    assert.equal((await count(changed(factory.receipt, [{ path: ["proof", "factory", "proof"], value: [] }]))).anchored, false);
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
    assert.equal(verifyReceipt(genuine, { proofDays: new Map([["2026-12-25", "2026-12-26"], ["2026-12-26", "2026-12-28"]]) }).ok, false, "first in a later seal than the one claimed");
    // The same claim for a period another seal already held, and for one that came after a later period.
    assert.equal(verifyReceipt(genuine, { proofDays: new Map([...days, ["2026-12-26", "2026-12-26"]]) }).ok, false);
    assert.equal(verifyReceipt(genuine, { proofDays: new Map([...days, ["2026-12-27", "2026-12-26"]]) }).ok, false);
    assert.equal(mirrorProofDays("MINTS", "2099-01-01"), null, "a day the mirror does not hold");
  });

  await check("a seal made up to fit its own digest is refused by the mirror, whatever it holds", () => {
    const sealDigests = mirrorDigests();
    assert.equal(status(verifyReceipt(genuine, { sealDigests }), "seal_mirrored"), "pass");
    const forged = (edit: (doc: Obj, row: Obj) => void) => {
      const r = structuredClone(genuine);
      reseal(r, edit);
      return verifyReceipt(r, { sealDigests });
    };
    for (const day of ["2020-01-01", "2026-12-26"]) {
      const v = forged((doc) => { doc.day = day; });
      assert.deepEqual([v.ok, status(v, "seal_digest"), status(v, "first_recorded"), status(v, "seal_mirrored")], [false, "pass", "pass", "fail"], day);
    }
    assert.equal(status(forged((_, row) => { row.value = 999999; }), "seal_mirrored"), "fail");
    // A day that is not one, or has not come, is no seal this copy could be missing.
    for (const day of ["x", "2026-12-28x", undefined, "2099-01-01"]) assert.equal(status(forged((doc) => { doc.day = day; }), "seal_mirrored"), "fail", String(day));
    const relabelled = change({ path: ["anchors", "seal", "day"], value: "2020-01-01" }, { path: ["vintage", "first_recorded"], value: null }, { path: ["vintage", "first_published"], value: null });
    assert.equal(status(verifyReceipt(relabelled, { sealDigests }), "seal_mirrored"), "fail");
    // A real seal newer than this copy cannot be compared, and both checks say so.
    const older = verifyReceipt(genuine, { sealDigests: new Map([...sealDigests].filter(([day]) => day < "2026-12-27")) });
    assert.deepEqual([older.ok, status(older, "seal_mirrored"), status(older, "first_recorded")], [true, "skip", "skip"]);
  });

  await check("a seal must hold the row, never revised, that the receipt says was first recorded", () => {
    const forged = (edit: (doc: Obj, row: Obj, r: PrintReceipt) => void) => {
      const r = structuredClone(genuine);
      reseal(r, (doc, row) => edit(doc, row, r));
      return verifyReceipt(r);
    };
    assert.equal(forged(() => {}).ok, true, "resealed and otherwise the same");
    assert.equal(status(forged((_, row) => { row.period = "2026-12-25"; }), "seal_entry"), "fail");
    assert.equal(status(forged((_, row, r) => { row.revisions = 1; r.vintage.revisions = 1; }), "first_recorded"), "fail");
    // The publisher may have revised the number, or Tickerz corrected its own count: the seal does not say which.
    const other = forged((_, row) => { row.value = 65241; }).checks.find((c) => c.id === "seal_entry")!;
    assert.deepEqual([other.status, /revis/.test(other.detail)], ["skip", false], other.detail);
    for (const [key, value] of [["seal_day", "2026-12-26"], ["seal_digest_sha256", "0".repeat(64)]]) {
      const both = ["first_recorded", "first_published"].map((k) => ({ path: ["vintage", k, key], value }));
      assert.equal(status(verifyReceipt(change(...both)), "first_recorded"), "fail", key);
    }
    const noSeal = change({ path: ["anchors", "seal"], value: null }, { path: ["vintage", "first_published"], value: null });
    assert.equal(status(verifyReceipt(noSeal), "first_recorded"), "fail", "a first recorded number and no seal");
  });

  await check("a timestamp proof must be readable and for this seal, and the status must agree with its hashes", () => {
    const stamp = (value: string) => status(verifyReceipt(change({ path: ["anchors", "seal", "ots_proof_base64"], value })), "bitcoin_stamp");
    assert.equal(stamp("AAAA"), "fail");
    assert.equal(stamp(read("daily-proofs/2026-12-26.json").ots_proof_base64), "fail");
    const vintage = (s: string, finalizes: string | null, corrects: string | null = null) =>
      status(verifyReceipt(change({ path: ["vintage", "status"], value: s }, { path: ["vintage", "finalizes"], value: finalizes }, { path: ["vintage", "corrects"], value: corrects })), "vintage");
    const h = "a".repeat(64);
    assert.deepEqual([vintage("final", h), vintage("provisional", null), vintage("corrected", null, h)], ["pass", "pass", "pass"]);
    assert.deepEqual([vintage("final", null), vintage("provisional", h), vintage("corrected", null), vintage("forecast", null), vintage("counted", null)], Array(5).fill("fail"));
  });

  await check("a mirror with a day missing, a changed file or no first seal shows nothing", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mirror-"));
    const days = readdirSync(path.join(ROOT, "daily-proofs")).filter((f) => f <= "2026-09-26.json");
    const fill = (skip?: string) => {
      rmSync(dir, { recursive: true });
      mkdirSync(dir);
      for (const f of days) if (f !== skip) copyFileSync(path.join(ROOT, "daily-proofs", f), path.join(dir, f));
      return mirrorProofDays("MINTS", "2026-09-26", dir);
    };
    try {
      assert.equal(days.length, 4);
      assert.ok(fill()!.size > 0);
      assert.equal(fill("2026-09-25.json"), null, "a day missing");
      assert.equal(fill("2026-09-23.json"), null, "the first seal missing");
      fill();
      const f = path.join(dir, "2026-09-24.json");
      writeFileSync(f, readFileSync(f, "utf8").replace("index_seal", "index_sea1"));
      assert.equal(mirrorProofDays("MINTS", "2026-09-26", dir), null, "a changed file");
      assert.equal(mirrorDigests(dir).get("2026-09-24"), "");
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  await check("the recount key's co-signature counts, and a rule hash you give is compared", () => {
    assert.equal(status(verifyReceipt(genuine, { cosigners: [COSIGNER] }), "cosignatures"), "pass");
    for (const [at, want] of [["2026-12-27T15:10:12.401Z", "fail"], [undefined, "skip"]] as const) {
      const v = verifyReceipt(changed(genuine, [{ path: ["proof", "envelope", "provisional_at"], value: at }]), { cosigners: [COSIGNER] });
      assert.deepEqual([status(v, "cosignatures"), v.ok], [want, want === "skip"], "a co-signature that is not shown to be of this number");
    }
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
    assert.equal(withTls(tls, { ...tariff, value: { ...tariff.value, unit: "euros" } }).checks.find((c) => c.id === "source_tls")?.status, "fail");
    // A proof on file for another value, and a period this copy has no file for.
    const dir = mkdtempSync(path.join(tmpdir(), "tls-"));
    try {
      const at = (t: unknown) => status(verifyReceipt({ ...tariff, source: { ...tariff.source, tls: t } }, { tlsDir: dir }), "source_tls");
      mkdirSync(path.join(dir, "TARIFF"));
      assert.equal(at(tls), "skip");
      const other = { ...tls, statement: { ...tls.statement, value: "25574858737.13" } };
      writeFileSync(path.join(dir, "TARIFF/2026-11-01.json"), JSON.stringify(other));
      assert.equal(at(other), "fail");
    } finally {
      rmSync(dir, { recursive: true });
    }
    assert.equal(withTls(tls, genuine).ok, false, "$MINTS has no TLS proof");
  });

  await check("anything that is not a receipt is refused and never throws", () => {
    const junk = [null, 1, "x", [], {}, { ...genuine, schema: "tickerz-receipt/1" }, { ...genuine, kind: "forecast" }, { ...genuine, kind: "long_book" }, { ...genuine, proof: {} }, { ...genuine, anchors: null }];
    for (const r of junk) assert.deepEqual([verifyReceipt(r).ok, verifyReceipt(r).checks.length], [false, 1]);
    let deep: unknown = [];
    for (let i = 0; i < 100_000; i++) deep = [deep];
    assert.equal(verifyReceipt({ ...genuine, source: { ...genuine.source, reads: [{ ...genuine.source.reads[0], deep }] } }).ok, false, "nested too deep to read");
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

  await check("a part taken out is only a skip, unless its check is required", async () => {
    const opts = { cosigners: [COSIGNER], sealDigests: mirrorDigests(), proofDays: mirrorProofDays("MINTS", genuine.anchors.seal!.day) }, ots = { fetch: explorer() };
    const none = { path: ["vintage", "first_recorded"], value: null }, taken: [string, PrintReceipt][] = [
      ["cosignatures", change({ path: ["proof", "envelope", "cosignatures"], value: [] })],
      ["pq_signature", change({ path: ["proof", "envelope", "signature_pq"], value: undefined })],
      ["bitcoin_stamp", change({ path: ["anchors", "seal", "ots_proof_base64"], value: null })],
      ["anchor", change({ path: ["anchors", "seal"], value: null }, none, { path: ["vintage", "first_published"], value: null })],
    ];
    const all = ["cosignatures", "pq_signature", "bitcoin_stamp", "seal_mirrored", "seal_entry"];
    assert.deepEqual((({ ok, anchored }) => [ok, anchored])(await confirmReceipt(genuine, { ...opts, require: all }, ots)), [true, true]);
    for (const [id, r] of taken) {
      assert.equal((await confirmReceipt(r, opts, ots)).ok, true, `${id}: accepted as before`);
      const v = await confirmReceipt(r, { ...opts, require: all }, ots);
      assert.deepEqual([v.ok, v.anchored], [false, false], `${id}: refused when it is needed`);
      assert.deepEqual(v.checks, (await confirmReceipt(r, opts, ots)).checks, "what each check says does not change");
    }
    // The block is not read offline, and an explorer that is down shows nothing.
    assert.equal(verifyReceipt(genuine, { ...opts, require: ["bitcoin_stamp"] }).ok, false);
    assert.equal((await confirmReceipt(genuine, { ...opts, require: ["bitcoin_stamp"] }, { fetch: async () => new Response("", { status: 500 }) })).ok, false);
    // A name that is no check of this receipt is never met, and a required check does not save a receipt that fails another.
    for (const id of ["cosignature", "", "leaf_in_root", "toString"]) assert.equal(verifyReceipt(genuine, { ...opts, require: [id] }).ok, false, id);
    assert.equal(verifyReceipt(altered.get("value"), { ...opts, require: ["cosignatures"] }).ok, false);
    assert.equal(verifyReceipt(null, { require: ["shape"] }).ok, false);
    assert.deepEqual(unmet([{ id: "a", status: "pass", detail: "" }, { id: "a", status: "skip", detail: "why" }], ["a", "a"]), ["a (why)"]);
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
      for (const id of ["cosignatures", "seal_mirrored", "first_published"]) assert.match(good.out, new RegExp(`PASS +${id}`));
      const bad = run({ receipt: altered.get("value"), checked: { ok: true } });
      assert.equal(bad.code, 1);
      assert.match(bad.out, /REFUSED: fields_match/);
      for (const [name, r] of altered) assert.equal(run(r).code, 1, name);
      assert.equal(run(genuine, "--rule", "0".repeat(64)).code, 1);
      assert.equal(run("not json").code, 2);
      assert.equal(run({ ...altered.get("value"), receipt: genuine }).code, 1, "a genuine receipt inside an altered one does not stand in for it");
      assert.equal(run({ ...genuine, schema: "tickerz-receipt/1" }).code, 2);
      const painted = run(change({ path: ["value", "unit"], value: "coins\u001b[2J\nACCEPTED: Tickerz signed this number" }));
      assert.equal(painted.code, 1);
      assert.doesNotMatch(painted.out, /\u001b|^ACCEPTED/m, "a receipt cannot write its own verdict on the screen");
      const forged = structuredClone(genuine);
      reseal(forged, (doc) => { doc.day = "2020-01-01"; });
      assert.equal(run(forged).code, 1);
      assert.equal(run(forecast.receipt).code, 0);
      assert.match(run(forecast.receipt).out, /forecast: 57,688\.1 coins, 8 in 10 between 49,851\.1 and 67,799\.1/);
      assert.equal(run(factory.receipt).code, 1, "a close signed by a test key");
      const alone = change({ path: ["proof", "envelope", "cosignatures"], value: [] });
      assert.deepEqual([run(alone).code, run(alone, "--require", "cosignatures").code, run(genuine, "--require", "seal_entry, cosignatures", "--require", "seal_mirrored").code], [0, 1, 0]);
      assert.match(run(alone, "--require", "seal_entry,cosignatures").out, /^REFUSED: you required cosignatures \(no valid co-signature by a known recount key\)$/m);
      assert.doesNotMatch(run(alone, "--require", "cosignatures").out, /ACCEPTED/);
      // The rule's text is only read with --full or from the network: the run says so, and does not blame the receipt.
      assert.match(run(genuine, "--require", "rule_text").out, /^REFUSED: you required rule_text \(no such check was run\)$/m);
      assert.deepEqual([run(genuine, "--require", "cosignature").code, run(genuine, "--require", "").code, run(genuine, "--require", "seal_entry,").code], [1, 2, 2]);
      // --bitcoin on a receipt with no seal: nothing refused, nothing confirmed.
      const bare = change({ path: ["anchors", "seal"], value: null }, { path: ["vintage", "first_recorded"], value: null }, { path: ["vintage", "first_published"], value: null });
      assert.deepEqual([run(bare).code, run(bare, "--bitcoin").code], [0, 2]);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  await check("npm run receipt over the network: it answers only what was asked, and refuses on the rule as on the receipt", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "receipt-api-"));
    const rule = read("test/fixtures/rule-mints-v1.json");
    const run = (routes: Record<string, unknown>, ...args: string[]) => {
      const api = path.join(dir, "api.json");
      writeFileSync(api, JSON.stringify(routes));
      const r = spawnSync(process.execPath, ["--import", "tsx", "--import", "./test/fixtures/fake-receipt-api.ts", "scripts/verify-receipt.ts", ...args], { cwd: ROOT, encoding: "utf8", env: { ...process.env, FAKE_RECEIPT_API: api } });
      return { code: r.status, out: r.stdout + r.stderr };
    };
    const served = (receipt: unknown, current = rule) => ({ "/api/indices/mints/receipt": { receipt }, "/api/indices/mints/rule": { current } });
    try {
      const good = run(served(genuine), "MINTS", "2026-12-26");
      assert.equal(good.code, 0, good.out);
      assert.match(good.out, /PASS +rule_text +the signed rule: New coins created/);
      const ruled = run(served(genuine, { ...rule, counts: "Anything." }), "MINTS", "2026-12-26");
      assert.deepEqual([ruled.code, /REFUSED: rule_text/.test(ruled.out)], [1, true]);
      const bad = run(served(altered.get("value")), "MINTS", "2026-12-26");
      assert.deepEqual([bad.code, /rule_text/.test(bad.out)], [1, false], "nothing more is read for a refused receipt");
      // A genuine receipt for another day, index or kind than the one asked for.
      assert.match(run(served(genuine), "MINTS", "2026-12-25").out, /REFUSED: asked for \$MINTS 2026-12-25, got print \$MINTS 2026-12-26/);
      assert.equal(run({ "/api/indices/jobs/receipt": { receipt: genuine } }, "JOBS").code, 1);
      assert.equal(run(served(forecast.receipt), "MINTS").code, 1);
      const virgil = { "/api/virgil/receipt/": forecast.receipt.proof.virgil, "/api/indices/mints/rule": { current: rule } };
      assert.equal(run(virgil, "MINTS", "--forecast").code, 0);
      assert.equal(run(virgil, "JOBS", "--forecast").code, 1);
      // One day's forecast, as its seal holds it. The seal is a test's, so the mirror refuses it, after saying what it is.
      const { forecasts, ...proof } = sealed.receipt.anchors.seal!;
      const dated = { ...virgil, "/api/indices/proof": proof, "/api/virgil/sealed": forecasts };
      const day = run(dated, "MINTS", "2026-12-28", "--forecast");
      assert.match(day.out, /in the seal of 2026-12-28[^]*PASS +forecast_sealed[^]*REFUSED: seal_mirrored/);
      assert.match(run(dated, "MINTS", "2026-12-27", "--forecast").out, /REFUSED: asked for \$MINTS 2026-12-27/, "another day's seal");
      const { factory: f } = factory.receipt.proof;
      const close = { "/api/crawler/close": { ...f, run: { root: factory.receipt.source.run_root }, ...factory.receipt.anchors.factory_close } };
      assert.match(run(close, "--series", "T3", "2026-12-10").out, /REFUSED: asked for T3 2026-12-10/, "another day's close");
      assert.match(run(close, "--series", "T4").out, /REFUSED: asked for T4/);
      assert.match(run(close, "--series", "T3", "2026-12-09").out, /in the close of 2026-12-09[^]*REFUSED: signature/, "the right close, by a test key");
      // --full: the block and the recount. A source that cannot be read is 2, and one that gives another number is 3.
      const id = "00000000000000000001749aef2afd9ba337552c632e118fed7dbb020115c05b";
      const blocks = { "/api/block-height/981835": id, "/api/block/": { id, height: 981835, merkle_root: "9295ffa97067e6162f0f7749041bb68dde2409e02b327fdcee67c75b842c3fc1", timestamp: 1798375698 } };
      const none = run({ ...served(genuine), ...blocks }, "MINTS", "2026-12-26", "--full");
      assert.deepEqual([none.code, /PASS +bitcoin_stamp/.test(none.out), /SKIP +recount_now/.test(none.out)], [2, true, true], none.out);
      const jobs = read("pi-roam/test/jobs-receipt.json");
      const bls = { status: "REQUEST_SUCCEEDED", Results: { series: [{ seriesID: "CES0000000001", data: [{ year: "2026", period: "M11", value: "159012" }, { year: "2026", period: "M10", value: "159000" }] }] } };
      const differs = run({ "/api/indices/jobs/receipt": jobs, "/publicAPI/": bls }, "JOBS", "--full");
      assert.deepEqual([differs.code, /the source now gives 12,000 jobs/.test(differs.out)], [3, true], differs.out);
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
