import type { OperationId } from "./client.js";

/** A successful HTTP response that does not match the requested resource. */
export class ResponseValidationError extends Error {
  constructor(readonly operation: OperationId, readonly path: string) {
    super(`${operation}: invalid response at ${path}`);
    this.name = "ResponseValidationError";
  }
}

/** Old names an index still answers to (indexBySlug). */
export const aliases = new Map([["PREDICT", "YESNO"], ["ONLYFANS", "GOON"], ["PORNTRAFFIC", "GOON"]]);
type Test = (value: unknown, path: string) => boolean;
const text: Test = v => typeof v === "string" && v.trim() !== "";
const numeric: Test = v => Number.isFinite(v);
const integer: Test = v => Number.isSafeInteger(v) && Number(v) >= 0;
const hash: Test = v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nullable = (test: Test): Test => (v, p) => v === null || test(v, p);
const optional = (test: Test): Test => (v, p) => v === undefined || test(v, p);
const oneOf = (...choices: string[]): Test => v => typeof v === "string" && choices.includes(v);
const scaled: Test = v => typeof v === "string" && /^-?\d{1,19}$/.test(v)
  && BigInt.asIntN(64, BigInt(v)) === BigInt(v);

// Validate only the fields consumed by the index client and print receipt.
// Keep additive fields intact. A new receipt version needs its own review.
export function validateResponse(op: "getIndex" | "getIndexReceipt", body: unknown, ticker: string, period?: unknown): void {
  const requireField = (valid: boolean, path: string) => {
    if (!valid) throw new ResponseValidationError(op, path || "$");
  };
  const fields = (shape: Record<string, Test>): Test => (v, path) => {
    if (!object(v)) return false;
    for (const [key, test] of Object.entries(shape)) {
      const child = path ? path + "." + key : key;
      requireField(test(v[key], child), child);
    }
    return true;
  };
  const list = (test: Test): Test => (v, path) => Array.isArray(v) && v.every((x, i) => {
    const child = path + "[" + i + "]";
    requireField(test(x, child), child);
    return true;
  });
  const requested = ticker.replace(/^\$/, "").toUpperCase();
  const symbol: Test = v => typeof v === "string" && v !== "" && v.toUpperCase() === (aliases.get(requested) ?? requested);
  if (op === "getIndex") {
    const point = { period: text, value: nullable(numeric) };
    const index = fields({
      ticker: symbol, name: text, period: optional(text), unit: optional(text), url: optional(text),
      latest_complete: optional(nullable(fields(point))), first_print: optional(nullable(fields(point))),
      days: optional(list(fields({ ...point, provisional: optional(v => typeof v === "boolean"), settlement_value: optional(nullable(numeric)) }))),
      engine: optional(nullable(fields({ next: optional(nullable(fields({ period: text, p10: numeric, p50: numeric, p90: numeric }))) }))),
    });
    requireField(index(body, ""), "");
    return;
  }

  const recorded = nullable(fields({ seal_day: text, seal_digest_sha256: hash, value: numeric }));
  const signature = fields({ by: text, signature: text });
  const read = fields({ provider: text, value: scaled, snapshot_sha256: hash, fetched_at: text });
  const seal = fields({ day: text, digest_sha256: hash, canonical_json: text,
    ots_proof_base64: nullable(text), bitcoin_height: nullable(integer) });
  const signedReport = fields({
    schema: oneOf("tickerz-report/1"), kind: oneOf("index", "launch"), sources: list(read),
    period_start: v => Number.isSafeInteger(v), settleable: v => typeof v === "boolean",
    agreement: oneOf("two_providers", "official", "record"), published_at: text, publisher: text,
  });
  const print = fields({
    schema: oneOf("tickerz-receipt/1", "tickerz-receipt/2"), kind: oneOf("print"),
    subject: fields({ ticker: symbol, period: (v, p) => text(v, p) && (period == null || v === period), cadence: oneOf("hour","day","week","month") }),
    value: fields({ scaled, decimals: (v, p) => integer(v, p) && Number(v) <= 12, unit: text }),
    rule: fields({ version: integer, hash }),
    vintage: fields({ status: oneOf("provisional","final","corrected"), first_published: recorded,
      revisions: integer, corrects: nullable(hash), finalizes: nullable(hash) }),
    source: fields({ reads: list(read), run_root: nullable(hash), recount: nullable(text) }),
    proof: fields({ envelope: fields({ report: signedReport, hash, signature, cosignatures: list(signature) }) }),
    anchors: fields({ seal: nullable(seal), factory_close: nullable(object) }),
  });
  const response = fields({
    receipt: print,
    checked: fields({ ok: v => typeof v === "boolean", anchored: v => typeof v === "boolean", checks: list(fields({
      id: text, status: oneOf("pass", "skip", "fail"), detail: text,
    })) }),
    sealed: nullable(fields({ day: text, ots_url: nullable(text) })),
    record: nullable(fields({ first_published: nullable(numeric), now: nullable(numeric), revised_on: nullable(text) })),
    verify: object,
  });
  requireField(response(body, ""), "");

  // Cross-check the display fields against the report. This does not authenticate signatures.
  type Row = Record<string, unknown>;
  const receipt = (body as Row).receipt as Row;
  const vintage = receipt.vintage as Row;
  if (receipt.schema === "tickerz-receipt/2") {
    const key = "receipt.vintage.first_recorded";
    requireField(recorded(vintage.first_recorded, key), key);
  }
  for (const [field, status] of [["corrects", "corrected"], ["finalizes", "final"]]) {
    requireField((vintage[field] !== null) === (vintage.status === status), "receipt.vintage." + field);
  }
  const report = ((receipt.proof as Row).envelope as Row).report as Row;
  const reads = (receipt.source as Row).reads as Row[];
  const sources = report.sources as Row[];
  requireField(reads.length === sources.length, "receipt.source.reads");
  reads.forEach((read, i) => {
    for (const key of ["provider", "value", "snapshot_sha256", "fetched_at"]) {
      requireField(read[key] === sources[i][key], `receipt.source.reads[${i}].${key}`);
    }
  });
  const value = receipt.value as Row;
  const subject = receipt.subject as Row;
  const expected: Row = {
    ticker: subject.ticker, period: subject.period, cadence: subject.cadence,
    value: value.scaled, decimals: value.decimals, unit: value.unit, status: vintage.status,
    corrects: vintage.corrects, finalizes: vintage.finalizes };
  for (const [k, v] of Object.entries(expected)) requireField(report[k] === v, "receipt.proof.envelope.report." + k);
  for (const k of ["version","hash"]) {
    requireField(object(report.rule) && report.rule[k] === (receipt.rule as Row)[k], "receipt.proof.envelope.report.rule." + k);
  }
}
