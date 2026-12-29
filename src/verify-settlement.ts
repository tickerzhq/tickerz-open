import { checkReport, reportHash, verifyEnvelope, type ReportEnvelope } from "../oracle/src/lib/oracle/report";
import { periodStartOf } from "../oracle/src/lib/oracle/solanaFeed";

export type SettlementRequest = { ticker: string; period: string; above: string; rule: string };
export type SettlementTrust = {
  publisher: string;
  cosigners: readonly string[];
  /** Milliseconds since the Unix epoch, from the verifier's clock. */
  now: number;
  /** The entry for the expected ticker from the independently obtained signer document. */
  rule: { hash: string; version: number; rights: string; settleable: boolean };
  pqFingerprints?: readonly string[];
  weekEndsUtc?: number;
  cadence?: string;
  decimals?: number;
  unit?: string;
};

function record(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("missing_evidence");
  return v as Record<string, unknown>;
}

function envelope(v: unknown, trust: SettlementTrust, provisional?: ReportEnvelope) {
  // The time comes from the provisional report in the same evidence, never from the envelope's own unsigned field.
  const env = { ...record(v), ...(provisional ? { provisional_at: provisional.report.published_at } : {}) } as ReportEnvelope;
  if (!env.report || !env.signature || !Array.isArray(env.cosignatures)) throw new Error("bad_envelope");
  checkReport(env.report);
  const verified = verifyEnvelope(env, trust);
  if (!verified.ok) throw new Error(verified.reason);
  // The recount signs the provisional hash. The final envelope carries that signature.
  if (provisional && !verified.cosigned.some(key => key !== trust.publisher)) throw new Error("no_independent_recount");
  return env;
}

function threshold(above: string, decimals: number): bigint {
  if (typeof above !== "string" || !/^-?(?:0|[1-9]\d{0,18})(?:\.\d{1,12})?$/.test(above)) throw new Error("bad_threshold");
  const [whole, fraction = ""] = above.split(".");
  if (fraction.length > decimals) throw new Error("bad_precision");
  const scaled = BigInt(whole + fraction.padEnd(decimals, "0"));
  if (BigInt.asIntN(64, scaled) !== scaled) throw new Error("threshold_out_of_range");
  return scaled;
}

function timestamp(iso: string) {
  const time = Date.parse(iso);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== iso.replace(/(\d\d:\d\d:\d\d)Z$/, "$1.000Z")) {
    throw new Error("bad_timestamp");
  }
  return time;
}

/** Verify a saved /build response against the caller's pinned terms. This proves the
 * enclosed reports and arithmetic. Offline evidence cannot reveal a later hold or correction. */
export function verifySettlement(payload: unknown, expected: SettlementRequest, trust: SettlementTrust): "yes" | "no" {
  const { ticker, period, rule, above } = expected;
  if (!trust.publisher || !Array.isArray(trust.cosigners) || !Number.isSafeInteger(trust.now) ||
      trust.rule.settleable !== true || trust.rule.rights !== "clean" || trust.rule.hash !== rule ||
      !Number.isSafeInteger(trust.rule.version) || trust.rule.version < 1) throw new Error("untrusted_rule");

  const kit = record(payload);
  const active = record(kit.rule);
  const terms = record(kit.settlement);
  const decision = record(kit.decision);
  if (kit.schema !== "tickerz-use/1" || kit.ticker !== ticker || kit.recounted_in_public !== true ||
      record(kit.rights).status !== "clean" || active.hash !== rule ||
      active.version !== trust.rule.version || (active.grade !== "reference" && active.grade !== "candidate") ||
      terms.eligible !== true || terms.preview != null || terms.change_announced_for != null ||
      !Array.isArray(terms.blockers) || terms.blockers.length ||
      terms.operator !== ">" || terms.tie !== "no" || decision.state !== "resolved") throw new Error("unresolved");
  const request = record(decision.request);
  if (request.rule !== rule || request.period !== period || request.above !== above) throw new Error("question_mismatch");

  const evidence = record(decision.evidence);
  const first = envelope(evidence.provisional, trust);
  const final = envelope(evidence.final, trust, first);
  const r = final.report;
  if (first.report.status !== "provisional" || r.status !== "final" || r.finalizes !== first.hash ||
      reportHash({ ...first.report, status: "final", finalizes: first.hash, published_at: r.published_at }) !== final.hash) {
    throw new Error("changed_report");
  }
  if (r.kind !== "index" || r.ticker !== ticker || r.period !== period || r.rule.hash !== rule ||
      r.rule.version !== trust.rule.version || r.settleable !== true || typeof r.value !== "string" ||
      (r.agreement !== "official" && r.agreement !== "two_providers") || r.sources.some(s => s.value !== r.value) ||
      !r.unit || r.unit !== kit.unit || r.decimals !== kit.decimals || r.cadence !== kit.period_kind ||
      (trust.cadence !== undefined && trust.cadence !== r.cadence) ||
      (trust.decimals !== undefined && trust.decimals !== r.decimals) ||
      (trust.unit !== undefined && trust.unit !== r.unit)) throw new Error("report_mismatch");

  const day = new Date(period + "T00:00:00Z");
  const weekEnd = trust.weekEndsUtc ?? 6;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(period) || !Number.isFinite(+day) || day.toISOString().slice(0, 10) !== period ||
      r.cadence === "hour" || (r.cadence === "month" && day.getUTCDate() !== 1) ||
      (r.cadence === "week" && (day.getUTCDay() !== weekEnd || kit.week_ends_utc !== weekEnd)) ||
      r.period_start !== periodStartOf(period, r.cadence)) throw new Error("bad_period");
  // The current day, week and month rules all require 24 hours for challenges.
  const end = r.cadence === "month" ? day.setUTCMonth(day.getUTCMonth() + 1) : day.setUTCDate(day.getUTCDate() + 1);
  const initial = timestamp(first.report.published_at);
  const published = timestamp(r.published_at);
  if (initial < end || published - initial < 86_400_000 || published > trust.now) throw new Error("invalid_window");

  const result = BigInt(r.value) > threshold(above, r.decimals) ? "yes" : "no";
  if (decision.report_hash !== final.hash || decision.finalizes !== first.hash || decision.published_at !== r.published_at ||
      decision.value_scaled !== r.value || decision.decimals !== r.decimals || decision.result !== result) {
    throw new Error("decision_mismatch");
  }
  return result;
}
