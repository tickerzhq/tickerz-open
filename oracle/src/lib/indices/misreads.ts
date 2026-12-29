/**
 * Numbers Tickerz first published because it misread the source, where the source never said them and the right number
 * can be read again. The proofs and the signed reports keep `first`, and the row on file takes the right number on the
 * next read. `first` is no number as first published (firstPublished.ts): nothing settles on it, learns from it once the
 * right one lands, or grades a question on it. Until then no view shows the period (misread.ts, soundRows). /revised,
 * /methodology, the index page and the API's misread field name the error. A period with no right number to read is withdrawn instead (WITHDRAWN). Lines are added, never edited.
 */
export type Misread = { ticker: string; period: string; first: number; found: string; why: string };
const EDGAR_WRONG_SEARCH = "The SEC's filing search ran a different query, and Tickerz took its total.";
export const MISREAD: readonly Misread[] = ["DELIST", "CHAPTER11", "RESTATED"].map((ticker) => (
  { ticker, period: "2026-12-26", first: 0, found: "2026-12-28", why: EDGAR_WRONG_SEARCH }));
const MISREAD_BY: ReadonlyMap<string, Misread> = new Map(MISREAD.map((m) => [`${m.ticker}:${m.period}`, m]));
export const misreadOf = (ticker: string, period: string): Misread | null => MISREAD_BY.get(`${ticker}:${period}`) ?? null;

/** Whether a number is the wrong one Tickerz first published for that period, so no reader is given it as the answer. */
export const isMisread = (ticker: string, period: string, value: number | null): boolean => value !== null && misreadOf(ticker, period)?.first === value;

/** A number in words, wherever a view shows one that may be wrong: a misread one says so beside it. */
export const misreadText = (ticker: string, period: string, value: number, text: string): string => (isMisread(ticker, period, value) ? `${text} (in error)` : text);

/** The same for a signed number, which keeps its signature and its value. */
export const signedText = (r: { ticker: string; period: string; value: string; decimals: number }, text: string): string => misreadText(r.ticker, r.period, Number(r.value) / 10 ** r.decimals, text);
