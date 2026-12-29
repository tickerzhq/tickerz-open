/**
 * Mirror what Tickerz printed into this repo, so the record does not depend on Tickerz's own servers.
 *
 * For each index below it downloads the public settlement file (one row per complete period: the first print, the value
 * a contract settles on, any later revision, and the Bitcoin proof day) and writes it to prints/<TICKER>.csv. It also
 * saves each daily proof to daily-proofs/<day>.json, and fills in the Bitcoin block once when it confirms, and Virgil's
 * forecasts as that proof stamps them to sealed-forecasts/<day>.json. Git history then shows every change anyone ever made. New $MINTS days wait for both a settlement value and a proof day.
 *
 * It refuses to write when the new file would break the record:
 *   - a first print that is already in this repo has a different value (the first print is settlement_value; a
 *     revision, marked revised = true, may change value beside it, and git history shows the change), or
 *   - a period that is already in this repo is missing from inside the new file's range, or
 *   - a daily proof's digest differs from the one saved here.
 * A saved proof with its Bitcoin block is final, with one exception: BLOCK_TIMES lists seven whose time was an earlier
 * block's. Only that time changes, and only when tickerz.com serves the same proof with the corrected time.
 * Either one fails the run, and the difference is printed. The settlement file holds about the last 100 periods, so a
 * period older than its first one has aged out of the file, not out of the record: this repo keeps it.
 *
 * Run: node scripts/mirror.ts (Node 24 or later runs TypeScript as is; no install, no dependencies). The downloaded
 * text is written as it came, and the lines kept from this repo are the repo's own lines, never rewritten. Dec 8
 * $MINTS keeps its original observation here and its settlement in the daily proof. See README, "The prints".
 * test/mirror.test.ts pins the rules.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "https://tickerz.com";
// Indexes counted from sources whose terms allow republishing the count. The human indexes added Nov 12 2026 are the
// ones on public domain or CC0 government files; $GOON, $AIGF and $TILT need their sources' consent and stay out.
// $GIGS and $WAGE were retired on Nov 12 2026 (tickerz.com answers 404 for their settlement files); prints/GIGS.csv
// and prints/WAGE.csv stay here as history.
const TICKERS = ["LAYOFFS", "MINTS", "LONELY", "BROKE", "STRAPPED", "LASTCALL", "OD", "SHELTER", "SAD"];
const UA = { "User-Agent": "tickerz-agent/mirror" };
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const HEADER = ["ticker", "period", "value", "settlement_value", "revised", "revised_on", "band", "z", "proof_day", "bitcoin_height", "proof_url"];

type Row = string[];
type Json = Record<string, unknown>;

/** Stop the run with a message and exit 1, as Python's SystemExit(message) does. */
function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function get(urlPath: string): Promise<string> {
  const res = await fetch(BASE + urlPath, { headers: UA, signal: AbortSignal.timeout(60_000) });
  if (res.status !== 200) throw new Error(`${urlPath}: HTTP ${res.status}`);
  return new TextDecoder("utf-8", { fatal: true }).decode(await res.arrayBuffer());
}

/** CSV rows as Python's csv.reader reads them: quoted fields with "" for a quote, a blank line as an empty row. */
export function parseCsv(text: string): Row[] {
  const rows: Row[] = [];
  let row: Row = [], field = "", quoted = false, started = false, i = 0;
  const endRow = () => {
    if (started || row.length) { row.push(field); rows.push(row); } else rows.push([]);
    row = []; field = ""; started = false;
  };
  while (i < text.length) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i += 2; continue; }
      if (c === '"') { quoted = false; i++; continue; }
      field += c; i++; continue;
    }
    if (c === '"' && field === "") { quoted = true; started = true; i++; continue; }
    if (c === ",") { row.push(field); field = ""; started = true; i++; continue; }
    if (c === "\r" || c === "\n") { endRow(); i += c === "\r" && text[i + 1] === "\n" ? 2 : 1; continue; }
    field += c; started = true; i++;
  }
  if (started || row.length || field) endRow();
  return rows;
}

/** Python's str.splitlines(keepends=True): every line keeps its own ending, \r\n counts as one. */
const BREAK = "\\n\\r\\v\\f\\x1c\\x1d\\x1e\\x85\\u2028\\u2029";
const LINE = new RegExp(`[^${BREAK}]*(?:\\r\\n|[${BREAK}]|$)`, "g");
export function splitLines(text: string): string[] {
  return (text.match(LINE) ?? []).filter((s) => s !== "");
}

/** A field Python would index, or the run stops (Python raises IndexError there). */
function at(row: Row, i: number): string {
  if (i >= row.length) fail(`a row has no field ${i}: ${row.join(",")}`);
  return row[i];
}

const repr = (row: Row | undefined) => (row ? `[${row.map((s) => `'${s}'`).join(", ")}]` : "None");

function rowsOf(text: string): Row[] {
  const r = parseCsv(text);
  if (!r.length || r[0].join("\u0000") !== HEADER.join("\u0000") || r[0].length !== HEADER.length) fail(`unexpected header: ${repr(r[0])}`);
  return r.slice(1);
}

const minOf = (values: string[]) => values.reduce((a, b) => (b < a ? b : a));

const VALUE = 2, SETTLEMENT = 3, REVISED = 4, PROOF_DAY = 8;

/**
 * The record only grows: no period inside the new file's range disappears and no first print changes. A period with a
 * first print (settlement_value) keeps it; its value may change only as a revision (revised = true). A period with no
 * first print yet keeps its value, and when its first print arrives it must be that value; from then on it is a first
 * print like any other, so a revision may arrive with it. ($BROKE 2026-09-05 to 2026-10-17 were mirrored on Nov 13 2026
 * before their seal, sealed at the values held here and revised by the source before the next run; until this rule
 * that run and every one after it failed, though no first print had changed.)
 */
export function check(ticker: string, oldRows: Row[], newRows: Row[]): string[] {
  const fresh = new Map<string, Row>();
  const problems: string[] = [];
  for (const row of newRows) {
    const period = at(row, 1);
    if (fresh.has(period)) problems.push(`${ticker} ${period}: duplicate period in the new file`);
    fresh.set(period, row);
  }
  const oldest = minOf([...fresh.keys()]);
  for (const row of oldRows) {
    const period = at(row, 1);
    if (period < oldest) continue; // aged out of the settlement file's window; kept here by agedOut()
    const now = fresh.get(period);
    // Held here with no first print and arriving with one: the value held here is the first print it must keep.
    const first = at(row, SETTLEMENT) || (now && at(now, SETTLEMENT) ? at(row, VALUE) : "");
    if (!now) problems.push(`${ticker} ${period}: in this repo, missing from the new file`);
    else if (first && at(now, SETTLEMENT) !== first) problems.push(`${ticker} ${period}: first print was ${first}, the new file says ${at(now, SETTLEMENT)}`);
    else if (first && at(now, VALUE) !== at(row, VALUE) && at(now, REVISED) !== "true") problems.push(`${ticker} ${period}: value was ${at(row, VALUE)}, the new file says ${at(now, VALUE)} with no revision`);
    else if (!first && at(now, VALUE) !== at(row, VALUE)) problems.push(`${ticker} ${period}: first print was ${at(row, VALUE)}, the new file says ${at(now, VALUE)}`);
  }
  return problems;
}

/** The new file with this repo's periods older than its first one kept on top, so the mirror never loses a period. */
export function agedOut(oldText: string, newText: string): string {
  const newLines = splitLines(newText);
  const oldest = minOf(rowsOf(newText).map((row) => at(row, 1)));
  const kept = splitLines(oldText).slice(1).filter((line) => at(parseCsv(line)[0] ?? [], 1) < oldest);
  return [...newLines.slice(0, 1), ...kept, ...newLines.slice(1)].join("");
}

/** Python's truth test for a JSON value. */
const truthy = (v: unknown) =>
  v === null || v === undefined ? false
  : typeof v === "object" ? Object.keys(v).length > 0
  : typeof v === "string" ? v.length > 0
  : Boolean(v);
const field = (o: unknown, k: string) => (o && typeof o === "object" && !Array.isArray(o) ? (o as Json)[k] ?? null : null);
const str = (v: unknown) => (v === null ? "None" : typeof v === "string" ? v : JSON.stringify(v));

/** A text file read the way Python's open().read() does: \r\n and \r become \n. */
const readText = (file: string) => readFileSync(file, "utf8").replace(/\r\n?/g, "\n");
/** The file's text, or null when it isn't there. One read with no check first, so nothing can change the file between a check and the read. */
function readIfThere(file: string): string | null {
  try { return readText(file); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; }
}

/** Check the full download before choosing which lines to write. */
export function planPrints(ticker: string, oldText: string | null, text: string) {
  const newRows = rowsOf(text);
  // An index that has not printed yet has nothing to mirror. Once a file is here, an empty download is a failure.
  if (!newRows.length && oldText === null) return null;
  if (!newRows.length) fail(`${ticker}: the settlement file is empty`);
  const oldRows = oldText ? rowsOf(oldText) : [];
  const problems = check(ticker, oldRows, newRows);
  if (ticker === "MINTS") {
    // Midnight can expose the previous hour's count before the last read of the day. Wait only on new periods.
    // Check the full range above so a pending row cannot move the cutoff for a missing period.
    const held = new Set(oldRows.map((row) => at(row, 1)));
    const [header, ...lines] = splitLines(text);
    if (lines.length !== newRows.length) fail("MINTS: expected one line per settlement row");
    const ready = lines.filter((_, i) => {
      const row = newRows[i];
      return held.has(at(row, 1)) || (at(row, SETTLEMENT).trim() && at(row, PROOF_DAY).trim());
    });
    if (!ready.length) return { text: oldText, problems, oldRows, newRows };
    text = header + ready.join("");
  }
  if (oldText) text = agedOut(oldText, text);
  return { text, problems, oldRows, newRows };
}

// One documented conflict. Neither number replaces the other. Do not generalize this to unsettled rows:
// the original line, the independent recount and the exact seal are required even after the source window moves on.
const observation = "MINTS,2026-12-08,44323,,false,,Quiet,0.9,,,";
const settlement = "MINTS,2026-12-08,45107,45107,false,,Quiet,1.1,2026-12-09,979432,https://tickerz.com/api/indices/proof?day=2026-12-09";
const sealDay = "2026-12-09";
const report = "f7d88892daed5ddb4f21cd2ed7cf6394013280b8bd55052c97c337301a4c50a0";
const digest = "99b6ebce40451753d2b9ced537f0acd2efb0bbd59f088e9efe4c0cc09abe2b68";
const sha256 = (body: string | Buffer) => createHash("sha256").update(body).digest("hex");

function retainObservation(oldText: string | null, incoming: string, recount: string | null): string {
  // Pin the complete co-sign file, including its value and signature. The signature alone covers the report hash.
  if (!recount || sha256(recount) !== "c8946a16d8e641a3efd5b782e2cd2369d929ee522c47637ba7354de617f1249e") {
    throw new Error("MINTS 2026-12-08: missing or changed independent recount");
  }
  function locate(text: string, rows: Row[], expected: string, source: string) {
    const lines = splitLines(text);
    const matches = rows.flatMap((r, i) => at(r, 1) === "2026-12-08" ? [i + 1] : []);
    if (matches.length !== 1 || lines.length !== rows.length + 1 || lines[matches[0]].replace(/[\r\n]+$/, "") !== expected) {
      throw new Error(`MINTS 2026-12-08: missing, repeated or changed ${source} row`);
    }
    return { lines, index: matches[0] };
  }
  const held = locate(oldText ?? "", oldText ? rowsOf(oldText) : [], observation, "original");
  const rows = rowsOf(incoming);
  // Only the entire window moving past Dec 8 lets the source omit that day. agedOut keeps the local line.
  if (rows.length && rows.every((r) => /^\d{4}-\d{2}-\d{2}$/.test(at(r, 1)) && at(r, 1) > "2026-12-08")) return incoming;
  const fresh = locate(incoming, rows, settlement, "settlement");
  const line = held.lines[held.index];
  fresh.lines[fresh.index] = line.endsWith("\n") ? line : line + "\n";
  return fresh.lines.join("");
}

/** Validate both a downloaded seal and an already confirmed local copy against the same reviewed evidence. */
function checkMintsProof(proof: unknown) {
  const canonical = field(proof, "canonical_json"), ots = field(proof, "ots_proof_base64");
  if (field(proof, "day") !== sealDay || field(proof, "bitcoin_height") !== 979432 ||
      field(proof, "digest_sha256") !== digest || typeof canonical !== "string" || sha256(canonical) !== digest ||
      typeof ots !== "string" || sha256(Buffer.from(ots, "base64")) !== "025453b228c23568730ee9da78c9da9acb444990d0602116d64b475e850eb50a") {
    throw new Error("MINTS 2026-12-08: missing or changed 2026-12-09 proof");
  }
  const rows = JSON.parse(canonical).rows.filter((r: Json) => r.ticker === "MINTS" && r.period === "2026-12-08");
  if (rows.length !== 1 || rows[0].value !== 45107 || rows[0].revisions !== 0) {
    throw new Error("MINTS 2026-12-08: expected one unrevised settlement of 45107");
  }
}

/**
 * Seven daily proofs named the right Bitcoin block beside an earlier block's time (found Dec 28 2026). Each entry is the
 * height, the wrong time and the block's own time, read from blockstream.info and mempool.space.
 */
export const BLOCK_TIMES: Record<string, [height: number, wrong: string, right: string]> = {
  "2026-11-15": [975967, "2026-11-15T12:47:02+00:00", "2026-11-15T13:34:59+00:00"],
  "2026-11-23": [977206, "2026-11-23T13:02:50+00:00", "2026-11-23T13:08:11+00:00"],
  "2026-12-05": [978891, "2026-12-05T13:53:44+00:00", "2026-12-05T14:04:03+00:00"],
  "2026-12-07": [979161, "2026-12-07T13:04:35+00:00", "2026-12-07T13:20:56+00:00"],
  "2026-12-12": [979816, "2026-12-12T12:46:37+00:00", "2026-12-12T12:55:48+00:00"],
  "2026-12-14": [980138, "2026-12-14T13:18:02+00:00", "2026-12-14T13:26:51+00:00"],
  "2026-12-24": [981438, "2026-12-24T13:33:11+00:00", "2026-12-24T13:53:07+00:00"],
};

/** The saved proof with only its block time corrected, or null while tickerz.com still serves the wrong one. */
export function correctBlockTime(day: string, haveText: string, freshText: string): string | null {
  const [height, wrong, right] = BLOCK_TIMES[day];
  const have: unknown = JSON.parse(haveText), fresh: unknown = JSON.parse(freshText);
  for (const key of ["day", "digest_sha256", "canonical_json", "ots_proof_base64", "stamped_at", "bitcoin_height"]) {
    if (field(fresh, key) !== field(have, key)) throw new Error(`proof ${day}: ${key} is not the one saved here`);
  }
  if (field(have, "bitcoin_height") !== height) throw new Error(`proof ${day}: expected Bitcoin block ${height}`);
  const served = field(fresh, "bitcoin_block_time");
  if (served === wrong) return null;
  if (served !== right) throw new Error(`proof ${day}: Bitcoin block ${height} is ${right}, not ${str(served)}`);
  const parts = haveText.split(wrong);
  if (parts.length !== 2) throw new Error(`proof ${day}: the wrong time is not there exactly once`);
  return parts.join(right);
}

/** The SHA-256 of the forecasts file a daily proof stamps (virgil-forecasts.json in its `files`), or null when it stamps none. */
export function stampedForecasts(proof: string): string | null {
  const canonical = field(JSON.parse(proof), "canonical_json");
  const { files } = JSON.parse(typeof canonical === "string" ? canonical : "{}") as { files?: { name?: unknown; sha256?: unknown }[] };
  const stamps = (Array.isArray(files) ? files : []).filter((f) => f.name === "virgil-forecasts.json");
  return stamps.length === 1 && typeof stamps[0].sha256 === "string" ? stamps[0].sha256 : null;
}

/** Read every file and check every proof before writing the first change. The tests supply saved responses. */
export async function planMirror(read: (file: string) => string | null, download: (url: string) => Promise<string>) {
  const problems: string[] = [], changed: [string, string, string][] = [], proofDays = new Set<string>(), warnings: string[] = [];
  for (const ticker of TICKERS) {
    let incoming = await download(`/api/indices/${ticker.toLowerCase()}/history.csv`);
    const file = `prints/${ticker}.csv`;
    const oldText = read(file);
    if (ticker === "MINTS") {
      incoming = retainObservation(oldText, incoming, read(`cosigns/${report}.json`));
      proofDays.add(sealDay); // This day's proof stays required even outside the latest 14 rows.
      warnings.push("MINTS 2026-12-08: retained observation 44323 in prints/MINTS.csv. Settlement 45107 is in daily-proofs/2026-12-09.json. See README.");
    }
    const plan = planPrints(ticker, oldText, incoming);
    if (!plan) continue;
    const { text, oldRows, newRows } = plan;
    problems.push(...plan.problems);
    for (const row of newRows.slice(-14)) if (at(row, PROOF_DAY)) proofDays.add(at(row, PROOF_DAY));
    if (text !== null && text !== oldText) changed.push([file, text, `${ticker}: ${oldRows.length} to ${rowsOf(text).length} periods`]);
  }
  if (problems.length) throw new Error(problems.join("\n"));
  for (const [day, [, wrong]] of Object.entries(BLOCK_TIMES)) {
    const file = `daily-proofs/${day}.json`, haveText = read(file);
    if (haveText === null || field(JSON.parse(haveText), "bitcoin_block_time") !== wrong) continue;
    const text = correctBlockTime(day, haveText, await download(`/api/indices/proof?day=${day}`));
    if (text === null) warnings.push(`proof ${day}: tickerz.com still serves the wrong Bitcoin block time`);
    else changed.push([file, text, `proof ${day}: Bitcoin block time corrected`]);
  }
  for (const day of [...proofDays].sort()) {
    const file = `daily-proofs/${day}.json`;
    const haveText = read(file);
    const have: unknown = haveText === null ? null : JSON.parse(haveText);
    if (truthy(have) && truthy(field(have, "bitcoin_height"))) {
      if (day === sealDay) checkMintsProof(have);
      continue; // complete: only BLOCK_TIMES, above, may change a proof with its Bitcoin block
    }
    const body = await download(`/api/indices/proof?day=${day}`);
    const fresh: unknown = JSON.parse(body);
    if (day === sealDay) checkMintsProof(fresh);
    if (truthy(have) && field(fresh, "digest_sha256") !== field(have, "digest_sha256")) {
      throw new Error(`proof ${day}: digest was ${str(field(have, "digest_sha256"))}, now ${str(field(fresh, "digest_sha256"))}`);
    }
    if (truthy(have) && !truthy(field(fresh, "bitcoin_height"))) continue; // still waiting for its Bitcoin block
    changed.push([file, body.endsWith("\n") ? body : body + "\n", `proof ${day}` + (truthy(field(fresh, "bitcoin_height")) ? "" : " (Bitcoin block pending)")]);
  }
  return { changed, warnings };
}

/**
 * Virgil's forecasts as each saved proof stamps them, once, byte for byte. Every proof here without its file is asked
 * for again, newest first, so a gap closes whenever the file can be read. Three failed downloads end the run: with the
 * minute each may take, that stays inside the job's ten. Bytes that are not the stamped ones are never saved.
 */
export async function planForecasts(proofFiles: readonly string[], read: (file: string) => string | null, download: (url: string) => Promise<string>) {
  const changed: [string, string, string][] = [], warnings: string[] = [];
  let failed = 0;
  for (const name of proofFiles.filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse()) {
    const day = name.slice(0, 10), file = `sealed-forecasts/${name}`;
    const proof = read(`daily-proofs/${name}`);
    const want = proof === null || read(file) !== null ? null : stampedForecasts(proof);
    if (!want) continue;
    const body = await download(`/api/virgil/sealed?day=${day}`).catch((e: Error) => {
      failed++;
      warnings.push(`forecasts ${day}: ${e.message}`);
      return null;
    });
    if (failed === 3) break;
    if (body === null) continue;
    if (sha256(body) === want) changed.push([file, body, `forecasts ${day}`]);
    else warnings.push(`forecasts ${day}: not the file the proof stamps`);
  }
  return { changed, warnings };
}

async function main() {
  const save = ({ changed, warnings }: { changed: [string, string, string][]; warnings: string[] }) => {
    for (const warning of warnings) console.log(`::warning::${warning}`);
    for (const [file, text, note] of changed) {
      writeFileSync(path.join(ROOT, file), text);
      console.log(note);
    }
  };
  const read = (file: string) => readIfThere(path.join(ROOT, file));
  const prints = await planMirror(read, get).catch((e: Error) => fail(`Nothing was written.\n${e.message}`));
  for (const folder of ["prints", "daily-proofs", "sealed-forecasts"]) mkdirSync(path.join(ROOT, folder), { recursive: true });
  save(prints);
  if (!prints.changed.length) console.log("no new prints");
  // Only once the prints are written, so nothing about the forecasts can hold them up.
  save(await planForecasts(readdirSync(path.join(ROOT, "daily-proofs")), read, get));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
