/**
 * When a recount is in time, and what it may say when it is not. Pure, and part of the code tickerz-open runs
 * (scripts/oracle/open-sync.mts), so the public recount and the site decide with the same lines.
 *
 * A source that publishes records keeps adding and amending rows after Tickerz reads a period: New Orleans adds
 * permits to past filing days at its daily load, the CFPB publishes a complaint when the company answers or after 15
 * days, the Labor Department rewrites past weeks in ar539.csv. Tickerz keeps each number as first published, so a
 * recount that reads such a source days later and gets another number may have measured the source's later state. It says
 * nothing about whether the signed number was right when it was signed, and a dispute would claim that it does
 * (Dec 24 2026: seven such disputes after the recount stood still for six days, docs/log/2026-12-24-dispute-outcomes.md).
 *
 * So a recount is in time for RECOUNT_IN_TIME_MS after the report was signed. In time, another number is a dispute, as
 * before. Past it, another number is written down as a late recount with both numbers and both times, and the report
 * stays provisional. The same number co-signs at any age: a match is evidence whenever it is read. A chain does not
 * rewrite a finished day, so a Solana count is never late.
 */
import { indexByTicker } from "../indices/registry";
import type { Report } from "./report";
import type { Cadence } from "./solanaFeed";

/**
 * How long after signing a recount still reads the source the signer read. An hourly print has its 2 hour window. A
 * day, week or month has 6 hours: the Oracle signs at 15:10 UTC and the recount is due at 16:40 UTC, so 6 hours lets a
 * run start four and a half hours behind and still ends at 21:10 UTC. The one change with a timestamp of its own came
 * 14 hours 42 minutes after signing (New Orleans loads rows once a day near 05:52 UTC). The three disputes read within
 * a day of signing were read 14.8, 17.0 and 19.6 hours after it, and none was ever read inside 6 hours
 * (docs/oracle-late-recount.md has the measurements). A wrong signed number first recounted past the limit is written
 * down as late too: the rule cannot tell it from a revision, which is why the report never becomes final.
 */
export const RECOUNT_IN_TIME_MS: Record<Cadence, number> = { hour: 2 * 3600e3, day: 6 * 3600e3, week: 6 * 3600e3, month: 6 * 3600e3 };

/** Whether an index's source can change a period after it was read. Every publisher's file can; a Solana day cannot. */
export const sourceMoves = (ticker: string): boolean => indexByTicker(ticker)?.fetch.kind !== "solana_sigs";

/** Whether a recount run at `now` is past the report's limit, on a source that moves. Exactly at the limit is in time. */
export const recountIsLate = (r: Pick<Report, "ticker" | "cadence" | "published_at">, now: number): boolean =>
  sourceMoves(r.ticker) && now - Date.parse(r.published_at) > RECOUNT_IN_TIME_MS[r.cadence];

export type RecountDecision = "cosigned" | "dispute" | "late";

/**
 * The recount's rule (Lean: Recount.decideCosign in tickerz-open). The signed value co-signs. Another count is a
 * dispute in time and a late recount past the limit. No count at all stays a dispute here, and the job writes nothing
 * for it (scripts/oracle/cosign.ts).
 */
export function decideRecount(recounted: string | null, signed: string, late: boolean): RecountDecision {
  if (recounted === signed) return "cosigned";
  return recounted != null && late ? "late" : "dispute";
}

/** What the job writes to late/<report hash>.json in tickerz-open. */
export type LateRecount = {
  report_hash: string; ticker: string; period: string;
  /** The signed value and the value the recount read, scaled integers as in the report. */
  signed: string; recounted: string;
  signed_at: string; recounted_at: string;
  /** Whole hours between the two, rounded down, and the limit that applied. */
  hours_after_signing: number; limit_hours: number;
  how: string;
};

export const lateRecount = (hash: string, r: Pick<Report, "ticker" | "period" | "cadence" | "published_at">, signed: string, recounted: string, how: string, now: number): LateRecount => ({
  report_hash: hash, ticker: r.ticker, period: r.period, signed, recounted,
  signed_at: r.published_at, recounted_at: new Date(now).toISOString(),
  hours_after_signing: Math.floor((now - Date.parse(r.published_at)) / 3600e3), limit_hours: RECOUNT_IN_TIME_MS[r.cadence] / 3600e3,
  how,
});
