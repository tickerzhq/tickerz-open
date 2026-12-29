/** Questions and signed reports made at random, for the contracts (settle.test.ts) and for the Lean model (../../scripts/lean-differential.ts). */
import type { Envelope } from "../carry";
import type { Keys, Question, Seen } from "../settle";
import { address, finalOf, report, RULE, seal, sign } from "./signing";

export const START = 1796396400, HOUR = 3600;
export const KEYS: Keys = { publisher: address(1), recount: address(2) };
const iso = (t: number) => new Date(t * 1000).toISOString(), plain = (t: number) => iso(t).replace(".000Z", "Z");
type Made = { q: Question; seen: Seen[]; moments: number[] };

/** Half the questions are about any reports. Half would pay a yes or a no, but for one thing that is off, or only just right. */
export const made = (r: () => number): Made => (r() < 0.5 ? mixed(r) : near(r));

/** 41 with 1 decimal is "4.1", as a question writes it. */
const written = (v: bigint, d: number) => { const a = String(v < 0n ? -v : v).padStart(d + 1, "0"); return `${v < 0n ? "-" : ""}${a.slice(0, a.length - d)}${d ? `.${a.slice(-d)}` : ""}`; };
const LINES = [4n, 4n, 0n, -1n, -5n, 41n, 100n, -6000n, 9007199254740992n, -9007199254740993n, 9223372036854775806n];

function near(r: () => number): Made {
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!, by = pick([-1, 0, 1]), cadence = pick(["month", "month", "day", "week", "hour"]), decimals = pick([0, 0, 0, 1, 2]);
  const line = pick(LINES), value = String(line + BigInt(pick([-1, 0, 1])));
  const off = pick(["nothing", "nothing", "said", "field", "field", "field", "field", "field", "window", "correction", "correction", "correction", "correction", "early", "chain", "period_end", "newer", "status", "status", "names", "signature", "time", "false", "false"]);
  const said = { value, decimals, cadence, published_at: iso(START), ...(off === "time" && r() < 0.5 ? { period_start: START + 100 * HOUR } : {}), ...(off === "said" ? pick([{ settleable: false }, { decimals: decimals + 1 }]) : {}) };
  // What a final report and the provisional one its recount signed have to share, each with another value.
  const other = {
    ticker: "OTHER", rule: { hash: "ee".repeat(32), version: 1 }, version: { hash: RULE, version: 2 }, value: String(line - 2n), decimals: decimals + 1, period_start: 1796083200,
    cadence: pick(["month", "day", "week", "hour"].filter((x) => x !== cadence)), settleable: false, unit: "other", publisher: address(4),
  };
  const field = pick(Object.keys(other) as (keyof typeof other)[]), hours = off === "window" ? pick([2, 24]) : cadence === "hour" ? 2 : 24, at = START + hours * HOUR + (off === "window" ? by : 0), recounted = at + (off === "time" ? pick([-1, 0]) : pick([0, 0, 5]));
  const prov = seal(report({ ...said, ...(off === "field" ? { [field === "version" ? "rule" : field]: other[field] } : {}) }));
  let final = seal(report({ ...said, status: "final", finalizes: prov.hash, published_at: iso(at) })), signed = prov;
  // What the recount signed is not a provisional report, or what came is not a final one, or it names another report.
  if (off === "status" && r() < 0.5) signed = seal(report({ ...said, status: "final", finalizes: "cd".repeat(32) }));
  else if (off === "status") final = seal(report({ ...said, status: "corrected", corrects: prov.hash, published_at: iso(at) }));
  if (signed !== prov) final = seal(report({ ...said, status: "final", finalizes: signed.hash, published_at: iso(at) }));
  if (off === "names") final = seal(report({ ...said, status: "final", finalizes: "cd".repeat(32), published_at: iso(at) }));
  if (off === "signature") signed = { ...prov, cosignatures: [{ ...sign(3, "tickerz-cosign-v1:", prov.hash), by: KEYS.recount }] };
  const seen: Seen[] = [], fixed = recounted + 24 * HOUR;
  if (r() < 0.5 || final.report.status === "corrected") seen.push({ report: prov, at: START });
  if (off === "newer") seen.push({ report: seal(report({ ...said, published_at: iso(at + by) })), at: at - 1 });
  // Signed by the publisher's key and by nothing else: a false final number, or a correction of the provisional one.
  if (off === "false") {
    const lie = seal(report({ ...said, value: "1", ...(r() < 0.5 ? { status: "final", finalizes: "cd".repeat(32) } : { status: "corrected", corrects: prov.hash }), published_at: iso(at - 2) }));
    seen.push({ report: lie, at: at - 2 });
    if (r() < 0.5) seen.push({ report: seal(report({ ...said, value: "2", status: "corrected", corrects: lie.hash, published_at: iso(at - 1) })), at: pick([at - 1, recounted + 1]) });
  }
  // The number comes alone, then its correction, then the recount.
  if (off === "early") seen.push({ report: final, at: at - 2 * HOUR });
  seen.push({ report: final, provisional: signed, at: recounted });
  let moved = fixed;
  if (off === "correction" || off === "early" || off === "chain") {
    moved = off === "correction" ? fixed + pick([-20 * HOUR, by, by]) : off === "chain" ? recounted + HOUR : at - HOUR;
    // It can say something else than the number it corrects, or say it was signed first. It counts all the same, but only for its own number and period.
    const twist = r() < 0.6 ? pick([{ ticker: "OTHER" }, { period_start: 1796083200 }, { decimals: decimals + 1 }, { settleable: false }, { published_at: iso(at - 5) }]) : {};
    const c = seal(report({ ...said, status: "corrected", corrects: final.hash, value: "1", published_at: iso(moved), rule: { hash: "ee".repeat(32), version: 2 }, ...twist }));
    seen.push({ report: c, at: moved });
    // A correction of the correction. It is filed where the first number was filed, not under its own rule.
    if (off === "chain") seen.push({ report: seal(report({ ...c.report, corrects: c.hash, value: "2", published_at: iso(moved + HOUR) })), at: moved + HOUR });
  }
  const deadline = recounted + pick([0, 1, HOUR, HOUR, 48 * HOUR, 48 * HOUR]);
  const q: Question = { ticker: "TEST", rule: RULE, period_start: "2026-11-01T00:00:00Z", period_end: plain(off === "period_end" ? at + by : START - HOUR), above: written(line, decimals), decimals, deadline: plain(deadline) };
  return { q, seen, moments: [fixed, fixed, fixed + 48 * HOUR, moved, fixed + pick([-1, 1]), deadline].sort((a, b) => a - b) };
}

/**
 * A question and a few reports that follow each other. Some are out of order, late, sent again, badly signed, signed no
 * later than the one before, or about another number, rule or period.
 */
function mixed(r: () => number): Made {
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!;
  const seen: Seen[] = [], other = { ticker: "OTHER" }, o = () => ({ ...(r() < 0.04 ? other : {}), value: pick(["3", "4", "5"]), decimals: pick([0, 0, 0, 0, 0, 1]), settleable: r() < 0.9, period_start: pick([1793491200, 1793491200, 1793491200, 1793491200, 1796083200]) });
  let at = START, prov = seal(report({ ...o(), published_at: iso(at), cadence: pick(["month", "hour", "day", "week"]) }), r() < 0.97 ? 1 : 3), last: Envelope = prov;
  seen.push({ report: prov, at });
  for (let k = Math.floor(r() * 5); k > 0; k--) {
    at += pick([1, 2, 23, 24, 24, 25, 25, 48]) * HOUR + pick([0, 0, 0, 1, -1]);
    const kind = last === prov ? pick(["final", "final", "final", "final", "final", "final", "provisional", "corrected"]) : pick(["corrected", "corrected", "final", "provisional"]), late = pick([0, 0, 0, HOUR]);
    if (kind === "provisional") { const p = seal(report({ ...o(), published_at: iso(pick([at, at, at, at, START, START - HOUR])) })); seen.push({ report: p, at: at + late }); if (last === prov) prov = last = p; }
    else if (kind === "final") {
      last = finalOf(prov, { published_at: iso(at), ...(r() < 0.05 ? pick([{ value: "9" }, { decimals: 2 }, { settleable: false }, { unit: "other" }, other, { period_start: 1796083200 }, { rule: { hash: "ee".repeat(32), version: 1 } }]) : {}) });
      const bare = r() < 0.2;
      seen.push({ report: last, provisional: bare ? null : prov, at: at + late });
      // Sent again with its recount, at a later moment. The day it has to stand does not start over.
      if (!bare && r() < 0.2) seen.push({ report: last, provisional: prov, at: at + pick([1, 12, 23]) * HOUR });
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
