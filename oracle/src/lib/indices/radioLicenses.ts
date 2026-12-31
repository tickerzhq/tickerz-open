/**
 * New licenses the FCC issues in the General Mobile Radio Service, GMRS ($WALKIE), from its own file of them all (Dec 30
 * 2026). GMRS is not FRS, the Family Radio Service, whose radios need no license.
 *
 * The FCC makes the file each Sunday: l_gmrs.zip, 57 MB, with a part for each kind of record. HS.dat is the history: a
 * row for each thing that happened to a license, with the license's own number, the day and a code. LIISS is License
 * Issued. Each license counts once, by the day of that row. A renewal keeps its license and has another code.
 *
 * Counts only: a row holds a license number and a call sign, and the parts with names and addresses are never unpacked.
 * Every check fails closed. Nothing here writes. docs/Source Contracts Radio Licenses 2026-12-30.md has the terms and
 * how the source was tested.
 */
// Relative, not "@/": the public recount (tickerz-open) has no path alias and copies this file byte for byte.
import { nextMonth } from "./countIt";
import { dayIn } from "./countDays";
import { addDays, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";
import { must } from "../must";
import { unzip } from "../xlsxLite";

class RadioSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new RadioSourceError(code); };

export const RADIO_FILE = "https://data.fcc.gov/download/pub/uls/complete/l_gmrs.zip";
/** The FCC's own calendar day. */
const ZONE = "America/New_York";
const ISSUED = "LIISS";
/**
 * A month prints once the file holds a row dated this many days after it ended, or later. A few licenses are written
 * late: of 1,810 issued Dec 22 to 24 2026, two were missing from the FCC's file for their own day and in the next day's.
 */
export const RADIO_SETTLE_DAYS = 7;
const FILE_TIMEOUT_MS = 25_000;

/** How many rows the FCC says the history has, from its note: "  1086865 /home/pubacc/scripts/licweekzipdata/HS.dat". */
export function rowsStated(note: string): number {
  const hits = [...note.matchAll(/^\s*(\d+)\s+\S*\/HS\.dat\s*$/gm)];
  return hits.length === 1 ? Number(must(hits[0])[1]) : fail("radio_no_row_count");
}

/** New licenses by month, and the newest day anything happened. A row that does not read refuses the file. */
export function countIssued(text: string, stated: number, today: string): { months: Map<string, number>; newest: string } {
  const lines = text.split("\n");
  if (lines.pop() !== "") return fail("radio_cut_short");
  if (lines.length !== stated) return fail("radio_rows_missing");
  const issued = new Map<string, string>();
  let newest = "";
  for (const raw of lines) {
    const f = (raw.endsWith("\r") ? raw.slice(0, -1) : raw).split("|");
    const [kind, license = "", , , at = "", code = ""] = f;
    const m = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(at);
    if (f.length !== 6 || kind !== "HS" || !/^\d+$/.test(license) || !m || !code) return fail("radio_bad_row");
    const day = `${m[3]}-${m[1]}-${m[2]}`;
    if (Number.isNaN(Date.parse(`${day}T00:00:00Z`)) || addDays(day, 0) !== day || day > today) return fail("radio_bad_day");
    if (day > newest) newest = day;
    if (code !== ISSUED) continue;
    // A license is issued once. None has two such rows, and one that did would keep the earlier day.
    const was = issued.get(license);
    if (was === undefined || day < was) issued.set(license, day);
  }
  if (!issued.size) return fail("radio_empty");
  const months = new Map<string, number>();
  for (const day of issued.values()) {
    const month = `${day.slice(0, 7)}-01`;
    months.set(month, (months.get(month) ?? 0) + 1);
  }
  return { months, newest };
}

/** The months that print, oldest first: those with a row in the file RADIO_SETTLE_DAYS or more after they ended. A month with none has no number. */
export function radioMonths(months: ReadonlyMap<string, number>, newest: string, from: string): Observation[] {
  return [...months].filter(([m]) => m >= from && addDays(nextMonth(m), RADIO_SETTLE_DAYS - 1) <= newest)
    .sort(([a], [b]) => (a < b ? -1 : 1)).map(([period, value]) => ({ period, value }));
}

/** Every month that may print, from `from` on. `named`: one month, for the Oracle. */
export async function readRadioLicenses(f: { from: string }, ctx: HumanCtx, named?: string): Promise<Observation[]> {
  const today = dayIn(ZONE, ctx.now);
  const window = addDays(today, -ctx.window);
  const from = named ?? (f.from > window ? f.from : window);
  if (from < f.from) return [];
  const res = await ctx.bytes(RADIO_FILE, { timeoutMs: FILE_TIMEOUT_MS });
  if (res.status !== 200) return fail(`radio_http_${res.status}`);
  const parts = unzip(res.bytes);
  const note = parts.get("counts");
  const history = parts.get("HS.dat");
  if (!note || !history) return fail("radio_bad_zip");
  const { months, newest } = countIssued(history().toString("latin1"), rowsStated(note().toString("latin1")), today);
  const out = radioMonths(months, newest, from);
  return named === undefined ? out : out.filter((o) => o.period === named);
}
