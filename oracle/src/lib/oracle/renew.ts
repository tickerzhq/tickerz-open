/**
 * Signing a number again after the publisher's key is replaced (KEYS.md in tickerz-open, step 5). The numbers are the
 * ones on a list in git (keys.ts RENEWALS), named by hash; nothing here looks for any. A renewal is the listed report with
 * two fields changed, the key and the time it was signed. It starts as provisional, the recount signs it (cosign.ts), and
 * it becomes final in the usual way. The list is empty, so nothing here runs today.
 */
import { isMisread } from "../indices/misreads";
import { withdrawnOf } from "../indices/registry";
import { RENEWALS, reportHash, verifySigned, type Renewal, type Report } from "./report";

/** Whether Tickerz has taken a number back, or knows it was read in error. */
export const takenBack = (r: Report): boolean => withdrawnOf(r.ticker).some((w) => w.period === r.period) || isMisread(r.ticker, r.period, Number(r.value) / 10 ** r.decimals);

/** The listed report that this one signs again: everything but the key and the time is the same, or it is none. */
export function renewalOf(report: Report, list: readonly Renewal[] = RENEWALS): Renewal | undefined {
  if (report.status !== "provisional") return undefined;
  return list.find((r) => r.ticker === report.ticker && r.period === report.period && r.publisher !== report.publisher &&
    reportHash({ ...report, publisher: r.publisher, published_at: r.published_at }) === r.hash);
}

/** One stored report, with its signature. */
export type Kept = { hash: string; report: Report; signer: string; signature: string };

/** The report to sign for one entry of the list, or why there is none. `rows` is every report of its period. */
export function nextRenewal(entry: Renewal, rows: readonly Kept[], publisher: string, now: number): { report: Report } | { reason: string } {
  if (rows.some((r) => r.report.publisher === publisher)) return { reason: "signed_already" };
  const old = rows.find((r) => r.hash === entry.hash);
  if (!old) return { reason: "not_on_file" };
  // The new key vouches for nothing the old one did not sign.
  if (reportHash(old.report) !== old.hash || old.signer !== entry.publisher || !verifySigned(old.hash, { by: old.signer, signature: old.signature })) return { reason: "not_its_signature" };
  if (takenBack(old.report)) return { reason: "taken_back" };
  const report = { ...old.report, publisher, published_at: new Date(now).toISOString() };
  return renewalOf(report, [entry]) ? { report } : { reason: "not_the_listed_report" };
}
