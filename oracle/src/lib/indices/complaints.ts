/**
 * Safety complaints people file with the National Highway Traffic Safety Administration ($CLUNKER), from its own file of
 * every complaint it has received (Dec 30 2026).
 *
 * NHTSA renews the file each morning, in blocks of five years: COMPLAINTS_RECEIVED_2025-2026.zip holds 2025 on, and its
 * name ends with the newest year in it. A complaint has one row for each part of the car it names, so rows are counted
 * by the complaint's own number (ODINO) and by the day NHTSA received it (LDATE).
 *
 * Counts only: a row also holds the owner's city and their own words, and nothing but those two columns is read.
 *
 * The file is about 220 MB unpacked, so it is unpacked and counted a piece at a time. Every check fails closed. Nothing
 * here writes. docs/Source Contracts Vehicle Complaints 2026-12-30.md has the terms and how the source was tested.
 */
import { createInflateRaw } from "node:zlib";
// Relative, not "@/": the public recount (tickerz-open) has no path alias and copies this file byte for byte.
import { dayIn } from "./countDays";
import { addDays, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";
import { must } from "../must";
import { zipEntries } from "../xlsxLite";

class ComplaintsSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new ComplaintsSourceError(code); };

export const COMPLAINT_FILES = "https://static.nhtsa.gov/odi/ffdd/cmpl";
/** NHTSA's own calendar day. */
const ZONE = "America/New_York";
/** Years a file covers, counted from 1995. */
const BLOCK_YEARS = 5;
/**
 * A day prints once the file holds a complaint received this many days after it, or later. The newest days miss some:
 * in the file of Dec 30 2026 the last day had none taken by phone, and 21% of its complaint numbers were not there yet.
 * Days a week older than the newest were as full as any.
 */
export const COMPLAINT_SETTLE_DAYS = 7;
/** How far past the one day asked for the Oracle looks: a block's last days print from a complaint in the next block. */
const REACH_DAYS = 10;
/** Where the two columns sit in a row (CMPL.txt fields 2 and 17), and how many the row must have at least. */
const NUMBER = 1;
const RECEIVED = 16;
const FIELDS = 49;
const FILE_TIMEOUT_MS = 25_000;

const yearOf = (day: string) => Number(day.slice(0, 4));
const blockOf = (day: string) => yearOf(day) - (yearOf(day) % BLOCK_YEARS);

/**
 * The names a block's file can have, the likeliest first. A finished block ends with its fifth year. The one still
 * filling ends with this year, or with last year until the first file of January is made.
 */
export function complaintFiles(block: number, today: string): string[] {
  const last = block + BLOCK_YEARS - 1;
  const year = yearOf(today);
  const ends = year > last ? [last] : [year, year - 1].filter((y) => y >= block);
  return ends.map((y) => `${COMPLAINT_FILES}/COMPLAINTS_RECEIVED_${block}-${y}.zip`);
}

/** Complaints by the day received, from rows given in pieces of any size. */
export function complaintCounter(block: number, today: string) {
  const received = new Map<string, string>();
  let rest = "";
  const row = (line: string): void => {
    const f = line.split("\t");
    const number = f[NUMBER] ?? "";
    const at = f[RECEIVED] ?? "";
    if (f.length < FIELDS || !/^\d+$/.test(number)) return fail("complaints_bad_row");
    const day = `${at.slice(0, 4)}-${at.slice(4, 6)}-${at.slice(6)}`;
    if (!/^\d{8}$/.test(at) || Number.isNaN(Date.parse(`${day}T00:00:00Z`)) || addDays(day, 0) !== day) return fail("complaints_bad_day");
    if (blockOf(day) !== block || day > today) return fail("complaints_other_day");
    const was = received.get(number);
    if (was === undefined) received.set(number, day);
    else if (was !== day) return fail("complaints_two_days");
  };
  return {
    add(piece: string): void {
      const lines = (rest + piece).split("\n");
      rest = must(lines.pop());
      for (const line of lines) row(line);
    },
    end(): Map<string, number> {
      if (rest) return fail("complaints_cut_short");
      if (!received.size) return fail("complaints_empty");
      const days = new Map<string, number>();
      for (const day of received.values()) days.set(day, (days.get(day) ?? 0) + 1);
      return days;
    },
  };
}

/** The complaints of one block's zip, by day. The zip holds one text file, and all of it has to come out. */
export async function parseComplaints(zip: Uint8Array, block: number, today: string): Promise<Map<string, number>> {
  const entries = [...zipEntries(zip)];
  if (entries.length !== 1 || !must(entries[0])[0].endsWith(".txt")) return fail("complaints_bad_zip");
  const { method, packed, size } = must(entries[0])[1]();
  if (method !== 8) return fail("complaints_bad_zip");
  const counter = complaintCounter(block, today);
  const inflate = createInflateRaw();
  inflate.end(packed);
  let read = 0;
  for await (const piece of inflate as AsyncIterable<Buffer>) {
    read += piece.length;
    // One byte is one character here, so a letter split between two pieces cannot change a row.
    counter.add(piece.toString("latin1"));
  }
  if (read !== size) return fail("complaints_cut_short");
  return counter.end();
}

/**
 * The days that print, oldest first: those with a complaint received COMPLAINT_SETTLE_DAYS or more after them. A day with none at all is left without a number: people file about 200 a day, and
 * the one empty day since 2020 (May 26 2025, a holiday) reads as a form that was down.
 */
export function complaintDays(counts: ReadonlyMap<string, number>, from: string): Observation[] {
  const newest = [...counts.keys()].reduce((a, b) => (a > b ? a : b), "");
  if (!newest) return [];
  const settled = addDays(newest, -COMPLAINT_SETTLE_DAYS);
  return [...counts].filter(([day]) => day >= from && day <= settled).sort(([a], [b]) => (a < b ? -1 : 1)).map(([period, value]) => ({ period, value }));
}

/**
 * Every day that may print, from `from` on, from every file the window touches, so a rebuilt history is whole. `named`:
 * one day, for the Oracle.
 */
export async function readComplaints(f: { from: string }, ctx: HumanCtx, named?: string): Promise<Observation[]> {
  const today = dayIn(ZONE, ctx.now);
  const window = addDays(today, -ctx.window);
  const from = named ?? (f.from > window ? f.from : window);
  if (from < f.from || from > today) return [];
  const reach = addDays(from, REACH_DAYS);
  const last = named === undefined || reach > today ? today : reach;
  const blocks: number[] = [];
  for (let block = blockOf(from); block <= blockOf(last); block += BLOCK_YEARS) blocks.push(block);

  const counts = new Map<string, number>();
  let files = 0;
  for (const block of blocks) {
    const before = files;
    for (const url of complaintFiles(block, today)) {
      const res = await ctx.bytes(url, { timeoutMs: FILE_TIMEOUT_MS });
      if (res.status === 404) continue;
      if (res.status !== 200) return fail(`complaints_http_${res.status}`);
      for (const [day, n] of await parseComplaints(res.bytes, block, today)) counts.set(day, n);
      files++;
      break;
    }
    // Only a block that has just begun may have no file yet. One missing from an older block would be a hole in history.
    if (files === before && (block !== blocks.at(-1) || files === 0)) return fail("complaints_no_file");
  }
  const days = complaintDays(counts, from);
  return named === undefined ? days : days.filter((d) => d.period === named);
}
