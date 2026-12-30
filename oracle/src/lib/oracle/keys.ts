/**
 * The publisher's keys: the one place that names them (oracleKeyChange.test.ts). No imports, so anything can read it.
 */
/** The first publisher's key. A recount file that names no publisher is about a report of this one. */
export const FIRST_PUBLISHER = "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE";
/** The publisher's key in force. To replace it: docs/governance/incidents.md. */
export const SOLANA_PUBLISHER = "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE";
/**
 * The publisher's closed keys, oldest first. `last_good_log` is the sha256 of the last file of the signature log written
 * before the key could have been misused, as in a key list (KEYS.md in tickerz-open), or null when there is none.
 */
export type ClosedKey = { key: string; last_good_log: string | null };
export const CLOSED_PUBLISHERS: readonly ClosedKey[] = [];
/** A provisional report of a closed key that the key in force signs again: its hash, and what differs in the new one. */
export type Renewal = { ticker: string; period: string; hash: string; publisher: string; published_at: string };
/** Every report to sign again, and no other is. scripts/oracle/renewals.ts writes the list; a person reads it before it is merged. */
export const RENEWALS: readonly Renewal[] = [];
