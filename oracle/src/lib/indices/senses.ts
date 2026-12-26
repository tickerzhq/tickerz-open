/**
 * The senses (Dec 25 2026): counts made from things that are not numbers, by a job anyone can read and run, in
 * tickerz-open's senses/ folder. count.py there reads the satellite's files, the seismometer or the cameras and adds
 * one line a day; this reads that line. A line is never changed there, so a file that breaks its own order is refused.
 */
import type { Getter } from "./fetchers";
import { must } from "../must";

/** A real calendar day: February 31 is refused. */
const isDay = (d: string) => {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(`${d}T00:00:00Z`) : NaN;
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(d);
};

export const SENSES_PAGE = "https://github.com/tickerzhq/tickerz-open/tree/main/senses";
export const sensesUrl = (file: string) => `https://raw.githubusercontent.com/tickerzhq/tickerz-open/main/senses/${file}.csv`;

/** Day to value from one senses file: `day` first, then named columns. */
export function sensesDays(res: Awaited<ReturnType<Getter>>, column: string): Map<string, number> {
  if (res.status !== 200) throw new Error(`senses_http_${res.status}`);
  const [head = "", ...lines] = res.text.trim().split("\n").map((l) => l.trim());
  const names = head.split(",");
  const at = names.indexOf(column);
  if (names[0] !== "day" || at < 1) throw new Error(`senses: no column ${column}`);
  const out = new Map<string, number>();
  let last = "";
  for (const line of lines) {
    const cells = line.split(",").map((c) => c.trim());
    const [day, value] = [must(cells[0]), Number(cells[at])];
    if (cells.length !== names.length || !isDay(day) || day <= last || !/^\d+(\.\d+)?$/.test(must(cells[at]))) throw new Error(`senses: bad line ${line.slice(0, 60)}`);
    out.set(day, value);
    last = day;
  }
  return out;
}
