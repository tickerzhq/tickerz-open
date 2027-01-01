/**
 * Check a Tickerz receipt (schema tickerz-receipt/2, https://tickerz.com/spec) with Node alone, no dependency.
 *
 *   import { checkReceipt } from "tickerz/receipt";
 *   const v = checkReceipt(receipt);     // no request is made
 *   v.ok, v.checks
 *
 * The keys are pinned below, so the server is not trusted for them. It gives the answer src/receipt.ts in
 * tickerzhq/tickerz-open gives on every check: cli/node/test/receipt.test.mjs and cli/python/tests/test_receipt.py hold
 * both to the same frozen receipts. Three checks need that repo's records and are "skip" here: source_tls,
 * first_published, and before_number when no seal here holds the number. A check that cannot run is never "pass".
 */
import { createHash, createPublicKey, verify as edVerify } from "node:crypto";
import { mldsaVerify } from "./mldsa.js";

export const RECEIPT_SCHEMA = "tickerz-receipt/2";
const KINDS = ["print", "forecast", "factory_count"];
/** The key that signs every number, base58 (Ed25519). Also at https://tickerz.com/.well-known/tickerz-signer.json. */
export const PUBLISHER = "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE";
/** SHA-256 of the publisher's ML-DSA-65 key. */
export const PQ_KEYS: readonly string[] = ["d3d457fcf7cd83ed13a9654de4ea05c77ba78651b603b568675c54429c0c563f"];
/** SHA-256 of the ML-DSA-65 key that signs a factory close. */
export const CLOSE_KEY = "c215a5f13466db6c07e299bad094ddff023ec57f63da21133fc8965deeae920a";
/** The public recount in tickerzhq/tickerz-open. */
export const RECOUNT_KEYS: readonly string[] = ["7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3"];

const REPORT_PREFIX = "tickerz-report-v1:", COSIGN_PREFIX = "tickerz-cosign-v1:", FORECAST_PREFIX = "tickerz-virgil-receipt-v1:";
const CLOSE_CONTEXT = "tickerz-factory-close-v1";
const FORECASTS_FILE = "virgil-forecasts.json", FORECASTS_SCHEMA = "tickerz-virgil-forecasts/1";
const MAX_DEPTH = 100;
const STATUSES = ["provisional", "final", "corrected", "counted", "forecast"];
/** Indexes a seal holds under another name. The bare name in a seal is a retired index. */
export const SEALED_UNDER: Readonly<Record<string, string>> = { GOON: "GOON.CRUX", TILT: "TILT.NY", MODELS: "MODELS.OR" };

export type Check = { id: string; status: "pass" | "fail" | "skip"; detail: string };
/**
 * ok: no check failed, the publisher's signature passed, and so did every required check. anchored: a Bitcoin block that
 * was read holds the number; only confirmReceipt sets it.
 */
export type Verdict = { ok: boolean; anchored: boolean; checks: Check[] };
/** The copy of a daily seal kept in tickerzhq/tickerz-open: its digest, "" when it should be there and is not, or null when that day has none yet. */
export type Mirror = { digest: string | null };
export type ReceiptOptions = {
  /** Checks that must pass, by id. Without it a receipt with a part taken out can still be ok. */
  require?: readonly string[];
  /** Keys whose co-signature counts, for example RECOUNT_KEYS. */
  recountKeys?: readonly string[];
  /** The rule hash you expect, from a copy you trust. */
  ruleHash?: string;
  /** The SHA-256 of the key a factory close must be signed by. Default: Tickerz's. */
  closeKey?: string;
  mirror?: Mirror;
};
/** GET a URL. Throws when nothing answers. */
export type ReadUrl = (url: string) => Promise<{ status: number; text: string }>;

// The receipt is read as untyped JSON: shapeProblem says which parts are safe to read, and each check tests the rest.
type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const textOrNull = (v: unknown) => v === null || typeof v === "string";
const intOrNull = (v: unknown) => v === null || Number.isInteger(v);
const hex64 = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);

/** A function that throws on malformed input is a failed check, not a crash. */
function safe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}

/** The one text of a value: sorted keys, no space, whole numbers only. */
function canonicalJson(v: unknown): string {
  if (v === null || typeof v === "string" || typeof v === "boolean") return JSON.stringify(v);
  if (Number.isSafeInteger(v)) return String(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(",")}}`;
  throw new Error("canonical_type");
}

function sameJson(a: unknown, b: unknown): boolean {
  const sort = (v: unknown): unknown => (Array.isArray(v) ? v.map(sort) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v);
  return safe(() => JSON.stringify(sort(a)) === JSON.stringify(sort(b))) === true;
}

const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const hashOf = (v: unknown) => sha(canonicalJson(v));
function b64(s: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4) throw new Error("not_base64");
  return new Uint8Array(Buffer.from(s, "base64"));
}

/** 4.2 at 1 decimal is "42". Rounds half away from zero, as the rulebook does. */
export function scaled(value: number, decimals: number): string {
  const n = Math.sign(value) * Math.round(Number((Math.abs(value) * 10 ** decimals).toPrecision(15)));
  if (!Number.isSafeInteger(n)) throw new Error("scaled_too_large");
  return String(n === 0 ? 0 : n);
}

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58(s: string): Buffer {
  let n = 0n;
  for (const c of s) {
    const d = ALPHABET.indexOf(c);
    if (d < 0) throw new Error("bad_base58");
    n = n * 58n + BigInt(d);
  }
  const hex = n === 0n ? "" : n.toString(16);
  return Buffer.concat([Buffer.alloc(/^1*/.exec(s)![0].length), Buffer.from(hex.length % 2 ? `0${hex}` : hex, "hex")]);
}

const message = (prefix: string, hash: string) => Buffer.concat([Buffer.from(prefix, "ascii"), Buffer.from(hash, "hex")]);

/** Whether `sig` is the Ed25519 signature of the prefix and the hash's 32 bytes, by the key it names. */
function signedBy(hash: unknown, sig: Obj, prefix: string): boolean {
  return safe(() => {
    if (!hex64(hash) || typeof sig.by !== "string" || typeof sig.signature !== "string" || sig.signature.length > 100 || sig.by.length > 50) return false;
    const raw = base58(sig.by), signature = base58(sig.signature);
    if (raw.length !== 32 || signature.length !== 64) return false;
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") }, format: "jwk" });
    return edVerify(null, message(prefix, hash), key, signature);
  }) === true;
}

/** Whether the ML-DSA-65 signature is the publisher's. Null when there is none. */
function pqSigned(pq: Obj | undefined, hash: unknown, prefix: string): boolean | null {
  if (!pq) return null;
  return safe(() => {
    const key = b64(pq.public_key);
    return pq.scheme === "ml-dsa-65" && PQ_KEYS.includes(sha(key)) && hex64(hash) && mldsaVerify(key, message(prefix, hash), b64(pq.signature));
  }) === true;
}

// The parts a receipt must have.

const isSealed = (v: unknown) => isObj(v) && isText(v.seal_day) && typeof v.seal_digest_sha256 === "string" && typeof v.value === "number";
const isSignature = (v: unknown) => isObj(v) && typeof v.by === "string" && typeof v.signature === "string";

/** The first part that is missing or malformed, or null. Nothing else is read before this passes. */
export function shapeProblem(r: unknown): string | null {
  if (!isObj(r)) return "the receipt";
  if (r.schema !== RECEIPT_SCHEMA) return `schema (this reads ${RECEIPT_SCHEMA})`;
  if (!KINDS.includes(r.kind)) return `kind (this reads ${KINDS.join(", ")})`;
  const { subject: s, value: v, rule, vintage: vin, source: src, proof, anchors: a } = r;
  if (!isObj(s) || !isText(s.ticker) || !isText(s.period) || !isText(s.cadence)) return "subject";
  if (!isObj(v) || typeof v.scaled !== "string" || !/^-?\d{1,19}$/.test(v.scaled) || typeof v.unit !== "string") return "value";
  if (!Number.isInteger(v.decimals) || v.decimals < 0 || v.decimals > 18) return "value.decimals";
  if (!isObj(rule) || !Number.isInteger(rule.version) || !hex64(rule.hash)) return "rule";
  if (!isObj(vin) || !STATUSES.includes(vin.status) || !Number.isInteger(vin.revisions) || vin.revisions < 0) return "vintage";
  if (!textOrNull(vin.corrects) || !textOrNull(vin.finalizes)) return "vintage";
  if (vin.first_published !== null && !isSealed(vin.first_published)) return "vintage.first_published";
  if (vin.first_recorded !== null && !isSealed(vin.first_recorded)) return "vintage.first_recorded";
  if (!isObj(src) || !Array.isArray(src.reads) || !textOrNull(src.run_root) || !textOrNull(src.recount)) return "source";
  if (!src.reads.every((x) => isObj(x) && isText(x.provider) && typeof x.snapshot_sha256 === "string")) return "source.reads";
  if (src.tls !== undefined && (r.kind !== "print" || !isObj(src.tls))) return "source.tls";
  if (!isObj(proof)) return "proof";
  const bad = r.kind === "print" ? envelopeProblem(proof.envelope) : r.kind === "forecast" ? forecastProblem(proof.virgil) : factoryProblem(proof.factory);
  if (bad) return bad;
  if (!isObj(a)) return "anchors";
  const { seal, factory_close: fc } = a;
  if (seal !== null && (!isObj(seal) || !isText(seal.day) || typeof seal.digest_sha256 !== "string" || typeof seal.canonical_json !== "string" || !textOrNull(seal.ots_proof_base64) || !intOrNull(seal.bitcoin_height))) return "anchors.seal";
  if (isObj(seal) && seal.forecasts !== undefined && (r.kind !== "forecast" || typeof seal.forecasts !== "string")) return "anchors.seal.forecasts";
  if (fc !== null && (!isObj(fc) || typeof fc.digest_sha256 !== "string" || !textOrNull(fc.opentimestamps) || !intOrNull(fc.bitcoin_height))) return "anchors.factory_close";
  return null;
}

/** More co-signatures than anyone has given. A longer list is refused before any of it is checked. */
const MOST_COSIGNATURES = 16;

function envelopeProblem(env: unknown): string | null {
  if (!isObj(env) || !isObj(env.report) || typeof env.hash !== "string" || !isObj(env.signature) || !Array.isArray(env.cosignatures)) return "proof.envelope";
  if (env.signature_pq !== undefined && !isObj(env.signature_pq)) return "proof.envelope.signature_pq";
  if (env.provisional_at !== undefined && typeof env.provisional_at !== "string") return "proof.envelope.provisional_at";
  if (env.cosignatures.length > MOST_COSIGNATURES || !env.cosignatures.every(isSignature)) return "proof.envelope.cosignatures";
  if (env.final_cosignature !== undefined && !isSignature(env.final_cosignature)) return "proof.envelope.final_cosignature";
  if (!Array.isArray(env.report.sources) || !env.report.sources.every((x: unknown) => isObj(x) && typeof x.snapshot_sha256 === "string")) return "proof.envelope.report.sources";
  return null;
}
const forecastProblem = (v: unknown) => (isObj(v) && isObj(v.receipt) && typeof v.hash === "string" && isObj(v.signature) && isObj(v.receipt.output) && isObj(v.receipt.inputs) ? null : "proof.virgil");
const factoryProblem = (f: unknown) =>
  isObj(f) && typeof f.canonical === "string" && (f.pq === null || isObj(f.pq)) && isObj(f.leaf) && Array.isArray(f.proof) && f.proof.every((x) => isObj(x) && typeof x.sibling === "string" && (x.side === "left" || x.side === "right")) ? null : "proof.factory";

// The checks.

type Add = (id: string, status: Check["status"], detail: string) => void;
type Test = (id: string, ok: boolean, yes: string, no: string) => void;

/** The required checks that did not pass, each with why. One that was never made did not pass. */
export const unmet = (checks: readonly Check[], require: readonly string[] = []): string[] =>
  [...new Set(require)].flatMap((id) => {
    const named = checks.filter((c) => c.id === id);
    return named.length && named.every((c) => c.status === "pass") ? [] : [`${id} (${named.find((c) => c.status !== "pass")?.detail ?? "no such check was run"})`];
  });

const shallow = (v: unknown, left = MAX_DEPTH): boolean => typeof v !== "object" || v === null || (left > 0 && Object.values(v).every((x) => shallow(x, left - 1)));
/** JSON no more than MAX_DEPTH levels deep, the same limit in the Python package. Throws on anything else. No real receipt is a tenth as deep. */
export function readJson(text: string): unknown {
  const v = JSON.parse(text) as unknown;
  if (!shallow(v)) throw new Error("nested too deeply");
  return v;
}
const parsed = (receipt: unknown): unknown => safe(() => (typeof receipt === "string" ? readJson(receipt) : shallow(receipt) ? receipt : null));

/** Every check that needs no network, on a receipt as text or as parsed JSON. Never throws, whatever it holds. */
export function checkReceipt(receipt: unknown, opts: ReceiptOptions = {}): Verdict {
  const checks: Check[] = [];
  const add: Add = (id, status, detail) => void checks.push({ id, status, detail });
  const test: Test = (id, ok, yes, no) => add(id, ok ? "pass" : "fail", ok ? yes : no);
  const input = parsed(receipt);
  const bad = shapeProblem(input);
  test("shape", !bad, "every part of the receipt is there", `${bad} is missing or malformed`);
  if (!bad) {
    const r = input as Obj;
    const { kind, source: src, vintage: vin, anchors: a } = r;
    if (kind === "print") checkPrint(r, opts, add, test);
    else {
      if (kind === "forecast") checkForecast(r, opts, add, test);
      else checkFactory(r, opts, add, test);
      const claims = src.reads.length > 0 || (kind === "forecast" && (src.run_root !== null || src.recount !== null));
      test("sources_match", !claims, "the receipt claims no source its record does not sign", "the receipt claims a source its record does not sign");
      if (vin.first_recorded) add("first_recorded", "fail", "only a print has a number first recorded in a seal");
      if (vin.first_published) add("first_published", "fail", "only a print has a number as first published");
      test("vintage", vin.status === (kind === "forecast" ? "forecast" : "counted") && vin.corrects === null && vin.finalizes === null, `status ${vin.status}`, "the status is not one this kind of receipt has");
    }
    const dated = kind === "print" || (kind === "forecast" && a.seal?.forecasts !== undefined);
    if ((a.seal && !dated) || (a.factory_close && kind !== "factory_count")) add("foreign_anchor", "fail", "the receipt carries a timestamp that does not hold this kind of number");
    if (opts.ruleHash) test("rule_hash", opts.ruleHash === r.rule.hash, "the rule hash is the one you gave", "the rule hash is not the one you gave");
    else add("rule_hash", "skip", "no rule hash was given to compare");
  }
  const ok = checks.every((c) => c.status !== "fail") && checks.some((c) => c.id === "signature" && c.status === "pass") && !unmet(checks, opts.require).length;
  return { ok, anchored: false, checks };
}

/** Whether the provisional report the recount signed is this number: written again from this one, it has the hash the final names. */
function recountIsOf(env: Obj): boolean {
  if (env.report.finalizes == null) return true;
  if (typeof env.provisional_at !== "string") return false;
  return hashOf({ ...env.report, status: "provisional", finalizes: null, published_at: env.provisional_at }) === env.report.finalizes;
}

function checkPrint(r: Obj, opts: ReceiptOptions, add: Add, test: Test) {
  const { vintage: vin, subject, value, rule, source: src } = r;
  const env = r.proof.envelope as Obj, rep = env.report as Obj;
  const hashOk = safe(() => hashOf(rep) === env.hash) === true;
  test("report_hash", hashOk, "the report hashes to its stated SHA-256", "the report does not hash to its stated SHA-256");
  const pq = hashOk ? pqSigned(env.signature_pq, env.hash, REPORT_PREFIX) : null;
  const fault = !hashOk ? "hash_mismatch" : env.signature.by !== PUBLISHER || rep.publisher !== PUBLISHER ? "not_the_publisher" : !signedBy(env.hash, env.signature, REPORT_PREFIX) ? "bad_signature" : pq === false ? "bad_pq_signature" : null;
  const signed = fault === null;
  test("signature", signed, "the Tickerz publisher key signed the report (Ed25519)", `refused: ${fault}`);
  add("pq_signature", signed && pq ? "pass" : "skip", signed && pq ? "the publisher's ML-DSA-65 key signed it too" : "no ML-DSA-65 signature was checked");

  const tied = signed && safe(() => recountIsOf(env)) === true;
  const target = rep.finalizes ?? env.hash;
  const cosigned = tied ? env.cosignatures.filter((c: Obj) => (opts.recountKeys ?? []).includes(c.by) && signedBy(target, c, COSIGN_PREFIX)).map((c: Obj) => c.by) : [];
  if (signed && env.cosignatures.some((c: Obj) => !signedBy(target, c, COSIGN_PREFIX))) add("cosignatures", "fail", "a co-signature on the report is not valid");
  else if (signed && env.final_cosignature !== undefined && !(rep.status === "final" && signedBy(env.hash, env.final_cosignature, COSIGN_PREFIX))) add("cosignatures", "fail", "the recount signature on the final report is not valid");
  else if (signed && !tied && env.provisional_at !== undefined) add("cosignatures", "fail", "the recount signature does not match this number");
  else if (signed && !tied && env.cosignatures.length) add("cosignatures", "skip", "no provisional_at, so the recount signature was not checked");
  else add("cosignatures", cosigned.length ? "pass" : "skip", cosigned.length ? `co-signed by the public recount key ${cosigned.join(", ")}` : "no valid co-signature by a known recount key");

  const same = rep.ticker === subject.ticker && rep.period === subject.period && rep.cadence === subject.cadence &&
    rep.value === value.scaled && rep.decimals === value.decimals && rep.unit === value.unit &&
    rep.rule?.hash === rule.hash && rep.rule?.version === rule.version &&
    rep.status === vin.status && rep.corrects === vin.corrects && rep.finalizes === vin.finalizes;
  test("fields_match", same, "the number, unit, period, rule and status are the signed ones", "a field is not what the signed report says");
  test("sources_match", sameJson(rep.sources, src.reads) && src.run_root === null && src.recount === null, "the source reads and their hashes are the signed ones", "the source reads are not the signed ones, or the receipt adds a claim nobody signed");
  add("source_tls", "skip", src.tls === undefined ? "no TLS proof of the source on this receipt" : "the TLS proof is compared only by npm run receipt in tickerzhq/tickerz-open, which holds them");
  if (hashOk) add("snapshots", "skip", "the raw source responses are not in the receipt, only their hashes");

  const seal = r.anchors.seal as Obj | null, fr = vin.first_recorded;
  let recorded = false;
  if (!seal) {
    add("anchor", "skip", "no daily seal on this receipt");
    if (fr) add("first_recorded", "fail", "the receipt says a number was first recorded but holds no seal to show it");
  } else {
    const { digestOk, unmirrored } = checkSeal(seal, opts, add, test);
    const testRecorded = (ok: boolean, no: string) => {
      recorded = ok;
      if (ok && unmirrored) add("first_recorded", "skip", "the number first recorded is the one in this seal, but nothing here shows Tickerz made the seal");
      else test("first_recorded", ok, "the number first recorded is the one in this seal, not revised by then", no);
    };
    const { day, rows } = rowsOf(seal.canonical_json);
    const row = rows.find((x) => sealedAs(x.ticker) === subject.ticker.toUpperCase() && x.period === subject.period);
    if (digestOk && seal.day !== day) add("seal_entry", "fail", "the seal is for another day than its own text says");
    else if (!digestOk || !row) add("seal_entry", "fail", digestOk ? "the seal has no row for this index and period" : "the seal is not its digest, so its rows show nothing");
    else {
      if (typeof row.value === "number" && same) {
        const equal = safe(() => scaled(row.value, value.decimals)) === value.scaled;
        add("seal_entry", equal ? "pass" : "skip", equal ? "the seal holds this number" : "the seal holds another number for this period; nothing here shows who changed it");
        if (fr) testRecorded(fr.seal_day === day && seal.day === day && fr.seal_digest_sha256 === seal.digest_sha256 && fr.value === row.value && row.revisions === 0, "the number first recorded is not the seal's, or the seal says it was revised");
      } else {
        add("seal_entry", "skip", "no value to compare with the seal's row");
        if (fr) testRecorded(false, "the number first recorded cannot be compared with the seal");
      }
      test("revisions", row.revisions === vin.revisions, "the number of revisions is the seal's", "the number of revisions is not the seal's");
    }
    checkStamp(seal.digest_sha256, seal.ots_proof_base64, seal.bitcoin_height, add);
  }

  if (vin.first_published) {
    if (!recorded || !sameJson(vin.first_published, fr)) add("first_published", "fail", "the number as first published is not the number first recorded");
    else add("first_published", "skip", "the seals before this one were not read, so nothing shows the period was recorded as it came out");
  }
  const chain = (vin.status === "corrected" ? hex64(vin.corrects) : vin.corrects === null) && (vin.status === "final" ? hex64(vin.finalizes) : vin.finalizes === null);
  test("vintage", chain && vin.status !== "forecast" && vin.status !== "counted", `status ${vin.status} agrees with its report hashes`, "the status and the report it finalizes or corrects do not agree");
}

function rowsOf(text: string): { day: unknown; rows: Obj[] } {
  const doc = safe(() => readJson(text));
  if (!isObj(doc)) return { day: undefined, rows: [] };
  return { day: doc.day, rows: Array.isArray(doc.rows) ? doc.rows.filter((x) => isObj(x) && typeof x.ticker === "string" && typeof x.period === "string") : [] };
}

function sealedAs(ticker: string): string {
  const t = ticker.toUpperCase();
  if (Object.hasOwn(SEALED_UNDER, t)) return `${t}.RETIRED`;
  return Object.keys(SEALED_UNDER).find((k) => SEALED_UNDER[k] === t) ?? t;
}

/** A seal carries no signature, so its digest alone does not show Tickerz made it. The copy on GitHub does. */
function checkSeal(seal: Obj, opts: ReceiptOptions, add: Add, test: Test): { digestOk: boolean; unmirrored: boolean } {
  const digestOk = hex64(seal.digest_sha256) && sha(seal.canonical_json) === seal.digest_sha256;
  test("seal_digest", digestOk, "the seal hashes to its digest", "the seal does not hash to its digest");
  if (!opts.mirror) return { digestOk, unmirrored: false };
  if (opts.mirror.digest === null) {
    add("seal_mirrored", "skip", "the seal was not compared: tickerzhq/tickerz-open has no copy for that day yet, or it was not read");
    return { digestOk, unmirrored: true };
  }
  test("seal_mirrored", opts.mirror.digest === seal.digest_sha256, "the seal is the one kept in tickerzhq/tickerz-open", "the seal is not the one kept in tickerzhq/tickerz-open for its day");
  return { digestOk, unmirrored: false };
}

function checkForecast(r: Obj, opts: ReceiptOptions, add: Add, test: Test) {
  const { subject, value, vintage: vin, rule } = r;
  const { receipt: f, hash, signature: sig, signature_pq } = r.proof.virgil as Obj;
  const hashOk = safe(() => hashOf(f) === hash) === true;
  test("report_hash", hashOk, "the forecast hashes to its stated SHA-256", "the forecast does not hash to its stated SHA-256");
  const pq = pqSigned(signature_pq, hash, FORECAST_PREFIX);
  const signed = hashOk && f.publisher === PUBLISHER && sig.by === PUBLISHER && signedBy(hash, sig, FORECAST_PREFIX) && pq !== false;
  test("signature", signed, "the Tickerz publisher key signed the forecast (Ed25519)", "the forecast is not signed by the Tickerz publisher keys");
  add("pq_signature", signed && pq ? "pass" : "skip", signed && pq ? "the publisher's ML-DSA-65 key signed it too" : "no ML-DSA-65 signature was checked");
  const same = f.ticker === subject.ticker && f.period === subject.period && f.period_kind === subject.cadence &&
    f.output.p50 === value.scaled && f.output.decimals === value.decimals && f.inputs.rule?.hash === rule.hash && f.inputs.rule?.version === rule.version &&
    vin.status === "forecast" && vin.first_recorded === null && vin.first_published === null && vin.revisions === 0 && vin.corrects === null && vin.finalizes === null;
  test("fields_match", same, "the median, period and rule are the signed ones; the unit is not part of what was signed", "a field is not what the signed forecast says");
  const seal = r.anchors.seal as Obj | null;
  if (seal?.forecasts === undefined) return add("anchor", "skip", "no daily seal on this receipt, so nothing here dates the forecast");
  const { digestOk } = checkSeal(seal, opts, add, test);
  const { day, rows } = rowsOf(seal.canonical_json);
  const held = digestOk && seal.day === day && holdsForecast(seal, f);
  test("forecast_sealed", held, "the file this seal stamps holds this forecast", "the seal does not stamp a file that holds this forecast");
  if (!held) add("before_number", "skip", "no seal here holds the forecast, so nothing dates it");
  else if (rows.some((x) => sealedAs(x.ticker) === subject.ticker.toUpperCase() && x.period === subject.period)) add("before_number", "fail", "a seal up to this one already holds the number");
  else add("before_number", "skip", "the seals up to this one were not read, so one of them may hold the number");
  checkStamp(seal.digest_sha256, seal.ots_proof_base64, seal.bitcoin_height, add);
}

/** Whether a seal stamps its forecasts file, once, and that file gives this forecast, once. */
export const holdsForecast = (seal: Obj, f: Obj): boolean => safe(() => {
  const text = String(seal.forecasts ?? "");
  const doc = readJson(seal.canonical_json);
  const stamps = isObj(doc) && Array.isArray(doc.files) ? doc.files.filter((x) => isObj(x) && x.name === FORECASTS_FILE) : [];
  if (stamps.length !== 1 || stamps[0].sha256 !== sha(text) || stamps[0].bytes !== Buffer.byteLength(text)) return false;
  const file = readJson(text) as Obj;
  if (file.schema !== FORECASTS_SCHEMA || !Array.isArray(file.forecasts) || !file.forecasts.every((x) => isObj(x) && typeof x.ticker === "string") || canonicalJson(file) !== text) return false;
  const mine = file.forecasts.filter((x) => x.ticker === f.ticker);
  const { ticker, period, period_kind, inputs, output } = f;
  return mine.length === 1 && sameJson(mine[0], { ticker, period, period_kind, inputs, output }) && file.model === f.model && file.model_version === f.model_version && file.made_at === f.made_at;
}) === true;

function checkFactory(r: Obj, opts: ReceiptOptions, add: Add, test: Test) {
  const { subject, value, vintage: vin, source: src, rule } = r;
  const { canonical, pq, leaf, proof } = r.proof.factory as Obj;
  const close = safe(() => readJson(canonical));
  const doc: Obj = isObj(close) ? close : {};
  const root = safe(() => proof.reduce((h: string, s: Obj) => sha(s.side === "right" ? h + s.sibling : s.sibling + h), hashOf(leaf)) as string);
  test("leaf_in_root", root !== null && root === doc.series_root, "the count is in the signed close, by its inclusion proof", "the count is not in the signed close");
  const signed = safe(() => {
    if (!pq || typeof pq.public_key !== "string" || typeof pq.signature !== "string" || pq.alg !== "ML-DSA-65" || pq.context !== CLOSE_CONTEXT || pq.message_sha256 !== sha(canonical)) return false;
    const key = Buffer.from(pq.public_key, "base64"), pin = opts.closeKey ?? CLOSE_KEY;
    return hex64(pin) && sha(key) === pin && pq.public_key_sha256 === pin && mldsaVerify(key, Buffer.from(canonical, "utf8"), Buffer.from(pq.signature, "base64"), Buffer.from(CLOSE_CONTEXT));
  }) === true;
  test("signature", signed, "the Tickerz company key signed the close (ML-DSA-65)", "the close is not signed by the Tickerz company key");
  const same = (leaf.code ?? leaf.id) === subject.ticker && leaf.period === subject.period && subject.cadence === "day" &&
    typeof leaf.value === "number" && String(leaf.value) === value.scaled && value.decimals === 0 && value.unit === "rows" && leaf.rule_sha256 === rule.hash && rule.version === 1 &&
    vin.status === "counted" && vin.revisions === 0 && vin.corrects === null && vin.finalizes === null;
  test("fields_match", same, "the count, day and rule are the signed ones", "a field is not what the signed close says");
  test("recount", isText(leaf.recount) && src.recount === leaf.recount, "the query to count it again is the signed one", "the query to count it again is not the signed one");
  const run = isObj(doc.run) && typeof doc.run.root === "string" ? doc.run.root : null;
  if (run === null && src.run_root === null) add("run_root", "skip", "the close names no crawl run");
  else test("run_root", src.run_root === run, "the crawl run is the signed one", "the crawl run is not the signed one");
  const stamp = r.anchors.factory_close as Obj | null;
  if (!stamp) return add("anchor", "skip", "no timestamp of the close on this receipt");
  test("seal_digest", sha(canonical) === stamp.digest_sha256, "the timestamped digest is the signed close's", "the timestamped digest is not the signed close's");
  checkStamp(stamp.digest_sha256, stamp.opentimestamps, stamp.bitcoin_height, add);
}

// The OpenTimestamps proof (python-opentimestamps core/timestamp.py, op.py, notary.py, serialize.py).

const MAGIC = Buffer.from("004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294", "hex");
const PENDING = "83dfe30d2ef90c8e", BITCOIN = "0588960d73d71901";
const HASHES: Record<number, [name: string, bytes: number]> = { 0x02: ["sha1", 20], 0x03: ["ripemd160", 20], 0x08: ["sha256", 32] };

class Reader {
  private at = 0;
  constructor(private readonly data: Buffer) {}
  bytes(n: number): Buffer {
    if (this.at + n > this.data.length) throw new Error("ots_truncated");
    this.at += n;
    return this.data.subarray(this.at - n, this.at);
  }
  varuint(): number {
    let n = 0;
    for (let shift = 0; shift < 50; shift += 7) {
      const b = this.bytes(1)[0];
      n += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return n;
    }
    throw new Error("ots_varuint_too_long");
  }
  varbytes(most: number, least = 0): Buffer {
    const n = this.varuint();
    if (n < least || n > most) throw new Error("ots_bad_length");
    return this.bytes(n);
  }
  end() {
    if (this.at !== this.data.length) throw new Error("ots_trailing_bytes");
  }
}

/** The digest an .ots proof starts from, each Bitcoin block it names with the 32 bytes that must be its Merkle root, and whether a calendar still owes one. */
export type Stamp = { digest: Buffer; blocks: { height: number; msg: Buffer }[]; pending: boolean };

/** Walks an .ots proof. Throws when it is not one. */
export function readStamp(proof: Buffer): Stamp {
  const r = new Reader(proof);
  if (!r.bytes(MAGIC.length).equals(MAGIC) || r.varuint() !== 1) throw new Error("ots_bad_magic");
  const first = HASHES[r.bytes(1)[0]];
  if (!first) throw new Error("ots_bad_file_hash_op");
  const out: Stamp = { digest: r.bytes(first[1]), blocks: [], pending: false };
  const attestation = (): number | null => {
    const kind = r.bytes(8).toString("hex"), p = new Reader(r.varbytes(8192));
    if (kind === PENDING) {
      if (!/^[A-Za-z0-9\-._/:]*$/.test(p.varbytes(1000).toString("latin1"))) throw new Error("ots_bad_calendar_uri");
      p.end();
      out.pending = true;
    } else if (kind === BITCOIN) {
      const height = p.varuint();
      p.end();
      if (height > 2 ** 32 - 1) throw new Error("ots_bad_block_height");
      return height;
    }
    return null;
  };
  const walk = (msg: Buffer, depth: number) => {
    if (depth >= 256) throw new Error("ots_too_deep");
    let last: number | null = null;
    const seen = new Set<string>();
    const item = (tag: number) => {
      if (tag === 0x00) {
        last = attestation();
        return;
      }
      const arg = tag === 0xf0 || tag === 0xf1 ? r.varbytes(4096, 1) : Buffer.alloc(0);
      let next: Buffer;
      if (tag === 0xf0) next = Buffer.concat([msg, arg]);
      else if (tag === 0xf1) next = Buffer.concat([arg, msg]);
      else if (tag === 0xf2) next = Buffer.from(msg).reverse();
      else if (HASHES[tag]) next = createHash(HASHES[tag][0]).update(msg).digest();
      else throw new Error("ots_unknown_op");
      const op = `${tag} ${arg.toString("hex")}`;
      if (next.length > 4096) throw new Error("ots_message_too_long");
      if (seen.has(op)) throw new Error("ots_repeated_op");
      seen.add(op);
      walk(next, depth + 1);
    };
    let tag = r.bytes(1)[0];
    for (; tag === 0xff; tag = r.bytes(1)[0]) item(r.bytes(1)[0]);
    item(tag);
    if (last !== null) out.blocks.push({ height: last, msg });
  };
  walk(out.digest, 0);
  r.end();
  return out;
}

/** The proof must start from the digest and name the block the receipt names. confirmReceipt reads the block. */
function checkStamp(digest: string, proof: string | null, height: number | null, add: Add) {
  const say = (s: Check["status"], d: string) => add("bitcoin_stamp", s, d);
  if (!proof) return say("skip", "no OpenTimestamps proof on this receipt");
  const stamp = safe(() => readStamp(Buffer.from(proof, "base64")));
  if (!stamp) return say("fail", "the OpenTimestamps proof cannot be read");
  if (stamp.digest.toString("hex") !== digest) return say("fail", "the OpenTimestamps proof is for another digest");
  const heights = [...new Set(stamp.blocks.map((b) => b.height))].sort((a, b) => a - b);
  if (height !== null && !heights.includes(height)) return say("fail", `the receipt names Bitcoin block ${height} and the proof does not`);
  if (heights.length) return say("skip", `the proof names Bitcoin block ${heights.join(" and ")}, which was not read`);
  say("skip", stamp.pending ? "the proof waits for a Bitcoin block" : "the proof names no Bitcoin block");
}

// The steps that use the network. The seal is compared with the copy on GitHub. A block is read as its 80 byte header, whose
// hash shows the work behind it, so the explorer is trusted only for which height that block has.

/** Public explorers, asked in this order until one answers with a real block. */
export const EXPLORERS: readonly string[] = ["https://blockstream.info/api", "https://mempool.space/api"];
export const MIRROR = "https://raw.githubusercontent.com/tickerzhq/tickerz-open/main/daily-proofs";
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The digest of that day's seal as tickerzhq/tickerz-open keeps it on GitHub, worked out from its text. "" for a day that
 * has not come, or one over three days old with no file there: no real seal has such a day.
 */
export async function readMirror(day: string, read: ReadUrl): Promise<Mirror> {
  // Date.parse reads Nov 31 as Dec 1, so the day must come back as it went in.
  const at = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN;
  const age = at >= 0 && new Date(at).toISOString().startsWith(day) ? (Date.now() - at) / 86_400_000 : NaN;
  if (!(age >= 0)) return { digest: "" };
  try {
    const { status, text } = await read(`${MIRROR}/${day}.json`);
    if (status !== 200) return { digest: status === 404 && age > 4 ? "" : null };
    const doc = readJson(text);
    return { digest: isObj(doc) && typeof doc.canonical_json === "string" ? sha(doc.canonical_json) : "" };
  } catch {
    return { digest: null };
  }
}

/** The Merkle root and time in a block's 80 byte header. Throws unless its hash is the id and shows the work of a block mined since late 2021: 76 zero bits. */
function readHeader(id: string, hex: string): { root: Buffer; time: number } {
  if (!/^[0-9a-f]{160}$/.test(hex)) throw new Error("gave no block header");
  const header = Buffer.from(hex, "hex"), once = createHash("sha256").update(header).digest();
  if (createHash("sha256").update(once).digest().reverse().toString("hex") !== id || !id.startsWith("0".repeat(19))) throw new Error("gave a header that is not a Bitcoin block's");
  return { root: header.subarray(36, 68), time: header.readUInt32LE(68) };
}

async function readBlock(height: number, read: ReadUrl): Promise<{ root: Buffer; time: number; host: string }> {
  const failed: string[] = [];
  for (const at of EXPLORERS) {
    const host = new URL(at).hostname;
    const get = async (path: string) => {
      const { status, text } = await read(`${at}/${path}`);
      if (status !== 200) throw new Error(`answered ${status}`);
      return text.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");
    };
    try {
      const id = await get(`block-height/${height}`);
      if (!hex64(id)) throw new Error("gave no block hash");
      return { ...readHeader(id, await get(`block/${id}/header`)), host };
    } catch (e) {
      failed.push(`${host}: ${why(e)}`);
    }
  }
  throw new Error(failed.join("; "));
}

async function readBlocks(blocks: Stamp["blocks"], read: ReadUrl): Promise<Check> {
  const id = "bitcoin_stamp";
  try {
    const found: { height: number; time: number; host: string }[] = [];
    for (const { height, msg } of blocks.slice(0, 16)) {
      const { root, time, host } = await readBlock(height, read);
      if (!msg.equals(root)) return { id, status: "fail", detail: "the Bitcoin block does not hold the digest" };
      found.push({ height, time, host });
    }
    const { height, time, host } = found.sort((a, b) => a.time - b.time || a.height - b.height)[0];
    return { id, status: "pass", detail: `Bitcoin block ${height}, timed ${new Date(time * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC, holds the digest (its number by ${host})` };
  } catch (e) {
    return { id, status: "skip", detail: `the Bitcoin block could not be read (${why(e)})` };
  }
}

/** checkReceipt, then the two online steps: the seal against its copy on GitHub, and each Bitcoin block the proof names, read from a public explorer. */
export async function confirmReceipt(receipt: unknown, read: ReadUrl, opts: ReceiptOptions = {}): Promise<Verdict> {
  const input = parsed(receipt);
  const r = shapeProblem(input) ? null : (input as Obj);
  const seal = r?.anchors.seal as Obj | null | undefined;
  const mirror = opts.mirror ?? (seal ? await readMirror(seal.day, read) : undefined);
  const v = checkReceipt(input, { ...opts, mirror, require: [] });
  const at = v.checks.findIndex((c) => c.id === "bitcoin_stamp");
  const proof = r?.kind === "factory_count" ? r.anchors.factory_close?.opentimestamps : seal?.ots_proof_base64;
  if (r && at >= 0 && v.checks[at].status !== "fail" && proof) {
    const { blocks } = readStamp(Buffer.from(proof, "base64"));
    if (blocks.length) v.checks[at] = await readBlocks(blocks, read);
  }
  const pass = (id: string) => v.checks.some((c) => c.id === id && c.status === "pass");
  const ok = v.ok && v.checks[at]?.status !== "fail" && !unmet(v.checks, opts.require).length;
  const entry = r?.kind === "print" ? "seal_entry" : r?.kind === "forecast" ? "forecast_sealed" : "leaf_in_root";
  // A seal carries no signature. Without its copy on GitHub anyone could have made it, before the period even came.
  const ours = r?.kind === "factory_count" || pass("seal_mirrored");
  return { ok, anchored: ok && ours && pass("bitcoin_stamp") && pass("seal_digest") && pass(entry), checks: v.checks };
}
