/**
 * Writes the signature log (src/signature-log.ts), as .github/workflows/signature-log.yml runs it after each
 * recount. It holds no key: it reads every signed report from tickerz.com (GET /api/oracle/reports) and the recount's
 * signatures in cosigns/ and finals/, checks each one, and writes the new ones to signatures/<time>.txt with an
 * OpenTimestamps proof beside it. It also asks the calendars to finish earlier proofs once Bitcoin holds them.
 *
 *   npx tsx scripts/signature-log.ts write [--out .] [--base https://tickerz.com]
 *   npm run logged                       check the whole log, and that a Bitcoin block holds each file
 *   npm run logged -- <report hash>      when the signatures on one report were logged
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { COSIGNER } from "../src/receipt";
import { check, next, refused, sha256, type Line, type LogFile, type Signers } from "../src/signature-log";
import { bitcoinBlockTime, bitcoinHeight, parseOts, serializeOts, stamp, upgrade, type OtsFile, type OtsOptions } from "../oracle/src/lib/ots";
import { CLOSED_PUBLISHERS, reportHash, SOLANA_PUBLISHER, type Report } from "../oracle/src/lib/oracle/report";

/** A closed key stays: the log holds what it signed. Which of that still counts is for KEYS.md. */
export const SIGNERS: Signers = { publisher: [SOLANA_PUBLISHER, ...CLOSED_PUBLISHERS.map((k) => k.key)], recount: [COSIGNER] };
const UA = { "user-agent": "tickerz-open/signature-log" };
/** The job runs every day, so a report first seen this long after the time it gives is said out loud: it may be backdated. */
export const LATE_HOURS = 48;

/** A warning in the run. Text from outside never starts a line of its own, where the runner would read it as a command. */
const warning = (text: string) => `::warning::${text.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").slice(0, 300)}`;
const why = (e: unknown) => (e instanceof Error ? e.message : "failed");

export const read = (dir: string): LogFile[] =>
  existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".txt")).map((name) => ({ name, text: readFileSync(path.join(dir, name), "utf8") })) : [];

/** The recount's signatures on file here: on provisional reports in cosigns/, on final ones in finals/. */
export const recounts = (out: string): Line[] =>
  ["cosigns", "finals"].map((d) => path.join(out, d)).filter((d) => existsSync(d)).flatMap((dir) => readdirSync(dir).filter((n) => n.endsWith(".json")).map((n): Line => {
    const c = JSON.parse(readFileSync(path.join(dir, n), "utf8")) as { report_hash: string; by: string; signature: string };
    return { kind: "recount", hash: c.report_hash, by: c.by, signature: c.signature };
  }));

/** What a run uses: the network, the clock and the keys. Tests hand in their own. */
export type Net = { fetchImpl?: typeof fetch; ots?: OtsOptions; now?: Date; pauseMs?: number; signers?: Signers };

/** One entry of GET /api/oracle/reports. `report` is null for a number Tickerz no longer serves; its hash and signature stay. */
type Listed = { hash: string; report: Report | null; signature: { by: string; signature: string } };

/**
 * The publisher's signatures the log does not hold. It reads the whole list every time, a page at a time: a report put
 * in with an old date, or stored out of order, is seen as well. An entry that does not check out is said and left out,
 * and a page that cannot be read ends the read; both are asked for again by the next run.
 */
export async function publisherLines(base: string, held: ReadonlySet<string>, first: boolean, say: (s: string) => void, { fetchImpl = fetch, now = new Date(), pauseMs = 300, signers = SIGNERS }: Net = {}): Promise<{ lines: Line[]; failed: number }> {
  const lines = new Map<string, Line>(), finals = new Map<string, string>();
  let failed = 0;
  const one = (n: Listed) => {
    const line: Line = { kind: "publisher", hash: n.hash, by: n.signature.by, signature: n.signature.signature }, r = n.report;
    const bad = refused(line, signers) ?? (r && reportHash(r) !== n.hash ? "another_report" : null);
    if (bad) throw new Error(bad);
    if (r?.status === "final") {
      // One under each publisher key: a number signed again with a new key has its own final.
      const what = `${r.ticker} ${r.period}`, period = `${what} ${r.publisher}`, other = finals.get(period);
      if (other && other !== n.hash) say(warning(`${what}: two final reports are signed, ${other} and ${n.hash}`));
      finals.set(period, n.hash);
    }
    if (held.has(n.hash) || lines.has(n.hash)) return;
    const hours = r ? (now.getTime() - Date.parse(r.published_at)) / 3_600_000 : 0;
    if (!first && hours > LATE_HOURS) say(warning(`${r!.ticker} ${r!.period} ${n.hash}: says it was signed ${Math.round(hours)} hours ago, and is new here`));
    lines.set(n.hash, line);
  };
  try {
    const seen = new Set<string>();
    for (let after: string | null = null; ; ) {
      const r = await fetchImpl(`${base}/api/oracle/reports?limit=200${after ? `&after=${encodeURIComponent(after)}` : ""}`, { headers: UA, signal: AbortSignal.timeout(30_000) });
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      const page = (await r.json()) as { reports: Listed[]; next: string | null };
      if (!Array.isArray(page.reports) || (!after && !page.reports.length)) throw new Error("not a list of reports");
      for (const n of page.reports) {
        try { one(n); } catch (e) { failed++; say(warning(`${String(n?.hash).slice(0, 64)}: not logged (${why(e)})`)); }
      }
      if (page.next === null) break;
      // A list that sends us round again would never end.
      if (typeof page.next !== "string" || seen.has(page.next)) throw new Error("the list does not go on");
      seen.add(after = page.next);
      await new Promise((done) => setTimeout(done, pauseMs));
    }
  } catch (e) {
    failed++;
    say(warning(`the list of signed reports was not read to its end (${why(e)})`));
  }
  return { lines: [...lines.values()], failed };
}

/** A file's proof, which is of that file and no other. */
function proofOf(dir: string, f: LogFile): OtsFile {
  const proof = parseOts(readFileSync(path.join(dir, `${f.name}.ots`)));
  if (Buffer.from(proof.timestamp.msg).toString("hex") !== sha256(f.text)) throw new Error("the proof is of another file");
  return proof;
}

/** One run. Returns how many things it could not do; whatever it could is written first. */
export async function write(out: string, base: string, say: (s: string) => void, net: Net = {}): Promise<number> {
  const { ots, now = new Date(), signers = SIGNERS } = net, dir = path.join(out, "signatures"), files = read(dir), held = check(files, signers);
  mkdirSync(dir, { recursive: true });
  const names = new Set(readdirSync(dir));
  let failed = 0;
  // Earlier proofs first: a calendar holds a promise until Bitcoin does, a few hours later.
  for (const f of files) {
    const at = path.join(dir, `${f.name}.ots`);
    if (!names.has(`${f.name}.ots`)) { writeFileSync(at, await stamp(Buffer.from(sha256(f.text), "hex"), ots)); say(`${f.name}: stamped`); continue; }
    let proof: OtsFile;
    // A proof that cannot be read, or is of another file, is made again. The files after this one prove it too.
    try { proof = proofOf(dir, f); } catch (e) { failed++; say(warning(`${f.name}: stamped again, its proof was no good (${why(e)})`)); writeFileSync(at, await stamp(Buffer.from(sha256(f.text), "hex"), ots)); continue; }
    if (bitcoinHeight(proof.timestamp) !== null) continue;
    const { file, changed, refused: bad } = await upgrade(proof, ots);
    // A calendar whose block does not hold the path is left out and asked again tomorrow. The other calendars still count.
    for (const r of bad) { failed++; say(warning(`${f.name}: ${r.calendar} gave a path that was not kept (${r.why})`)); }
    const height = bitcoinHeight(file.timestamp);
    if (!changed || height === null) continue;
    // Kept only when the block holds it, read back as it is saved. Until then the promise stays, and every calendar is asked again tomorrow.
    try {
      const bytes = serializeOts(file);
      if ((await bitcoinBlockTime(parseOts(bytes), ots, height)) === null) throw new Error("no block");
      writeFileSync(at, bytes);
      say(`${f.name}: Bitcoin block ${height}`);
    } catch (e) { failed++; say(warning(`${f.name}: the finished proof did not check out (${why(e)})`)); }
  }
  const mine = new Set([...held.values()].filter((x) => x.line.kind === "publisher").map((x) => x.line.hash));
  const found = await publisherLines(base, mine, files.length === 0, say, { ...net, now }), good: Line[] = [];
  failed += found.failed;
  for (const l of recounts(out)) {
    const bad = refused(l, signers);
    if (bad) { failed++; say(warning(`${l.hash}: the recount's signature is not logged (${bad})`)); } else good.push(l);
  }
  const f = next(files, [...found.lines, ...good], signers, now);
  if (!f) say("no new signatures");
  else {
    const proof = await stamp(Buffer.from(sha256(f.text), "hex"), ots);
    writeFileSync(path.join(dir, f.name), f.text);
    writeFileSync(path.join(dir, `${f.name}.ots`), proof);
    say(`${f.name}: ${f.text.split("\n").length - 4} new signatures`);
  }
  return failed;
}

/** Checks the log on this machine, and asks a public Bitcoin explorer for each block. Returns whether all of it checks out. */
export async function logged(out: string, hash: string | undefined, say: (s: string) => void, { ots, signers = SIGNERS }: Net = {}): Promise<boolean> {
  const dir = path.join(out, "signatures"), files = read(dir), held = check(files, signers);
  const found = hash ? [...held.values()].filter((x) => x.line.hash === hash) : [];
  if (hash && !found.length) { say(`${hash}: not in the log`); return false; }
  let ok = true;
  for (const f of hash ? files.filter((x) => found.some((y) => y.file === x.name)) : files) {
    const what = hash ? found.filter((x) => x.file === f.name).map((x) => x.line.kind).join(" and ") : `${f.text.split("\n").length - 4} signatures`;
    try {
      const proof = proofOf(dir, f), height = bitcoinHeight(proof.timestamp), t = height === null ? null : await bitcoinBlockTime(proof, ots, height);
      say(`${f.name}: ${what}, ${t === null ? "not in a Bitcoin block yet" : `in Bitcoin block ${height}, ${new Date(t * 1000).toISOString().slice(0, 16)}Z`}`);
    } catch (e) { ok = false; say(`${f.name}: ${what}, and its Bitcoin proof does not check out (${why(e)})`); }
  }
  if (!hash) say(`${held.size} signatures in ${files.length} files, every signature checked`);
  return ok;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values: v, positionals: [word] } = parseArgs({ allowPositionals: true, options: { out: { type: "string", default: "." }, base: { type: "string", default: "https://tickerz.com" } } });
  if (word && word !== "write" && !/^[0-9a-f]{64}$/.test(word)) throw new Error("give a report hash, 64 hex characters");
  if (word === "write") {
    const failed = await write(v.out, v.base, console.log);
    // The workflow commits what was written, and then fails when something was not.
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `failed=${failed}\n`);
    else if (failed) process.exitCode = 1;
  } else if (!(await logged(v.out, word, console.log))) process.exitCode = 1;
}
