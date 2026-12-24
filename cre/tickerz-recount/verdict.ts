/*
 * One node's whole decision, as a pure function: the signed report's text, the publisher's file, and what the market
 * pinned, in; a value or a named refusal, out. Nothing here reads the network or the clock.
 *
 * It never throws and never settles a disagreement. Every field is a string, so the nodes can compare the whole
 * answer byte for byte, and no field may hold anything that differs between two honest nodes (a time of day, a
 * status code, an error text).
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { canonicalJson, signatureValid, type Envelope } from "../tickerz-receipt/receipt";
import { periodOver, type Series } from "./series";

/** Every refusal, in the order a verdict lists them. The first that applies is `reason`; `also` holds the rest. */
export const REASONS = {
  not_pinned: "this workflow does not count that ticker, or the period is not a real one for it",
  report_unavailable: "Tickerz did not answer with a readable signed report",
  bad_signature: "the report's hash or signature does not hold under the pinned key",
  wrong_period: "the report is for another ticker or period",
  wrong_rule: "the report was made under another rule than the pinned one, or than the one counted here",
  source_unavailable: "the publisher did not answer with a file this counter can read",
  period_not_in_source: "the publisher's file has no closed count for this period",
  source_differs_from_report: "the publisher's file counts to another number now than the signed report says",
  still_provisional: "the report is not final yet",
  not_settleable: "the rule is not cleared for settling",
  not_cosigned: "no pinned recount key signed the report",
  cosign_unmatched: "the provisional report behind the co-signature could not be read, or it is not this report",
  rule_restated: "the counter here restates the rule in its own words, so its count is shown but not settled on",
  nodes_disagree: "too few nodes came back with the same answer",
} as const;
export type Reason = keyof typeof REASONS;

export type Verdict = {
  safe: "yes" | "no";
  ticker: string;
  period: string;
  /** Empty unless safe is yes. */
  value: string;
  decimals: string;
  unit: string;
  /** What the signed report says and what this node counted. Both are kept when they differ. */
  reported: string;
  recounted: string;
  reason: Reason | "";
  also: string;
  ruleHash: string;
  countRule: string;
  reportHash: string;
  reportStatus: string;
  reportPublishedAt: string;
};

export type Pin = {
  ticker: string;
  /** The rule the market pinned: the one the signed report must name. */
  ruleHash: string;
};
export type Keys = { publisher: string; cosigners: string[] };

export function refusal(ticker: string, period: string, reason: Reason, ruleHash = ""): Verdict {
  return {
    safe: "no", ticker, period, value: "", decimals: "", unit: "", reported: "", recounted: "", reason, also: "",
    ruleHash, countRule: "", reportHash: "", reportStatus: "", reportPublishedAt: "",
  };
}

export type Read = {
  /** null when the request failed, timed out or was not a 200. */
  reportText: string | null;
  sourceText: string | null;
  /** The Tickerz answer that holds the provisional report. Needed only when `finalizes` below gives a hash. */
  settlementText?: string | null;
  today: string;
};

function parseEnvelope(text: string | null): Envelope | null {
  if (text === null) return null;
  try {
    const env = JSON.parse(text) as Envelope;
    return env && typeof env === "object" && env.report && typeof env.report === "object" ? env : null;
  } catch {
    return null;
  }
}

function reportHash(report: unknown): string {
  try {
    return bytesToHex(sha256(utf8ToBytes(canonicalJson(report))));
  } catch {
    return "";
  }
}
const hashHolds = (env: Envelope) => reportHash(env.report) === env.hash;

/** The provisional report a final one names, by hash. The recount key signed that hash, not the final report's. */
export function finalizes(reportText: string | null): string | null {
  const named = parseEnvelope(reportText)?.report.finalizes;
  return typeof named === "string" ? named : null;
}

/**
 * Whether the hash a final report names belongs to its own provisional report. A final report repeats the provisional
 * one but for its status, the hash it names and the time, so putting those three in must give the final hash.
 */
function finalizesItself(final: Envelope, settlementText: string | null | undefined): boolean {
  try {
    const first = (JSON.parse(settlementText ?? "null")).decision.evidence.provisional.report as Envelope["report"];
    const { finalizes: named, status, published_at } = final.report;
    return first.status === "provisional" && reportHash(first) === named && reportHash({ ...first, status, finalizes: named, published_at }) === final.hash;
  } catch {
    return false;
  }
}

export function judge(series: Series, period: string, pin: Pin, keys: Keys, read: Read): Verdict {
  const found = new Set<Reason>();
  const v = refusal(series.ticker, period, "nodes_disagree", pin.ruleHash);
  v.countRule = series.countRule;

  // The report. An unsigned number is not shown at all: anyone could have written it.
  const env = parseEnvelope(read.reportText);
  if (!env) found.add("report_unavailable");
  else if (
    !hashHolds(env) ||
    env.report.publisher !== keys.publisher ||
    env.signature?.by !== keys.publisher ||
    !signatureValid("tickerz-report-v1:", env.hash, env.signature)
  ) found.add("bad_signature");
  else {
    const r = env.report;
    // A signed value is a whole number written as text. Anything else is not a number to compare, so it is never shown.
    if (typeof r.value === "string" && /^-?\d+$/.test(r.value)) v.reported = r.value;
    else found.add("report_unavailable");
    v.decimals = String(r.decimals);
    v.unit = String(r.unit);
    v.reportHash = env.hash;
    v.reportStatus = String(r.status);
    v.reportPublishedAt = String(r.published_at ?? "");
    if (r.ticker !== series.ticker || r.period !== period) found.add("wrong_period");
    const sameRule = series.restated !== "" || r.rule?.hash === series.countRule;
    if (r.rule?.hash !== pin.ruleHash || !sameRule || r.decimals !== series.decimals) found.add("wrong_rule");
    if (r.status !== "final") found.add("still_provisional");
    if (r.settleable !== true) found.add("not_settleable");
    const target = r.finalizes ?? env.hash;
    // The co-signatures sit outside the signed hash, so they can hold anything.
    const cosignatures = Array.isArray(env.cosignatures) ? env.cosignatures : [];
    const cosigned = cosignatures.some((c) => c && keys.cosigners.includes(c.by) && signatureValid("tickerz-cosign-v1:", target, c));
    if (!cosigned) found.add("not_cosigned");
    if (r.finalizes !== null && !finalizesItself(env, read.settlementText)) found.add("cosign_unmatched");
  }

  // The publisher's own file, counted here.
  if (read.sourceText === null) found.add("source_unavailable");
  else if (!periodOver(period, series.cadence, read.today)) found.add("period_not_in_source");
  else {
    try {
      const n = series.count(read.sourceText, period, read.today);
      if (n === null) found.add("period_not_in_source");
      else v.recounted = n;
    } catch {
      found.add("source_unavailable");
    }
  }
  if (series.restated !== "") found.add("rule_restated");
  if (v.recounted !== "" && v.reported !== "" && !found.has("wrong_period") && v.recounted !== v.reported) found.add("source_differs_from_report");

  const list = (Object.keys(REASONS) as Reason[]).filter((r) => found.has(r));
  v.reason = list[0] ?? "";
  v.also = list.slice(1).join(",");
  if (list.length === 0 && v.reported !== "" && v.recounted === v.reported) {
    v.safe = "yes";
    v.value = v.recounted;
  }
  return v;
}

/** One plain sentence for a person or an agent. */
export function explain(v: Verdict): string {
  const what = `$${v.ticker} ${v.period}`;
  if (v.safe === "yes") return `${what} is ${v.value} (decimals ${v.decimals}, ${v.unit}). The nodes counted it from the source and the signed report says the same.`;
  const both = v.reported !== "" && v.recounted !== "" ? ` Signed report: ${v.reported}. Counted from the source now: ${v.recounted}.` : "";
  const cannotTell = v.reason === "source_differs_from_report"
    ? " Either the publisher revised its file after the report or the report was wrong; this check cannot tell which."
    : "";
  const also = v.also ? ` Also: ${v.also.split(",").map((r) => REASONS[r as Reason]).join("; ")}.` : "";
  return `Do not settle on ${what}: ${v.reason ? REASONS[v.reason] : "no reason given"}.${both}${cannotTell}${also}`;
}
