// Public city data only. Node 24 runs this directly, with no install.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const directory = fileURLToPath(new URL("../snapshots/", import.meta.url));
const sources = [
  { code: "PERM", host: "data.nola.gov", resource: "rcm3-fn58", field: "filingdate" },
  { code: "STRPA", host: "data.nola.gov", resource: "en36-xvxg", field: "application_date" },
  { code: "ROBO", host: "data.lacity.org", resource: "hf3r-utnq", field: "bidpost" },
] as const;
type Source = typeof sources[number];
type Code = Source["code"];
type Point = [day: string, count: number];
type Series = { code: Code; resource: string; readAt: string; sourceSha256: string; rows: number; points: Point[] };
type Snapshot = { version: 1; series: Series[] };
const limit = 50_000;
const maxBytes = 4 * 1024 * 1024;
const dayOf = (iso: string) => iso.slice(0, 10);

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function validDay(day: string) {
  return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && dayOf(new Date(day).toISOString()) === day;
}

function start(day: string) {
  check(validDay(day), "Expected a UTC day in YYYY-MM-DD format");
  return dayOf(new Date(Date.parse(day) - 60 * 86_400_000).toISOString());
}

function source(code: Code) {
  const found = sources.find(s => s.code === code);
  check(found, "Unknown dataset");
  return found;
}

export function sourceUrl(code: Code, day: string) {
  const { host, resource, field } = source(code);
  const query = new URLSearchParams({
    $select: field,
    $where: `${field} >= '${start(day)}T00:00:00' AND ${field} < '${day}T00:00:00'`,
    $order: field + " ASC",
    $limit: String(limit),
  });
  return `https://${host}/resource/${resource}.json?${query}`;
}

// A Socrata floating timestamp is a local calendar date plus a time. Never shift it to another zone.
export function countDates(code: Code, day: string, bytes: Uint8Array): Point[] {
  const { field } = source(code);
  const from = start(day);
  const records: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  check(Array.isArray(records) && records.length > 0 && records.length < limit, "Empty, invalid or capped source response");
  const counts = new Map<string, number>();
  let previous = "";
  for (const row of records) {
    const stamp = row?.[field];
    check(typeof stamp === "string" && Object.keys(row).length === 1 &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}$/.test(stamp) &&
      Number.isFinite(Date.parse(stamp + "Z")) && new Date(stamp + "Z").toISOString() === stamp + "Z",
      "Invalid source timestamp or columns");
    const date = dayOf(stamp);
    check(date >= from && date < day && stamp >= previous, "Source timestamp out of range or order");
    previous = stamp;
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  return [...counts];
}

async function readBytes(response: Response) {
  check(response.status === 200 && response.body, "Publisher HTTP " + response.status);
  check(/^application\/json(?:;|$)/i.test(response.headers.get("content-type") ?? ""), "Expected publisher JSON");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error("Source exceeds byte limit");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, size);
}

// The recount may ask for an earlier window. Only today's read is eligible to be saved.
export async function collect(day: string, get: typeof fetch = fetch, now = () => new Date()) {
  const series: Series[] = [];
  for (const { code, resource } of sources) {
    try {
      const response = await get(sourceUrl(code, day), {
        headers: { Accept: "application/json", "User-Agent": "tickerz-agent/snapshots" },
        redirect: "error", signal: AbortSignal.timeout(25_000),
      });
      const bytes = await readBytes(response);
      const readAt = now().toISOString();
      const points = countDates(code, day, bytes);
      const sourceSha256 = createHash("sha256").update(bytes).digest("hex");
      series.push({ code, resource, readAt, sourceSha256, rows: points.reduce((n, p) => n + p[1], 0), points });
    } catch (e) {
      const reason = e instanceof SyntaxError ? "Invalid JSON" : e instanceof Error ? e.message : "Read failed";
      throw new Error(code + ": " + reason);
    }
  }
  return series;
}

export function validate(snapshot: Snapshot, day: string) {
  const from = start(day);
  check(snapshot.version === 1 && Array.isArray(snapshot.series) && snapshot.series.length === sources.length, "Incomplete snapshot");
  for (const [i, s] of snapshot.series.entries()) {
    check(s.code === sources[i].code && s.resource === sources[i].resource, "Unexpected source");
    check(typeof s.readAt === "string" && dayOf(s.readAt) === day && Number.isFinite(Date.parse(s.readAt)) &&
      new Date(s.readAt).toISOString() === s.readAt, "Invalid read time or crossed UTC midnight");
    check(typeof s.sourceSha256 === "string" && /^[\da-f]{64}$/.test(s.sourceSha256), "Invalid source hash");
    check(Array.isArray(s.points) && s.points.length > 0 && s.points.length <= 60, "Missing or excessive points");
    let previous = "";
    let total = 0;
    for (const point of s.points) {
      check(Array.isArray(point) && point.length === 2, "Invalid point");
      const [date, count] = point;
      check(validDay(date) && date >= from && date < day && date > previous, "Invalid date or order");
      check(Number.isSafeInteger(count) && count > 0, "Invalid count");
      previous = date;
      total += count;
    }
    check(total === s.rows && total < limit, "Invalid row total");
  }
}

function readDay(dir: string, day: string) {
  check(validDay(day), "Invalid snapshot date");
  const text = readFileSync(path.join(dir, day + ".json"), "utf8");
  const snapshot: Snapshot = JSON.parse(text);
  validate(snapshot, day);
  return { snapshot, text };
}

export function verifyArchive(dir: string) {
  const days = readdirSync(dir).filter(name => name.endsWith(".json") && name !== "latest.json").sort().map(name => name.slice(0, -5));
  const latest = days.at(-1);
  check(latest, "No dated snapshots");
  for (const day of days) {
    const { text } = readDay(dir, day);
    if (day === latest) check(readFileSync(path.join(dir, "latest.json"), "utf8") === text, "Latest differs from newest dated file");
  }
  return latest;
}

export async function refresh(dir: string, get: typeof fetch = fetch, now = () => new Date()) {
  const day = dayOf(now().toISOString());
  if (existsSync(dir) && readdirSync(dir).some(name => name.endsWith(".json"))) {
    const last = verifyArchive(dir);
    check(last <= day, "Archive is ahead of the clock");
    if (last === day) return false;
  }
  const snapshot: Snapshot = { version: 1, series: await collect(day, get, now) };
  validate(snapshot, day);
  // Read and validate all three before creating any file. A dated file is never replaced.
  const text = JSON.stringify(snapshot, null, 2).replace(/\[\s+"(\d{4}-\d{2}-\d{2})",\s+(\d+)\s+\]/g, '["$1", $2]') + "\n";
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, day + ".json"), text, { flag: "wx" });
  const temp = path.join(dir, ".latest-" + process.pid);
  writeFileSync(temp, text, { flag: "wx" });
  renameSync(temp, path.join(dir, "latest.json"));
  return true;
}

async function main() {
  const [action, date, ...extra] = process.argv.slice(2);
  check(!extra.length && (action === "check" || (date === undefined && (action === "verify" || action === "refresh"))),
    "Usage: node scripts/source-snapshots.ts verify | check [YYYY-MM-DD] | refresh");
  if (action === "refresh") console.log(await refresh(directory) ? "Saved all three datasets." : "Already saved today.");
  const latest = verifyArchive(directory);
  console.log("Archive verified through " + latest);
  if (action !== "check") return;
  const day = date ?? latest;
  const { snapshot } = readDay(directory, day);
  const fresh = await collect(day);
  for (const [i, saved] of snapshot.series.entries()) {
    const current = fresh[i];
    const sameBytes = saved.sourceSha256 === current.sourceSha256;
    const old = new Map(saved.points);
    const next = new Map(current.points);
    console.log(saved.code, sourceUrl(saved.code, day), sameBytes ? "SHA-256 matches" : "Source bytes changed");
    if (!sameBytes) process.exitCode = 1;
    for (const d of [...new Set([...old.keys(), ...next.keys()])].sort()) {
      if (old.get(d) === next.get(d)) continue;
      console.log(d, old.get(d) ?? "missing", "->", next.get(d) ?? "missing");
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((e: Error) => { console.error(e.message); process.exitCode = 1; });
}
