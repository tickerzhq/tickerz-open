import * as permits from "../../data/typeshi/factory/perm.count";
import * as rentals from "../../data/typeshi/factory/strpa.count";

export const TYPESHI_ROW_RULES = { PERM: permits, STRPA: rentals } as const;
export type TypeshiRowRule = keyof typeof TYPESHI_ROW_RULES;

/** Both v1 source queries request at most this many rows. Refuse a full response rather than count a partial series. */
export const TYPESHI_ROW_LIMIT = 50_000;
