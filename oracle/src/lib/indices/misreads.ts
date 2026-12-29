import BITE_RECOUNT from "../../data/bite-recount.json";

/**
 * Numbers Tickerz first published because it misread the source, where the source never said them and the right number
 * can be read again. The proofs and the signed reports keep `first`, and the row on file takes the right number on the
 * next read. `first` is no number as first published (firstPublished.ts): nothing settles on it, learns from it once the
 * right one lands, or grades a question on it. Until then no view shows the period (misread.ts, soundRows). /revised,
 * /methodology, the index page and the API's misread field name the error. A period with no right number to read is withdrawn instead (WITHDRAWN). Lines are added, never edited.
 */
export type Misread = { ticker: string; period: string; first: number; found: string; why: string };
const EDGAR_WRONG_SEARCH = "The SEC's filing search ran a different query, and Tickerz took its total.";
/** Every month of $BITE: rule version 1 counted the rows of Dallas's file (oracle/rules.ts RULE_CORRECTIONS). */
const BITE_ROWS: Misread[] = (BITE_RECOUNT.months as [string, number, number, number, number][]).map(([period, first]) => (
  { ticker: "BITE", period, first, found: BITE_RECOUNT.read, why: "Dallas's file repeats most bites on several rows, and Tickerz counted the rows." }));
export const MISREAD: readonly Misread[] = [
  ...["DELIST", "CHAPTER11", "RESTATED"].map((ticker) => ({ ticker, period: "2026-12-26", first: 0, found: "2026-12-28", why: EDGAR_WRONG_SEARCH })),
  ...BITE_ROWS,
];
const MISREAD_BY: ReadonlyMap<string, Misread> = new Map(MISREAD.map((m) => [`${m.ticker}:${m.period}`, m]));
export const misreadOf = (ticker: string, period: string): Misread | null => MISREAD_BY.get(`${ticker}:${period}`) ?? null;

/**
 * An index counted again on a new scale, and the level only its old numbers reach. $BITE's months hold at most 244 bites and
 * never fewer than 554 rows, so a number over the middle of the two is a count of rows, whichever day it was read. The engine
 * reads the same level (engine/open_forecast.py).
 */
const OLD_SCALE_OVER: Readonly<Record<string, number>> = BITE_RECOUNT.old_scale_over;
/** Whether a number, or the middle of a forecast, is of the scale its index no longer uses: no page shows such a forecast, and nothing scores it. */
export const onOldScale = (ticker: string, value: number): boolean => value > (OLD_SCALE_OVER[ticker] ?? Infinity);
/** The day an index was counted again on a new scale, or null: no first count of a period that had begun by then is sent to grade a forecast. */
export const rescaledOn = (ticker: string): string | null => (ticker === "BITE" ? BITE_RECOUNT.read : null);

/** Whether a number is a wrong one Tickerz published for that period, so no reader is given it as the answer: the first, or any other of an old scale. */
export const isMisread = (ticker: string, period: string, value: number | null): boolean => {
  const m = value === null ? null : misreadOf(ticker, period);
  return m !== null && value !== null && (m.first === value || onOldScale(ticker, value));
};

/** A number in words, wherever a view shows one that may be wrong: a misread one says so beside it. */
export const misreadText = (ticker: string, period: string, value: number, text: string): string => (isMisread(ticker, period, value) ? `${text} (in error)` : text);

/** The same for a signed number, which keeps its signature and its value. */
export const signedText = (r: { ticker: string; period: string; value: string; decimals: number }, text: string): string => misreadText(r.ticker, r.period, Number(r.value) / 10 ** r.decimals, text);
