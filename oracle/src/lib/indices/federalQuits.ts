/**
 * Federal workers who quit, a month, outside the Pentagon ($QUIT), from the Office of Personnel Management's own files
 * of separations (Dec 31 2026).
 *
 * OPM publishes one Parquet file a month, with a row for each separation agencies processed and sent it, and a list of
 * the files with each one's version. A quit is a row OPM codes SC. OPM counts resignations as quits, and also people who
 * abandon the job, leave for the military or are separated for declining a move. The other codes are never added up:
 * OPM says separations as a whole include deaths.
 *
 * The month is the file's, the month the action was processed, not the month the person left: in the last year about one
 * in five quits took effect earlier. OPM replaces files, so the current version is the one read, and a month OPM
 * replaced is read again for OPM_REREAD_DAYS.
 *
 * Counts only: a row is one person's age bracket, job, pay and duty station with no name. Six columns are read, and
 * nothing finer than the month leaves this file. Every check fails closed. Nothing here writes.
 * docs/Source Contracts Federal Quits 2026-12-31.md has the terms and how the source was tested.
 */
import * as zlib from "node:zlib";
import { parquetMetadata, parquetReadObjects } from "hyparquet";
// Relative, not "@/": the public recount (tickerz-open) has no path alias and copies this file byte for byte.
import { nextMonth } from "./countIt";
import { dayOf, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";
import { must } from "../must";

class QuitsSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new QuitsSourceError(code); };

export const OPM_FILES = "https://data.opm.gov/api/v1/files/separations";
/** Files one run reads. The history is about 200 of them, so it takes about a day of hourly runs. */
export const OPM_FILES_PER_RUN = 9;
/** Files asked for at once. */
export const AT_ONCE = 3;
/**
 * A month on file is read again while OPM's current version of it is this new. On Oct 1 and 2 2026 OPM replaced every
 * month since January 2010 at once: at OPM_FILES_PER_RUN a day those take 23 days.
 */
export const OPM_REREAD_DAYS = 45;
const LIST_TIMEOUT_MS = 8_000;
const FILE_TIMEOUT_MS = 10_000;
/** No file is asked for after this much of a run: the cron gives a source 28 seconds in all. */
const START_BY_MS = 15_000;

/** The Pentagon's four agencies: the Air Force, the Army, the Department of Defense's own offices and the Navy. */
const PENTAGON: ReadonlySet<unknown> = new Set(["AF", "AR", "DD", "NV"]);
/**
 * A file with fewer quits than this is missing agencies: the lowest month since 2010 has 2,476. A smaller gap is held by
 * the collapse check (integrity.ts).
 */
export const OPM_LEAST_QUITS = 1_000;
/**
 * The share of a file's separations that must have taken effect in its own month, or it is another month's file. The
 * lowest of the 339 files read on Dec 31 2026 is January 2026, 0.377: December's retirements were processed in it.
 */
export const OPM_LEAST_OWN_MONTH = 0.25;
const COLUMNS = ["agency_code", "count", "department_code", "personnel_action_effective_date_yyyymm", "separation_category", "separation_category_code"];

/**
 * OPM packs its files with ZSTD, which hyparquet leaves to its caller. Node reads it from 22.15 on. The whole module is
 * imported so that an older Node still runs every other recount.
 */
const unpack = {
  ZSTD: (packed: Uint8Array, size: number): Uint8Array => {
    if (typeof zlib.zstdDecompressSync !== "function") return fail("opm_needs_node_22_15");
    return new Uint8Array(zlib.zstdDecompressSync(packed, { maxOutputLength: Math.max(1, size) }));
  },
};

/** One month's current file. */
export type OpmFile = { month: string; version: number; published: string };

export const opmFileUrl = (f: Pick<OpmFile, "month" | "version">) => `${OPM_FILES}/${f.month.slice(0, 4)}/${f.month.slice(5, 7)}/${f.version}/download`;

/** The current file of each month in OPM's list, oldest first. An entry that does not read, a month twice or a month not over yet refuses the list. */
export function parseOpmList(text: string, today: string): OpmFile[] {
  let list: unknown;
  try { list = JSON.parse(text); } catch { return fail("opm_bad_list"); }
  if (!Array.isArray(list)) return fail("opm_bad_list");
  const out = new Map<string, OpmFile>();
  for (const e of list as unknown[]) {
    const { filename, publishDate, version, current, month, year } = (e ?? {}) as Record<string, unknown>;
    if (typeof current !== "boolean") return fail("opm_bad_entry");
    if (!current) continue;
    const day = typeof publishDate === "string" ? publishDate.slice(0, 10) : "";
    if (typeof year !== "string" || typeof month !== "string" || !/^20\d\d$/.test(year) || !/^(0[1-9]|1[0-2])$/.test(month)
      || !Number.isSafeInteger(version) || (version as number) < 1 || filename !== `separations_${year}${month}_${String(version)}`
      || !/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return fail("opm_bad_entry");
    const key = `${year}-${month}-01`;
    if (out.has(key)) return fail("opm_month_twice");
    if (nextMonth(key) > today) return fail("opm_month_open");
    out.set(key, { month: key, version: version as number, published: day });
  }
  if (!out.size) return fail("opm_empty_list");
  return [...out.values()].sort((a, b) => (a.month < b.month ? -1 : 1));
}

/**
 * The files a run reads, in order: months not on file, newest first, then months on file whose current version is new.
 * Those are split into shares a run can read, one a day. Each time a share comes round it starts a batch later, so runs
 * so slow that they stop after one batch (START_BY_MS) still reach every month.
 */
export function opmAsk(files: readonly OpmFile[], have: ReadonlySet<string>, now: number): OpmFile[] {
  const newestFirst = [...files].reverse();
  const missing = newestFirst.filter((f) => !have.has(f.month));
  const since = dayOf(now - OPM_REREAD_DAYS * 864e5);
  const renewed = newestFirst.filter((f) => have.has(f.month) && f.published >= since);
  const room = Math.max(0, OPM_FILES_PER_RUN - missing.length);
  if (!room || !renewed.length) return missing.slice(0, OPM_FILES_PER_RUN);
  const shares = Math.ceil(renewed.length / room);
  const day = Math.floor(now / 864e5);
  const share = renewed.slice((day % shares) * room, ((day % shares) + 1) * room);
  const first = (Math.floor(day / shares) * AT_ONCE) % share.length;
  return [...missing, ...share.slice(first), ...share.slice(0, first)];
}

/** Months from the start to the newest on file that are not on file. OPM has posted every one since January 2005. */
export function quitsMissing(f: { from: string }, have: ReadonlySet<string>): string[] {
  const newest = [...have].reduce((a, b) => (a > b ? a : b), "");
  const out: string[] = [];
  for (let m = f.from; m < newest; m = nextMonth(m)) if (!have.has(m)) out.push(m);
  return out;
}

/** Quits outside the Pentagon in one month's file. */
export async function countQuits(bytes: Uint8Array, month: string): Promise<number> {
  const file = new Uint8Array(bytes).buffer;
  let rows: Record<string, unknown>[];
  let stated: number;
  try {
    const metadata = parquetMetadata(file);
    const columns = new Set(metadata.schema.map((s) => s.name));
    if (!COLUMNS.every((c) => columns.has(c))) return fail("opm_no_column");
    stated = Number(metadata.num_rows);
    rows = await parquetReadObjects({ file, metadata, columns: COLUMNS, compressors: unpack });
  } catch (e) {
    if (e instanceof QuitsSourceError) throw e;
    return fail("opm_bad_parquet");
  }
  if (rows.length !== stated) return fail("opm_rows_missing");
  const yyyymm = month.slice(0, 4) + month.slice(5, 7);
  let quits = 0;
  let own = 0;
  for (const r of rows) {
    const { agency_code: agency, department_code: department, separation_category_code: code, separation_category: words, personnel_action_effective_date_yyyymm: at } = r;
    if (r.count !== "1") return fail("opm_bad_count");
    if (typeof agency !== "string" || !/^[A-Z0-9]{2}$/.test(agency) || typeof department !== "string" || !department) return fail("opm_bad_agency");
    // OPM names the Pentagon twice. If it renames either, the count stops here and not at a wrong number.
    if (PENTAGON.has(agency) !== (department === "DOD")) return fail("opm_pentagon_moved");
    if (typeof code !== "string" || !/^S[A-Z]$/.test(code) || (code === "SC") !== (words === "QUIT")) return fail("opm_bad_code");
    if (typeof at !== "string" || !/^\d{4}(0[1-9]|1[0-2])$/.test(at) || at > yyyymm) return fail("opm_bad_month");
    if (at === yyyymm) own++;
    if (code === "SC" && department !== "DOD") quits++;
  }
  if (own < rows.length * OPM_LEAST_OWN_MONTH) return fail("opm_other_month");
  return quits >= OPM_LEAST_QUITS ? quits : fail("opm_too_few_quits");
}

/** The months a run read, oldest first. `named`: one month, for the Oracle. */
export async function readFederalQuits(f: { from: string }, ctx: HumanCtx, named?: string): Promise<Observation[]> {
  const started = Date.now();
  const window = dayOf(ctx.now - ctx.window * 864e5);
  const from = f.from > window ? f.from : window;
  if (named !== undefined && named < f.from) return [];
  const res = await ctx.get(`${OPM_FILES}?current=true`, {}, { timeoutMs: LIST_TIMEOUT_MS });
  if (res.status !== 200) return fail(`opm_http_${res.status}`);
  const files = parseOpmList(res.text, dayOf(ctx.now));
  const read = async (one: OpmFile): Promise<Observation> => {
    const got = await ctx.bytes(opmFileUrl(one), { timeoutMs: FILE_TIMEOUT_MS });
    if (got.status !== 200) return fail(`opm_http_${got.status}`);
    return { period: one.month, value: await countQuits(got.bytes, one.month) };
  };
  if (named !== undefined) {
    const one = files.find((x) => x.month === named);
    return one ? [await read(one)] : [];
  }

  const ask = opmAsk(files.filter((x) => x.month >= from), ctx.have, ctx.now);
  const out: Observation[] = [];
  let failed: unknown;
  for (let i = 0; i < ask.length && (i === 0 || Date.now() - started < START_BY_MS); i += AT_ONCE) {
    const some = ask.slice(i, i + AT_ONCE);
    for (const [j, r] of (await Promise.allSettled(some.map(read))).entries()) {
      if (r.status === "fulfilled") { out.push(r.value); continue; }
      const month = must(some[j]).month;
      console.warn(`opm_month_failed ${month} ${r.reason instanceof Error ? r.reason.message : "failed"}`);
      failed ??= r.reason;
      // Nothing older goes in before the newest month has.
      if (month === must(files.at(-1)).month && !ctx.have.has(month)) throw r.reason;
    }
  }
  if (!out.length && failed) throw failed;
  return out.sort((a, b) => (a.period < b.period ? -1 : 1));
}
