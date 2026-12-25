import * as permits from "../../data/typeshi/factory/perm.count";
import * as rentals from "../../data/typeshi/factory/strpa.count";

export const TOCK_ROW_RULES = { PERM: permits, STRPA: rentals } as const;
export type TockRowRule = keyof typeof TOCK_ROW_RULES;

/** Both v1 source queries request at most this many rows. Refuse a full response rather than count a partial series. */
export const TOCK_ROW_LIMIT = 50_000;
