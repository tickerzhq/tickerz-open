/**
 * Check a Tickerz receipt (schema tickerz-receipt/2; the format: https://tickerz.com/spec) with the code and the records
 * in this repo, and refuse one that was altered. It reads the three kinds Tickerz issues: a print (an index number), a
 * forecast (Virgil's next number) and a factory count (one dataset's rows in a day).
 *
 * It is written for this repo, apart from the verifier tickerz.com runs. The two must give the same answer on every
 * check: test/receipt.test.ts holds this one to the answers tickerz.com's verifier gave, frozen in the receipt-*.json
 * files in test/fixtures/, and Tickerz's own tests hold that verifier to the same files.
 *
 * What it reuses: the report's hash and signatures (oracle/src/lib/oracle/report.ts), the OpenTimestamps reader
 * (oracle/src/lib/ots.ts), the rule for a number as first published (oracle/src/lib/firstPublished.ts), the seals
 * mirrored in daily-proofs/ and the notary's proofs in tls-proofs/.
 *
 * Nothing around the signed record is trusted: each field must equal what the record or the seal says. A check that
 * cannot run is "skip" with its reason, never "pass".
 */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { firstIn, type ProofDays } from "../oracle/src/lib/firstPublished";
import { INDICES, STORE_TO_TICKER, TICKER_TO_STORE } from "../oracle/src/lib/indices/registry";
import { canonicalHash, canonicalJson, scaled } from "../oracle/src/lib/oracle/canonical";
import { b64decode, pqVerify, PQ_PUBLISHER_FINGERPRINTS, PQ_SCHEME, type PqSigned } from "../oracle/src/lib/oracle/pq";
import { COSIGN_PREFIX, pqFingerprint, recountIsOf, reportHash, signingMessage, SOLANA_PUBLISHER, verifyEnvelope, verifySigned, type ReportEnvelope, type Signed, type SourceRead } from "../oracle/src/lib/oracle/report";
import { bitcoinBlockTime, parseOts, pendingCalendars, type OtsOptions, type Timestamp } from "../oracle/src/lib/ots";
import { isCalendarDay, sha256Hex } from "./seal";

export const RECEIPT_SCHEMA = "tickerz-receipt/2";
/** This repo's co-signing key (cosign.yml), also in https://tickerz.com/.well-known/tickerz-signer.json. */
export const COSIGNER = "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3";

/** What a forecast is signed under, apart from a report's prefix, so neither signature can be read as the other. */
const FORECAST_PREFIX = "tickerz-virgil-receipt-v1:";
/** The FIPS 204 context of a factory close's signature, and the SHA-256 of the key that signs it (https://tickerz.com/trust). */
const CLOSE_CONTEXT = "tickerz-factory-close-v1";
/** The file of the day's forecasts that a daily seal stamps, and the format of its text. */
const FORECASTS_FILE = "virgil-forecasts.json";
const FORECASTS_SCHEMA = "tickerz-virgil-forecasts/1";
export const CLOSE_KEY = "c215a5f13466db6c07e299bad094ddff023ec57f63da21133fc8965deeae920a";

export type SealedNumber = { seal_day: string; seal_digest_sha256: string; value: number };
type ReceiptOf<Kind extends string, Proof> = {
  schema: typeof RECEIPT_SCHEMA;
  kind: Kind;
  subject: { ticker: string; period: string; cadence: string };
  value: { scaled: string; decimals: number; unit: string };
  rule: { version: number; hash: string };
  vintage: {
    status: string;
    first_recorded: SealedNumber | null;
    first_published: SealedNumber | null;
    revisions: number;
    corrects: string | null;
    finalizes: string | null;
  };
  source: { reads: SourceRead[]; run_root: string | null; recount: string | null; tls?: unknown };
  proof: Proof;
  anchors: {
    seal: { day: string; digest_sha256: string; canonical_json: string; ots_proof_base64: string | null; bitcoin_height: number | null; forecasts?: string } | null;
    factory_close: { digest_sha256: string; opentimestamps: string | null; bitcoin_height: number | null } | null;
  };
};
export type PrintReceipt = ReceiptOf<"print", { envelope: ReportEnvelope }>;
/** A forecast as Virgil signs it: the median and the 8 in 10 range, the rule, and the hash of the readings it saw. */
export type SignedForecast = {
  receipt: {
    ticker: string; period: string; period_kind: string; publisher: string; model: string; model_version: string; made_at: string;
    inputs: { rule: { version: number; hash: string } };
    output: { decimals: number; p10: string; p50: string; p90: string };
  };
  hash: string;
  signature: Signed;
  signature_pq?: PqSigned;
};
export type ForecastReceipt = ReceiptOf<"forecast", { virgil: SignedForecast }>;
/** One series' count inside the day's factory close. */
export type Leaf = {
  id: string; code: string | null; domain: string; resource: string; period: string; value: number; rule_sha256: string; rule?: string; recount: string; no_calls: boolean; rights: string | null;
  source?: { url: string; fetched_at: string; sha256: string; extract: string } | null;
};
export type CloseSignature = { alg: string; context: string; message_sha256: string; public_key: string; public_key_sha256: string; signature: string };
export type FactoryReceipt = ReceiptOf<"factory_count", { factory: { canonical: string; pq: CloseSignature | null; leaf: Leaf; proof: { sibling: string; side: "left" | "right" }[] } }>;
export type Receipt = PrintReceipt | ForecastReceipt | FactoryReceipt;
export const KINDS = ["print", "forecast", "factory_count"] as const;

export type Check = { id: string; status: "pass" | "fail" | "skip"; detail: string };
/** `ok`: no check failed, the publisher's signature checks and every check in `require` passed. `anchored`: only confirmReceipt sets it. */
export type Verdict = { ok: boolean; anchored: boolean; checks: Check[] };
export type ReceiptOptions = {
  /** Checks that must pass, by id. Without this, a receipt with a part taken out can still be ok. */
  require?: readonly string[];
  /** Recount keys whose co-signature counts. */
  cosigners?: readonly string[];
  /** The rule hash you expect for this index, from a copy you trust. */
  ruleHash?: string;
  /** The day of the first seal that holds each period of this index (mirrorProofDays). */
  proofDays?: ProofDays | null;
  /** The digest of each mirrored seal by its day (mirrorDigests). Without it a seal is compared only with itself. */
  sealDigests?: ReadonlyMap<string, string>;
  /** The SHA-256 of the key a factory close must be signed by. Default: Tickerz's. */
  closeKey?: string;
  /** The folder of the notary's proofs. */
  tlsDir?: string;
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HEX64 = /^[0-9a-f]{64}$/;
const STATUSES = ["provisional", "final", "corrected", "counted", "forecast"];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const textOrNull = (v: unknown) => v === null || typeof v === "string";
const intOrNull = (v: unknown) => v === null || Number.isInteger(v);
const isSealed = (v: unknown) => isObj(v) && isText(v.seal_day) && typeof v.seal_digest_sha256 === "string" && typeof v.value === "number";

/** Equal as JSON, whatever order the keys come in. Nesting too deep to read is not equal. */
function sameJson(a: unknown, b: unknown): boolean {
  const sort = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sort) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v;
  return safe(() => JSON.stringify(sort(a)) === JSON.stringify(sort(b))) === true;
}

/** The first part that is missing or malformed, or null. Nothing else is read before this passes. */
export function shapeProblem(r: unknown): string | null {
  if (!isObj(r)) return "the receipt";
  if (r.schema !== RECEIPT_SCHEMA) return `schema (this reads ${RECEIPT_SCHEMA})`;
  if (!(KINDS as readonly unknown[]).includes(r.kind)) return `kind (this reads ${KINDS.join(", ")})`;
  const { subject: s, value: v, rule, vintage: vin, source: src, proof, anchors: a } = r;
  if (!isObj(s) || !isText(s.ticker) || !isText(s.period) || !isText(s.cadence)) return "subject";
  if (!isObj(v) || typeof v.scaled !== "string" || !/^-?\d{1,19}$/.test(v.scaled) || typeof v.unit !== "string") return "value";
  if (!Number.isInteger(v.decimals) || (v.decimals as number) < 0 || (v.decimals as number) > 18) return "value.decimals";
  if (!isObj(rule) || !Number.isInteger(rule.version) || typeof rule.hash !== "string" || !HEX64.test(rule.hash)) return "rule";
  if (!isObj(vin) || !STATUSES.includes(vin.status as string) || !Number.isInteger(vin.revisions) || (vin.revisions as number) < 0) return "vintage";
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
  // The forecasts file goes with a forecast's seal. On any other receipt it would be a part nobody signed.
  if (isObj(seal) && seal.forecasts !== undefined && (r.kind !== "forecast" || typeof seal.forecasts !== "string")) return "anchors.seal.forecasts";
  if (fc !== null && (!isObj(fc) || typeof fc.digest_sha256 !== "string" || !textOrNull(fc.opentimestamps) || !intOrNull(fc.bitcoin_height))) return "anchors.factory_close";
  return null;
}

function envelopeProblem(env: unknown): string | null {
  if (!isObj(env) || !isObj(env.report) || typeof env.hash !== "string" || !isObj(env.signature) || !Array.isArray(env.cosignatures)) return "proof.envelope";
  if (env.signature_pq !== undefined && !isObj(env.signature_pq)) return "proof.envelope.signature_pq";
  if (env.provisional_at !== undefined && typeof env.provisional_at !== "string") return "proof.envelope.provisional_at";
  if (env.cosignatures.length > 16 || !env.cosignatures.every((c) => isObj(c) && typeof c.by === "string" && typeof c.signature === "string")) return "proof.envelope.cosignatures";
  const fin = env.final_cosignature;
  if (fin !== undefined && !(isObj(fin) && typeof fin.by === "string" && typeof fin.signature === "string")) return "proof.envelope.final_cosignature";
  if (!Array.isArray(env.report.sources) || !env.report.sources.every((x) => isObj(x) && typeof x.snapshot_sha256 === "string")) return "proof.envelope.report.sources";
  return null;
}

const forecastProblem = (v: unknown) =>
  isObj(v) && isObj(v.receipt) && typeof v.hash === "string" && isObj(v.signature) && isObj(v.receipt.output) && isObj(v.receipt.inputs) ? null : "proof.virgil";

const factoryProblem = (f: unknown) =>
  isObj(f) && typeof f.canonical === "string" && (f.pq === null || isObj(f.pq)) && isObj(f.leaf) && Array.isArray(f.proof) && f.proof.every((x) => isObj(x) && typeof x.sibling === "string" && (x.side === "left" || x.side === "right")) ? null : "proof.factory";

/** The public ticker a seal row's ticker means: some indexes are sealed under a storage key, and the bare ticker there is a retired index. */
function sealedAs(ticker: string): string {
  const t = ticker.toUpperCase();
  return TICKER_TO_STORE.has(t) ? `${t}.RETIRED` : (STORE_TO_TICKER.get(t) ?? t);
}

/** A function that throws on malformed input is a failed check, not a crash. */
function safe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}

type Row = Obj & { ticker: string; period: string };
const rowsOf = (text: string): { day: unknown; since: unknown; rows: Row[] } => {
  const doc = safe(() => JSON.parse(text) as unknown);
  if (!isObj(doc)) return { day: undefined, since: undefined, rows: [] };
  const rows = Array.isArray(doc.rows) ? doc.rows.filter((x): x is Row => isObj(x) && typeof x.ticker === "string" && typeof x.period === "string") : [];
  return { day: doc.day, since: doc.since, rows };
};

/** The Bitcoin blocks a proof names. A node counts by its last attestation, as the OpenTimestamps client reads it. */
function blocksNamed(t: Timestamp, out = new Set<number>()): Set<number> {
  const last = t.attestations.at(-1);
  if (last?.kind === "bitcoin") out.add(last.height);
  for (const { stamp } of t.ops) blocksNamed(stamp, out);
  return out;
}

const readOts = (base64: string) => parseOts(Uint8Array.from(Buffer.from(base64, "base64")));

/**
 * The day of the first seal that holds each period of an index, from the seals mirrored in daily-proofs/, up to
 * `through`. Null when the mirror cannot show it: a day is missing, a file is not its digest, or it does not start at
 * the first seal.
 */
export function mirrorProofDays(ticker: string, through: string, dir = path.join(ROOT, "daily-proofs")): ProofDays | null {
  const days = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).filter((d) => d <= through).sort() : [];
  if (days.at(-1) !== through) return null;
  const out = new Map<string, string>();
  for (const [i, day] of days.entries()) {
    const file = safe(() => JSON.parse(readFileSync(path.join(dir, `${day}.json`), "utf8")) as Obj);
    if (typeof file?.canonical_json !== "string" || sha256Hex(file.canonical_json) !== file.digest_sha256) return null;
    const seal = rowsOf(file.canonical_json);
    const next = i ? new Date(Date.parse(`${days[i - 1]}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : day;
    if (seal.day !== day || day !== next || (i === 0 && seal.since !== null)) return null;
    for (const r of seal.rows) if (sealedAs(r.ticker) === ticker && !out.has(r.period)) out.set(r.period, day);
  }
  return out;
}

/** The digest of every seal mirrored in daily-proofs/, by day. A file whose text is not its digest holds "". */
export function mirrorDigests(dir = path.join(ROOT, "daily-proofs")): ReadonlyMap<string, string> {
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort() : [];
  return new Map(files.map((f) => {
    const seal = safe(() => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as Obj);
    const good = typeof seal?.canonical_json === "string" && sha256Hex(seal.canonical_json) === seal.digest_sha256;
    return [f.slice(0, 10), good ? String(seal.digest_sha256) : ""];
  }));
}

type Add = (id: string, status: Check["status"], detail: string) => void;
type Test = (id: string, ok: boolean, yes: string, no: string) => void;

/** The required checks that did not pass, each with why. One that was never made, or is no check at all, did not pass. */
export const unmet = (checks: readonly Check[], require: readonly string[] = []): string[] =>
  [...new Set(require)].flatMap((id) => {
    const named = checks.filter((c) => c.id === id);
    return named.length && named.every((c) => c.status === "pass") ? [] : [`${id} (${named.find((c) => c.status !== "pass")?.detail ?? "no such check was run"})`];
  });

/** Every check that needs no network. Never throws, whatever the receipt holds. */
export function verifyReceipt(input: unknown, opts: ReceiptOptions = {}): Verdict {
  const v = checkReceipt(input, opts);
  return { ...v, ok: v.ok && !unmet(v.checks, opts.require).length };
}

function checkReceipt(input: unknown, opts: ReceiptOptions): Verdict {
  const checks: Check[] = [];
  const add: Add = (id, status, detail) => void checks.push({ id, status, detail });
  const test: Test = (id, ok, yes, no) => add(id, ok ? "pass" : "fail", ok ? yes : no);

  const bad = shapeProblem(input);
  test("shape", !bad, "every part of the receipt is there", `${bad} is missing or malformed`);
  if (!bad) {
    const r = input as Receipt;
    if (r.kind === "print") checkPrint(r, opts, add, test);
    else {
      if (r.kind === "forecast") checkForecast(r, opts, add, test);
      else checkFactory(r, opts, add, test);
      // Neither kind signs a source read, and a forecast signs no run root or recount query: each would be an unsigned claim.
      const claims = r.source.reads.length > 0 || (r.kind === "forecast" && (r.source.run_root !== null || r.source.recount !== null));
      test("sources_match", !claims, "the receipt claims no source its record does not sign", "the receipt claims a source its record does not sign");
      if (r.vintage.first_recorded) add("first_recorded", "fail", "only a print has a number first recorded in a seal");
      if (r.vintage.first_published) add("first_published", "fail", "only a print has a number as first published");
      test("vintage", r.vintage.status === (r.kind === "forecast" ? "forecast" : "counted") && r.vintage.corrects === null && r.vintage.finalizes === null, `status ${r.vintage.status}`, "the status is not one this kind of receipt has");
    }
    // An anchor of another kind dates nothing here, so it would be a part nobody signed.
    const dated = r.kind === "print" || (r.kind === "forecast" && r.anchors.seal?.forecasts !== undefined);
    if ((r.anchors.seal && !dated) || (r.anchors.factory_close && r.kind !== "factory_count")) add("foreign_anchor", "fail", "the receipt carries a timestamp that does not hold this kind of number");
    if (opts.ruleHash) test("rule_hash", opts.ruleHash === r.rule.hash, "the rule hash is the one you gave", "the rule hash is not the one you gave");
    else add("rule_hash", "skip", "no rule hash was given to compare");
  }
  return { ok: checks.every((c) => c.status !== "fail") && checks.some((c) => c.id === "signature" && c.status === "pass"), anchored: false, checks };
}

/** A forecast is signed by the publisher's two keys, as a report is, under its own prefix. */
function checkForecast(r: ForecastReceipt, opts: ReceiptOptions, add: Add, test: Test) {
  const { receipt: f, hash, signature: sig, signature_pq: pq } = r.proof.virgil;
  const hashOk = safe(() => canonicalHash(f) === hash) === true;
  test("report_hash", hashOk, "the forecast hashes to its stated SHA-256", "the forecast does not hash to its stated SHA-256");
  const pqOk = !pq ? null : safe(() => {
    const key = b64decode(pq.public_key);
    return pq.scheme === PQ_SCHEME && PQ_PUBLISHER_FINGERPRINTS.includes(pqFingerprint(key)) && pqVerify(b64decode(pq.signature), signingMessage(hash, FORECAST_PREFIX), key);
  }) === true;
  // A post-quantum signature that is there must be valid, as on a report.
  const signed = hashOk && f.publisher === SOLANA_PUBLISHER && sig.by === SOLANA_PUBLISHER && verifySigned(hash, sig, FORECAST_PREFIX) && pqOk !== false;
  test("signature", signed, "the Tickerz publisher key signed the forecast (Ed25519)", "the forecast is not signed by the Tickerz publisher keys");
  add("pq_signature", signed && pqOk ? "pass" : "skip", signed && pqOk ? "the publisher's ML-DSA-65 key signed it too" : "no ML-DSA-65 signature was checked");
  const v = r.vintage;
  const same = f.ticker === r.subject.ticker && f.period === r.subject.period && f.period_kind === r.subject.cadence &&
    f.output.p50 === r.value.scaled && f.output.decimals === r.value.decimals && f.inputs.rule?.hash === r.rule.hash && f.inputs.rule?.version === r.rule.version &&
    v.status === "forecast" && v.first_recorded === null && v.first_published === null && v.revisions === 0 && v.corrects === null && v.finalizes === null;
  test("fields_match", same, "the median, period and rule are the signed ones; the unit is not part of what was signed", "a field is not what the signed forecast says");
  const seal = r.anchors.seal;
  if (seal?.forecasts === undefined) return add("anchor", "skip", "no daily seal on this receipt, so nothing here dates the forecast");
  const { digestOk } = checkSeal(seal, opts, add, test);
  const text = rowsOf(seal.canonical_json);
  const held = digestOk && seal.day === text.day && holdsForecast(seal, f);
  test("forecast_sealed", held, "the file this seal stamps holds this forecast", "the seal does not stamp a file that holds this forecast");
  const first = opts.proofDays?.get(r.subject.period);
  const known = text.rows.some((x) => sealedAs(x.ticker) === r.subject.ticker.toUpperCase() && x.period === r.subject.period) || (first !== undefined && first <= seal.day);
  if (!held) add("before_number", "skip", "no seal here holds the forecast, so nothing dates it");
  else if (!known && !opts.proofDays) add("before_number", "skip", "the seals up to this one were not read, so one of them may hold the number");
  else test("before_number", !known, "no seal up to this one holds the number, so Tickerz recorded the forecast first", "a seal up to this one already holds the number");
  checkStamp(seal.digest_sha256, seal.ots_proof_base64, seal.bitcoin_height, add);
}

/** The entries of a seal's exact text that name the forecasts file: one, or none for a seal from before Dec 29 2026. */
export function forecastStamps(canonical: string): { sha256?: unknown; bytes?: unknown }[] {
  const doc = safe(() => JSON.parse(canonical) as unknown);
  return isObj(doc) && Array.isArray(doc.files) ? doc.files.filter((x): x is Obj => isObj(x) && x.name === FORECASTS_FILE) : [];
}

/** Whether a seal stamps this exact text, once, and the text gives this forecast, once: its range, readings, rule, model and time. */
function fileHolds(canonical: string, text: string, f: SignedForecast["receipt"]): boolean {
  const stamps = forecastStamps(canonical);
  if (stamps.length !== 1 || stamps[0].sha256 !== sha256Hex(text) || stamps[0].bytes !== Buffer.byteLength(text)) return false;
  const file = JSON.parse(text) as Obj;
  // Every entry names its index, and there is one text per set of forecasts: anything JSON.parse forgives (a key twice, a space) is another text.
  if (file.schema !== FORECASTS_SCHEMA || !Array.isArray(file.forecasts) || !file.forecasts.every((x) => isObj(x) && typeof x.ticker === "string") || canonicalJson(file) !== text) return false;
  const mine = file.forecasts.filter((x): x is Obj => isObj(x) && x.ticker === f.ticker);
  const { ticker, period, period_kind, inputs, output } = f;
  return mine.length === 1 && sameJson(mine[0], { ticker, period, period_kind, inputs, output }) &&
    file.model === f.model && file.model_version === f.model_version && file.made_at === f.made_at;
}

/** Whether a seal with its forecasts file holds this forecast. */
export const holdsForecast = (seal: NonNullable<Receipt["anchors"]["seal"]>, f: SignedForecast["receipt"]): boolean =>
  safe(() => fileHolds(seal.canonical_json, seal.forecasts ?? "", f)) === true;

/** A seal's digest, and whether it is the one mirrored in daily-proofs/. A seal carries no signature, so its digest alone does not show Tickerz made it. */
function checkSeal(seal: NonNullable<Receipt["anchors"]["seal"]>, opts: ReceiptOptions, add: Add, test: Test): { digestOk: boolean; unmirrored: boolean } {
  const digestOk = HEX64.test(seal.digest_sha256) && sha256Hex(seal.canonical_json) === seal.digest_sha256;
  test("seal_digest", digestOk, "the seal hashes to its digest", "the seal does not hash to its digest");
  if (!opts.sealDigests) return { digestOk, unmirrored: false };
  const text = rowsOf(seal.canonical_json);
  const day = typeof text.day === "string" && isCalendarDay(text.day) ? text.day : "";
  const newest = [...opts.sealDigests.keys()].at(-1) ?? "";
  // Only a day between the mirror's newest and today can be a real seal this copy does not hold yet.
  const unmirrored = seal.day === day && day > newest && day <= new Date().toISOString().slice(0, 10);
  if (unmirrored) add("seal_mirrored", "skip", "this copy of the repo has no seal that new, so nothing here shows Tickerz made it: pull the newest and check again");
  else test("seal_mirrored", seal.day === day && opts.sealDigests.get(day) === seal.digest_sha256, "the seal is the one in daily-proofs/", "the seal is not the one in daily-proofs/ for its day");
  return { digestOk, unmirrored };
}

/** A factory count is one leaf of a signed daily close: the leaf folds into the close's root, and the close is signed and stamped. */
function checkFactory(r: FactoryReceipt, opts: ReceiptOptions, add: Add, test: Test) {
  const { canonical, pq, leaf, proof } = r.proof.factory;
  const close = safe(() => JSON.parse(canonical) as unknown);
  const doc = isObj(close) ? close : {};
  const root = safe(() => proof.reduce((h, s) => sha256Hex(s.side === "right" ? h + s.sibling : s.sibling + h), canonicalHash(leaf)));
  test("leaf_in_root", root !== null && root === doc.series_root, "the count is in the signed close, by its inclusion proof", "the count is not in the signed close");
  const signed = safe(() => {
    if (!pq || pq.alg !== "ML-DSA-65" || pq.context !== CLOSE_CONTEXT || pq.message_sha256 !== sha256Hex(canonical)) return false;
    if (typeof pq.public_key !== "string" || typeof pq.signature !== "string") return false;
    const key = Buffer.from(pq.public_key, "base64");
    const pin = opts.closeKey ?? CLOSE_KEY;
    return HEX64.test(pin) && pqFingerprint(key) === pin && pq.public_key_sha256 === pin &&
      ml_dsa65.verify(Buffer.from(pq.signature, "base64"), Buffer.from(canonical, "utf8"), key, { context: Buffer.from(CLOSE_CONTEXT) });
  }) === true;
  test("signature", signed, "the Tickerz company key signed the close (ML-DSA-65)", "the close is not signed by the Tickerz company key");
  const v = r.vintage;
  const same = (leaf.code ?? leaf.id) === r.subject.ticker && leaf.period === r.subject.period && r.subject.cadence === "day" &&
    typeof leaf.value === "number" && String(leaf.value) === r.value.scaled && r.value.decimals === 0 && r.value.unit === "rows" && leaf.rule_sha256 === r.rule.hash && r.rule.version === 1 &&
    v.status === "counted" && v.revisions === 0 && v.corrects === null && v.finalizes === null;
  test("fields_match", same, "the count, day and rule are the signed ones", "a field is not what the signed close says");
  test("recount", isText(leaf.recount) && r.source.recount === leaf.recount, "the query to count it again is the signed one", "the query to count it again is not the signed one");
  const run = isObj(doc.run) && typeof doc.run.root === "string" ? doc.run.root : null;
  if (run === null && r.source.run_root === null) add("run_root", "skip", "the close names no crawl run");
  else test("run_root", r.source.run_root === run, "the crawl run is the signed one", "the crawl run is not the signed one");
  const stamp = r.anchors.factory_close;
  if (!stamp) add("anchor", "skip", "no timestamp of the close on this receipt");
  else {
    test("seal_digest", sha256Hex(canonical) === stamp.digest_sha256, "the timestamped digest is the signed close's", "the timestamped digest is not the signed close's");
    checkStamp(stamp.digest_sha256, stamp.opentimestamps, stamp.bitcoin_height, add);
  }
}

function checkPrint(r: PrintReceipt, opts: ReceiptOptions, add: Add, test: Test) {
  const { vintage: vin } = r;

  // The signed report.
  const env = r.proof.envelope;
  const rep = env.report;
  const hashOk = safe(() => reportHash(rep) === env.hash) === true;
  test("report_hash", hashOk, "the report hashes to its stated SHA-256", "the report does not hash to its stated SHA-256");
  const sig = hashOk ? verifyEnvelope(env, { cosigners: opts.cosigners }) : { ok: false, reason: "hash_mismatch", cosigned: [], pq: undefined };
  test("signature", sig.ok, "the Tickerz publisher key signed the report (Ed25519)", `refused: ${sig.reason}`);
  add("pq_signature", sig.pq === "verified" ? "pass" : "skip", sig.pq === "verified" ? "the publisher's ML-DSA-65 key signed it too" : "no ML-DSA-65 signature was checked");
  // A co-signature is over the provisional report's hash, which a final report names in `finalizes`. Written again from
  // this report, the provisional one has to have that hash, or the recount signed another number.
  const tied = sig.ok && safe(() => recountIsOf(env)) === true;
  if (sig.ok && env.cosignatures.some((c) => !verifySigned(rep.finalizes ?? env.hash, c, COSIGN_PREFIX))) add("cosignatures", "fail", "a co-signature on the report is not valid");
  else if (sig.ok && env.final_cosignature !== undefined && !(rep.status === "final" && verifySigned(env.hash, env.final_cosignature, COSIGN_PREFIX))) add("cosignatures", "fail", "the recount signature on the final report is not valid");
  else if (sig.ok && !tied && env.provisional_at !== undefined) add("cosignatures", "fail", "the recount signature does not match this number");
  else if (sig.ok && !tied && env.cosignatures.length) add("cosignatures", "skip", "no provisional_at, so the recount signature was not checked");
  else add("cosignatures", sig.cosigned.length ? "pass" : "skip", sig.cosigned.length ? `co-signed by the public recount key ${sig.cosigned.join(", ")}` : "no valid co-signature by a known recount key");

  // The receipt's own fields are claims until they equal the signed report's.
  const same = rep.ticker === r.subject.ticker && rep.period === r.subject.period && rep.cadence === r.subject.cadence &&
    rep.value === r.value.scaled && rep.decimals === r.value.decimals && rep.unit === r.value.unit &&
    rep.rule?.hash === r.rule.hash && rep.rule?.version === r.rule.version &&
    rep.status === vin.status && rep.corrects === vin.corrects && rep.finalizes === vin.finalizes;
  test("fields_match", same, "the number, unit, period, rule and status are the signed ones", "a field is not what the signed report says");
  // A report signs no run root and no recount query, so either one would be an unsigned claim.
  test("sources_match", sameJson(rep.sources, r.source.reads) && r.source.run_root === null && r.source.recount === null, "the source reads and their hashes are the signed ones", "the source reads are not the signed ones, or the receipt adds a claim nobody signed");
  if (r.source.tls === undefined) add("source_tls", "skip", "no TLS proof of the source on this receipt");
  else {
    const no = same ? tlsProblem(r, opts.tlsDir ?? path.join(ROOT, "tls-proofs")) : "a field is not the signed report's, so the TLS proof is not compared";
    if (no === STALE) add("source_tls", "skip", no);
    else test("source_tls", !no, "the TLS proof is the one this repo's notary made for this number", no ?? "");
  }
  if (hashOk) add("snapshots", "skip", "the raw source responses are not in the receipt, only their hashes");

  // The daily seal.
  const seal = r.anchors.seal;
  const fr = vin.first_recorded;
  let recorded = false;
  let unmirrored = false;
  const testRecorded = (ok: boolean, no: string) => {
    recorded = ok;
    if (ok && unmirrored) add("first_recorded", "skip", "the number first recorded is the one in this seal, but nothing here shows Tickerz made the seal");
    else test("first_recorded", ok, "the number first recorded is the one in this seal, not revised by then", no);
  };
  if (!seal) {
    add("anchor", "skip", "no daily seal on this receipt");
    if (fr) testRecorded(false, "the receipt says a number was first recorded but holds no seal to show it");
  } else {
    const mirrored = checkSeal(seal, opts, add, test);
    const { digestOk } = mirrored;
    unmirrored = mirrored.unmirrored;
    const text = rowsOf(seal.canonical_json);
    const row = text.rows.find((x) => sealedAs(x.ticker) === r.subject.ticker.toUpperCase() && x.period === r.subject.period);
    if (digestOk && seal.day !== text.day) add("seal_entry", "fail", "the seal is for another day than its own text says");
    else if (!digestOk || !row) add("seal_entry", "fail", digestOk ? "the seal has no row for this index and period" : "the seal is not its digest, so its rows show nothing");
    else {
      if (typeof row.value === "number" && same) {
        // The seal holds the full level, the report the level rounded to the rule's decimals.
        const level = row.value;
        const equal = safe(() => scaled(level, r.value.decimals)) === r.value.scaled;
        add("seal_entry", equal ? "pass" : "skip", equal ? "the seal holds this number" : "the seal holds another number for this period; nothing here shows who changed it");
        if (fr) testRecorded(fr.seal_day === text.day && seal.day === text.day && fr.seal_digest_sha256 === seal.digest_sha256 && fr.value === level && row.revisions === 0, "the number first recorded is not the seal's, or the seal says it was revised");
      } else {
        add("seal_entry", "skip", "no value to compare with the seal's row");
        if (fr) testRecorded(false, "the number first recorded cannot be compared with the seal");
      }
      test("revisions", row.revisions === vin.revisions, "the number of revisions is the seal's", "the number of revisions is not the seal's");
    }
    checkStamp(seal.digest_sha256, seal.ots_proof_base64, seal.bitcoin_height, add);
  }

  // The number as first published: the one first recorded, for a period recorded as it came out.
  const fp = vin.first_published;
  if (fp) {
    const def = INDICES.find((d) => d.ticker === r.subject.ticker);
    const days = opts.proofDays;
    if (!recorded || !sameJson(fp, fr)) add("first_published", "fail", "the number as first published is not the number first recorded");
    else if (!days || !def) add("first_published", "skip", "the seals before this one were not read, so nothing shows the period was recorded as it came out");
    else test("first_published", days.get(r.subject.period) === fp.seal_day && firstIn(def, days, null)(r.subject.period, fp.seal_day, false), "by every seal up to this one, the period was recorded as it came out", "by the earlier seals, the period was loaded as history or recorded late");
  }

  const chain = (vin.status === "corrected" ? HEX64.test(vin.corrects ?? "") : vin.corrects === null) && (vin.status === "final" ? HEX64.test(vin.finalizes ?? "") : vin.finalizes === null);
  test("vintage", chain && vin.status !== "forecast" && vin.status !== "counted", `status ${vin.status} agrees with its report hashes`, "the status and the report it finalizes or corrects do not agree");
}

/** The proof must start from the digest and name the block the receipt names. The block itself is read by confirmReceipt. */
function checkStamp(digest: string, base64: string | null, height: number | null, add: Add) {
  const say = (s: Check["status"], d: string) => add("bitcoin_stamp", s, d);
  if (!base64) return say("skip", "no OpenTimestamps proof on this receipt");
  const file = safe(() => readOts(base64));
  if (!file) return say("fail", "the OpenTimestamps proof cannot be read");
  if (Buffer.from(file.timestamp.msg).toString("hex") !== digest) return say("fail", "the OpenTimestamps proof is for another digest");
  const blocks = [...blocksNamed(file.timestamp)].sort((a, b) => a - b);
  if (height !== null && !blocks.includes(height)) return say("fail", `the receipt names Bitcoin block ${height} and the proof does not`);
  if (blocks.length) return say("skip", `the proof names Bitcoin block ${blocks.join(" and ")}, which was not read`);
  say("skip", pendingCalendars(file.timestamp).length ? "the proof waits for a Bitcoin block" : "the proof names no Bitcoin block");
}

const STALE = "this copy of the repo has no TLS proof for that period: pull the newest and check again";
/** Why a TLS proof is refused, STALE when it cannot be compared, or null. This repo made the proof, so it must be the file in tls-proofs/ and hold the receipt's number. */
function tlsProblem(r: PrintReceipt, dir: string): string | null {
  const { ticker, period } = r.subject;
  const name = `${ticker}/${period}.json`;
  if (!/^[A-Z0-9]+\/\d{4}-\d{2}-\d{2}\.json$/.test(name) || !existsSync(path.join(dir, ticker))) return `this repo's notary makes no TLS proof for $${ticker}`;
  if (!existsSync(path.join(dir, name))) return STALE;
  const mine = safe(() => JSON.parse(readFileSync(path.join(dir, name), "utf8")) as { statement: { value: string } });
  if (!mine || !sameJson(mine, r.source.tls)) return `the TLS proof is not the one in tls-proofs/${name}`;
  const m = /^(-?\d+)(?:\.(\d+))?$/.exec(mine.statement.value);
  const places = (m?.[2] ?? "").replace(/0+$/, "");
  const d = r.value.decimals;
  if (!m || places.length > d || BigInt(`${m[1]}${places.padEnd(d, "0")}`) !== BigInt(r.value.scaled)) return `the source sent ${mine.statement.value}, not this number`;
  return null;
}

/** verifyReceipt, then the one online step: each Bitcoin block the proof names is read from a public explorer and its Merkle root compared. */
export async function confirmReceipt(input: unknown, opts: ReceiptOptions = {}, ots: OtsOptions = {}): Promise<Verdict> {
  const v = await checkBlock(input, opts, ots), met = !unmet(v.checks, opts.require).length;
  return { ...v, ok: v.ok && met, anchored: v.anchored && met };
}

async function checkBlock(input: unknown, opts: ReceiptOptions, ots: OtsOptions): Promise<Verdict> {
  const v = checkReceipt(input, opts);
  const stamp = v.checks.find((c) => c.id === "bitcoin_stamp");
  if (!stamp || stamp.status === "fail") return v;
  const { kind, anchors } = input as Receipt;
  const base64 = kind === "factory_count" ? anchors.factory_close?.opentimestamps : anchors.seal?.ots_proof_base64;
  if (!base64) return v;
  try {
    const at = await bitcoinBlockTime(readOts(base64), ots);
    if (at == null) return v;
    stamp.status = "pass";
    stamp.detail = `a Bitcoin block timed ${new Date(at * 1000).toISOString()} holds the digest`;
  } catch (e) {
    // Only a block that was read can refuse the proof. An explorer that does not answer shows nothing either way.
    const reason = e instanceof Error ? e.message : "no answer";
    const refused = reason === "ots_merkle_root_mismatch";
    stamp.status = refused ? "fail" : "skip";
    stamp.detail = refused ? "the Bitcoin block does not hold the digest" : `the Bitcoin block could not be read (${reason})`;
  }
  const pass = (id: string) => v.checks.some((c) => c.id === id && c.status === "pass");
  const ok = v.ok && stamp.status !== "fail";
  return { ok, checks: v.checks, anchored: ok && pass("bitcoin_stamp") && pass("seal_digest") && pass({ print: "seal_entry", forecast: "forecast_sealed", factory_count: "leaf_in_root" }[kind]) };
}
