/**
 * The one rule for a number "as first published": whether the number in the first daily proof that holds a period is
 * the one its source first published. Every surface reads this decision, as `first` on a stored print (printsOf in
 * src/lib/indices/store.ts): the index page, its API, feed and Markdown, check_number, /cite and /revised.
 *
 * Pure. Proved in lean/Revised.lean.
 */
import { misreadOf } from "./indices/misreads";
import type { IndexDef } from "./indices/registry";

/** The proof day of every period ever recorded for an index, in the read window or not. */
export type ProofDays = ReadonlyMap<string, string>;

/** These readers mark each period they load as history (backfill), so an unmarked one was read as it came out. */
export const marksHistory = (def: Pick<IndexDef, "fetch">) => def.fetch.kind === "bls" || "historyBefore" in def.fetch;

/**
 * Whether a period was recorded as it came out: later than every period in the proofs before it. An index starts with
 * years of history in its first proof, and more can be loaded afterwards. Those numbers may have been revised long
 * before Tickerz read them, so none is a number as first published. A period recorded late, after a later one, is left
 * out too: nothing on record tells it from loaded history.
 *
 * Later than every period is later than the latest one, so the latest period up to each proof day is worked out once
 * for an index and not again for each of its periods.
 */
export function cameNewIn(proofs: ProofDays): (period: string, proofDay: string) => boolean {
  const latestOn = new Map<string, string>();
  for (const [p, day] of proofs) if (p > (latestOn.get(day) ?? "")) latestOn.set(day, p);
  const latestBefore = new Map<string, string | null>();
  let latest: string | null = null;
  for (const day of [...latestOn.keys()].sort()) {
    latestBefore.set(day, latest);
    if (latest == null || latestOn.get(day)! > latest) latest = latestOn.get(day)!;
  }
  // A proof day no period has is not on record: nothing came new on it.
  return (period, proofDay) => {
    const before = latestBefore.get(proofDay);
    return before != null && before < period;
  };
}

/**
 * Whether a recorded period of this index has its number as first published. changed: the source had already changed the
 * number between Tickerz's first read of it and that first proof (FirstPrint.changed), so the proof holds a later one.
 * A number Tickerz misread (registry: MISREAD) is not one its source published at all.
 */
export function firstIn(def: Pick<IndexDef, "fetch"> & Partial<Pick<IndexDef, "ticker">>, proofs: ProofDays, backfill: readonly string[] | null | undefined): (period: string, proofDay: string, changed: boolean | undefined) => boolean {
  const history = new Set(backfill ?? []);
  const cameNew = marksHistory(def) ? () => true : cameNewIn(proofs);
  return (period, proofDay, changed) => !changed && !history.has(period) && !(def.ticker && misreadOf(def.ticker, period)) && cameNew(period, proofDay);
}

/** Said where a period is on record and its number is not claimed as first published. It does not say which. */
export const NOT_FIRST = "Loaded as history, recorded late or changed before its first proof: Tickerz has no number as first published for this period.";
