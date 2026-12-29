import { join } from "node:path";
import { readFileSync } from "node:fs";
import { scaled, unscaled } from "../oracle/src/lib/oracle/canonical";
import { checkReport, verifyEnvelope, type ReportEnvelope } from "../oracle/src/lib/oracle/report";

export type History = [string, string, number, number | null, string | null];
type Scope = { rules: Record<string, string>; flags: Record<string, string>; as_of: string; history_at: string };
const cosigners = ["7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3"];
export function snapshot(directory: string) {
  const file = (name: string) => readFileSync(join(directory, name), "utf8").trim();
  const lines = <T>(name: string) => {
    const text = file(name);
    return text ? text.split("\n").map(line => JSON.parse(line) as T) : [];
  };
  return { scope: JSON.parse(file("scope.json")) as Scope, history: lines<History>("history.jsonl"),
    reports: lines<ReportEnvelope>("reports.jsonl") };
}

/** A correction is signed evidence but cannot stand in for a missing provisional. */
export function comparisonOf(hasOriginal: boolean, hasCorrection: boolean, hasProof: boolean, mismatch: boolean) {
  const comparison = !hasOriginal ? hasCorrection ? "no_provisional" : "no_signed_report" :
    !hasProof ? "no_first_print" : mismatch ? "different_value" : "match";
  return { comparison, exception: hasCorrection ? "correction" : comparison === "match" ? null : comparison };
}

/** One row per observed period. Check all signatures, including any earlier report for the same period.
 * A matching value is a different question from whether the report could settle a market. */
export function replay({ scope, history, reports }: ReturnType<typeof snapshot>) {
  if (!(Date.parse(scope.as_of) <= Date.parse(scope.history_at)) || !Object.keys(scope.rules).length) throw Error("Invalid snapshot scope");
  if (Object.values(scope.flags).some(f => f !== "late" && f !== "disputed")) throw Error("Unknown review status");
  const groups = new Map<string, ReportEnvelope[]>(), seen = new Set<string>();
  const signed = new Map<string, boolean>();
  const publishedAt = new Map(reports.map(e => [e.hash, e.report.published_at]));
  for (const e of reports) {
    const r = e.report;
    checkReport(r);
    // Saved before envelopes carried provisional_at: taken from the provisional report in the same snapshot.
    const at = e.provisional_at ?? publishedAt.get(r.finalizes ?? "");
    const v = verifyEnvelope(at ? { ...e, provisional_at: at } : e, { cosigners });
    // A final whose provisional report is not here is refused below, as an invalid link.
    if (!v.ok || ((at || !r.finalizes) && v.cosigned.length !== e.cosignatures.length) || signed.has(e.hash)) throw Error("Invalid or duplicate envelope " + e.hash);
    if (r.kind !== "index" || !Object.hasOwn(scope.rules, r.ticker) ||
      !(Date.parse(r.published_at) <= Date.parse(scope.as_of))) throw Error("Outside snapshot " + e.hash);
    signed.set(e.hash, v.cosigned.length > 0);
    const key = r.ticker + "/" + r.period;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const output = history.map(([ticker, period, latest, first, proofDay]) => {
    const key = ticker + "/" + period;
    if (!Number.isFinite(latest) || (first !== null && !Number.isFinite(first)) || seen.has(key) || !Object.hasOwn(scope.rules, ticker)) throw Error("Unexpected history " + key);
    seen.add(key);
    const all = (groups.get(key) ?? []).sort((a, b) => Date.parse(a.report.published_at) - Date.parse(b.report.published_at));
    const provisionals = all.filter(e => e.report.status === "provisional");
    const finals = all.filter(e => e.report.status === "final");
    const final = finals.at(-1);
    const original = final ? provisionals.find(e => e.hash === final.report.finalizes) :
      provisionals.filter(e => e.report.agreement !== "record").at(-1) ?? provisionals.at(-1);
    for (const f of finals) {
      const p = all.find(e => e.hash === f.report.finalizes && e.report.status === "provisional");
      if (!p || p.report.value !== f.report.value || p.report.decimals !== f.report.decimals ||
        p.report.rule.hash !== f.report.rule.hash || !signed.get(f.hash) ||
        Date.parse(f.report.published_at) - Date.parse(p.report.published_at) < 86400000) throw Error("Invalid final link " + key);
    }
    const mismatch = first !== null && all.some(e => e.report.value !== scaled(first, e.report.decimals));
    const { comparison, exception } = comparisonOf(Boolean(original), all.some(e => e.report.status === "corrected"),
      first !== null && Boolean(proofDay), mismatch);
    const flag = all.map(e => scope.flags[e.hash]).find(Boolean);
    const reason = exception ?? flag ?? (!final ? all.every(e => e.report.agreement === "record") ? "record_only" : "no_signed_final" :
        finals.length !== 1 ? "multiple_finals" :
        final.report.rule.hash !== scope.rules[ticker] ? "earlier_rule" :
        !final.report.settleable || final.report.agreement === "record" ? "ineligible" : "verified_final");
    return { ticker, period, latest, first, proofDay, signedValue: original ? unscaled(original.report.value, original.report.decimals) : null,
      provisional: original?.hash ?? null, final: final?.hash ?? null, comparison, reason,
      revised: first !== null && latest !== first, reports: all.map(e => e.hash) };
  });
  if ([...groups.keys()].some(k => !seen.has(k))) throw Error("Report missing from history");
  if (new Set(output.map(row => row.ticker)).size !== Object.keys(scope.rules).length) throw Error("Incomplete feed coverage");
  return output;
}
