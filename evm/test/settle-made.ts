/** Questions and signed reports made at random, for the contracts (settle.test.ts) and for the Lean model (../../scripts/lean-differential.ts). */
import type { Envelope } from "../carry";
import type { Keys, Question, Seen } from "../settle";
import { address, finalOf, report, RULE, seal } from "./signing";

export const START = 1796396400, HOUR = 3600;
export const KEYS: Keys = { publisher: address(1), recount: address(2) };
/** A question and a few reports that follow each other, some of them out of order, late, unsigned, of another rule or period. */
export function made(r: () => number): { q: Question; seen: Seen[]; moments: number[] } {
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!, iso = (t: number) => new Date(t * 1000).toISOString(), plain = (t: number) => iso(t).replace(".000Z", "Z");
  const seen: Seen[] = [], o = () => ({ value: pick(["3", "4", "5"]), decimals: pick([0, 0, 0, 0, 0, 1]), settleable: r() < 0.9, period_start: pick([1793491200, 1793491200, 1793491200, 1793491200, 1796083200]) });
  let at = START, prov = seal(report({ ...o(), published_at: iso(at), cadence: pick(["month", "hour"]) }), r() < 0.97 ? 1 : 3), last: Envelope = prov;
  seen.push({ report: prov, at });
  for (let k = Math.floor(r() * 5); k > 0; k--) {
    at += pick([1, 2, 23, 24, 24, 25, 25, 48]) * HOUR + pick([0, 0, 0, 1, -1]);
    const kind = last === prov ? pick(["final", "final", "final", "final", "provisional"]) : pick(["corrected", "corrected", "final", "provisional"]), late = pick([0, 0, 0, HOUR]);
    if (kind === "provisional") { const p = seal(report({ ...o(), published_at: iso(at) })); seen.push({ report: p, at: at + late }); if (last === prov) prov = last = p; }
    else if (kind === "final") {
      last = finalOf(prov, { published_at: iso(at), ...(r() < 0.05 ? { value: "9" } : {}) });
      const bare = r() < 0.2;
      seen.push({ report: last, provisional: bare ? null : prov, at: at + late });
      if (bare && r() < 0.7) seen.push({ report: last, provisional: prov, at: at + pick([1, 5, 30]) * HOUR });
    } else {
      last = seal(report({ ...last.report, status: "corrected", finalizes: null, corrects: r() < 0.9 ? last.hash : "ab".repeat(32), value: pick(["3", "4", "5"]), published_at: iso(at), rule: pick([{ hash: RULE, version: 1 }, { hash: "ee".repeat(32), version: 2 }]) }));
      seen.push({ report: last, at: at + late });
    }
  }
  const deadline = START + pick([0, 24, 48, 72, 96, 150]) * HOUR + pick([0, 0, 1]);
  const q: Question = { ticker: "TEST", rule: pick([RULE, RULE, RULE, RULE, RULE, "ee".repeat(32)]), period_start: "2026-11-01T00:00:00Z", period_end: plain(START + pick([-48, -48, -48, -48, 0, 30]) * HOUR), above: "4", decimals: 0, deadline: plain(deadline) };
  const moments = [deadline, at, at + 24 * HOUR, at + 25 * HOUR, START + Math.floor(r() * 200) * HOUR].map((t) => t + pick([-1, 0, 0, 1])).sort((a, b) => a - b);
  return { q, seen, moments };
}
