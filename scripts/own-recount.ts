/**
 * Count Tickerz's signed numbers again from their sources, and sign the ones you agree with under a key of your own.
 *
 *   npm run own-recount -- --new-key FILE
 *   npm run own-recount -- TICKER[:YYYY-MM-DD] ... --key FILE --contact EMAIL_OR_URL [--out recounts]
 *
 * RECOUNT_KEY (the key file's text) can stand in for --key, and RECOUNT_CONTACT for --contact: every request to a source
 * says who is asking, and that is you. $MINTS reads the public Solana RPC unless SOLANA_RPC_URL is set.
 *
 * It writes OUT/<your key's address>/{cosigns,disputes,late,finals}/<report hash>.json, the files Tickerz's own recount
 * writes, and never writes over one. A final report is signed only after its number was counted and every check of
 * Tickerz's own recount held (oracle/src/lib/oracle/cosign.ts cosignFinal), one a period.
 *
 * A number this key counted once is never signed with another value, whichever report brings it. Every file of the key is read
 * first, and one it did not write stops the run, as another run with the same key does.
 *
 * Exit 0: everything was looked at and equal. 1: a problem, listed under PROBLEMS. 2: bad arguments, key or index.
 * own-recount/README.md says what a signature shows and what it does not.
 */
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { fields } from "../evm/settle";
import { countFile, FINALS_DIR, RECOUNT_DIRS, signFinals } from "../oracle/scripts/cosign";
import { indexByTicker } from "../oracle/src/lib/indices/registry";
import { offRule, recount, rowsCompared, type CountFile, type FinalFile } from "../oracle/src/lib/oracle/cosign";
import { FAMILY, RECOUNTED } from "../oracle/src/lib/oracle/coverage";
import { decideRecount, lateRecount, recountIsLate } from "../oracle/src/lib/oracle/late";
import { takenBack } from "../oracle/src/lib/oracle/renew";
import { checkReport, COSIGN_PREFIX, cosign, FIRST_PUBLISHER, recountIsOf, SOLANA_PUBLISHER, verifyEnvelope, verifySigned, type Report, type ReportEnvelope } from "../oracle/src/lib/oracle/report";
import { base58Encode, keypairFromSecret } from "../oracle/src/lib/solanaTx";
import { COSIGNER } from "../src/receipt";
import { isCalendarDay } from "../src/seal";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = `npm run own-recount -- --new-key FILE
npm run own-recount -- TICKER[:YYYY-MM-DD] ... --key FILE --contact EMAIL_OR_URL [--out recounts]`;
const SITE = "https://tickerz.com";
/** Numbers looked at in one run. */
const MOST = 50;
/** From the start of a run: no Solana day is read past the first, and no final report asked for past the second. */
const COUNT_MS = 15 * 60_000, FINALS_MS = 20 * 60_000;

/** A line for the screen or a job's log. GitHub's runner takes "::" at the start of a line and "##[" anywhere as commands. */
const plain = (text: string) => text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "?").replaceAll("##[", "## [");
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 80);

export type Wanted = { ticker: string; period: string | null };
/** What a test puts in place of the network, the clock and Tickerz's key. */
export type Net = { site?: typeof fetch; source?: typeof fetch; now?: () => number; pauseMs?: number; solanaRpc?: string; publisher?: string };

type Mine = { signed: (CountFile | FinalFile)[]; counts: Map<string, Set<string>> };

/** What this key wrote in earlier runs: its signatures, and each value it counted for a number. Throws at a file it did not write. */
function history(folder: string, me: string): Mine {
  const signed: Mine["signed"] = [], counts: Mine["counts"] = new Map();
  for (const kind of [...RECOUNT_DIRS, FINALS_DIR]) {
    const dir = path.join(folder, kind);
    for (const name of existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")) : []) {
      let f: (CountFile | FinalFile) & { recounted?: string } | null = null;
      try { f = JSON.parse(readFileSync(path.join(dir, name), "utf8")); } catch { /* said below */ }
      const signs = kind === "cosigns" || kind === FINALS_DIR, value = signs ? f?.value : f?.recounted;
      if (!f || !/^[0-9a-f]{64}\.json$/.test(name) || `${f.report_hash}.json` !== name || typeof f.ticker !== "string" || typeof f.period !== "string" || typeof value !== "string"
        || (signs && (f.by !== me || !verifySigned(f.report_hash, f, COSIGN_PREFIX)))) throw new Error(`${kind}/${name} is not a file this key wrote`);
      if (kind === FINALS_DIR) signed.push(f);
      const n = `$${f.ticker} ${f.period}`;
      counts.set(n, (counts.get(n) ?? new Set()).add(value));
    }
  }
  return { signed, counts };
}

/** One run at a time with a key: two at once could each sign another final report for the same period. */
export async function run(wanted: readonly Wanted[], out: string, secret: string, contact: string, say: (line: string) => void, net: Net = {}): Promise<string[]> {
  const me = keypairFromSecret(secret).address, folder = path.join(out, me), lock = path.join(folder, ".lock");
  const stopped = (why: string) => { const line = plain(`${why}. Nothing was counted or signed`); say(line); return [line]; };
  mkdirSync(folder, { recursive: true });
  try { writeFileSync(lock, "", { flag: "wx" }); } catch { return stopped(`Another run holds ${lock}, or one was stopped halfway. If none is running, delete that file`); }
  try {
    let mine: Mine;
    try { mine = history(folder, me); } catch (e) { return stopped(e instanceof Error ? e.message : "The folder could not be read"); }
    return await count(mine, wanted, folder, secret, contact, say, net);
  } finally { rmSync(lock, { force: true }); }
}

/** Counts and signs what was asked for, and gives back the problems. */
async function count(mine: Mine, wanted: readonly Wanted[], folder: string, secret: string, contact: string, say: (line: string) => void, net: Net): Promise<string[]> {
  const { now = Date.now, pauseMs = 300, publisher = SOLANA_PUBLISHER, solanaRpc = "https://api.mainnet-beta.solana.com" } = net;
  const started = Date.now(), problems: string[] = [];
  const tell = (line: string) => say(plain(line));
  const problem = (line: string) => { problems.push(plain(line)); tell(line); };
  /** Only a hash becomes a path: tickerz.com sends what is asked for here. */
  const on = (kind: string, hash: unknown) => typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash) && existsSync(path.join(folder, kind, `${hash}.json`));
  const write = (kind: string, hash: string, body: object) => {
    mkdirSync(path.join(folder, kind), { recursive: true });
    writeFileSync(path.join(folder, kind, `${hash}.json`), `${JSON.stringify(body, null, 2)}\n`, { flag: "wx" });
  };

  // The readers name Tickerz's address, in a header and in PubMed's in the URL too. This traffic is yours.
  const source = ((url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("user-agent", `own-recount (${contact})`);
    return (net.source ?? fetch)(String(url).replace("tool=tickerz&", "tool=own-recount&").replace("desk@tickerz.com", encodeURIComponent(contact)), { ...init, headers });
  }) as typeof fetch;
  const ask = async (at: string): Promise<unknown> => {
    await new Promise((done) => setTimeout(done, pauseMs));
    const r = await (net.site ?? fetch)(`${SITE}${at}`, { headers: { "user-agent": "tickerz-open/own-recount" }, signal: AbortSignal.timeout(20_000) });
    if (r.status !== 200) throw new Error(`tickerz.com answered ${r.status}`);
    return r.json();
  };

  // What to look at: the periods named, then the newest signed ones of each index named without a period.
  const list = wanted.filter((w) => w.period), open = wanted.filter((w) => !w.period).map((w) => w.ticker);
  if (open.length) {
    let numbers: Wanted[] = [];
    try {
      numbers = ((await ask("/api/oracle/signed?limit=200")) as { numbers: Wanted[] }).numbers.filter((n) => open.includes(n.ticker) && typeof n.period === "string");
    } catch (e) { problem(`The list of signed numbers was not read (${reason(e)})`); }
    list.push(...numbers.map(({ ticker, period }) => ({ ticker, period })), ...open.filter((t) => !numbers.some((n) => n.ticker === t)).map((ticker) => ({ ticker, period: null })));
  }
  const name = (w: { ticker: string; period: string | null }) => `$${w.ticker} ${w.period ?? "newest"}`;
  const signed = new Set(mine.signed.filter((f) => (f.publisher ?? FIRST_PUBLISHER) === publisher).map(name));
  /** Another value this key counted for the number, in this run or an earlier one. */
  const otherCount = (n: string, value: string) => [...(mine.counts.get(n) ?? [])].find((v) => v !== value);
  const keep = (n: string, value: string) => mine.counts.set(n, (mine.counts.get(n) ?? new Set()).add(value));
  const left = [...new Map(list.map((w) => [name(w), w])).values()].filter((w) => !signed.has(name(w)));

  /** Each report read in this run, by its number, and null for one that could not be read. */
  const read = new Map<string, ReportEnvelope | null>();
  let counted = 0;
  const look = async (w: Wanted) => {
    read.set(name(w), null);
    const env = (await ask(`/api/indices/${w.ticker.toLowerCase()}/report${w.period ? `?period=${encodeURIComponent(w.period)}` : ""}`)) as ReportEnvelope, r = env.report;
    if (r.ticker !== w.ticker || (w.period && r.period !== w.period)) return problem(`${name(w)}: tickerz.com sent the report of another number`);
    const v = verifyEnvelope(env, { publisher }), n = name(r);
    if (!v.ok) return problem(`${n}: not a report Tickerz signed (${v.reason})`);
    if (r.status === "corrected") return tell(`${n}: a correction, and no recount signs one`);
    if (r.agreement === "record") return tell(`${n}: signed from the record, not from a count`);
    // One that says final and names no provisional report would be signed here as it stands, with no other check.
    if (r.status !== (r.finalizes ? "final" : "provisional")) return problem(`${n}: neither a provisional nor a final report`);
    if (!recountIsOf(env)) return problem(`${n}: the final report is not of the number it names`);
    checkReport(r);
    // A final report on it would use up the one signature this period gets, and pay nothing (evm/settle.ts, and the contracts).
    try { fields(env); } catch { return problem(`${n}: not in the one form a report has`); }
    if (Date.parse(r.published_at) < r.period_start * 1000) return problem(`${n}: dated before its period began`);
    read.set(n, env);
    // Never the final report itself: what is counted, and dated, is the provisional one it came from.
    const hash = r.finalizes ?? env.hash, was: Report = r.finalizes ? { ...r, status: "provisional", finalizes: null, published_at: env.provisional_at! } : r;
    // Counted before. The source may have moved since, so it is not asked again.
    if (on("cosigns", hash)) return tell(`${n}: counted before, and equal`);
    if (on("disputes", hash) || on("late", hash)) return problem(`${n}: counted before, and your count was another number`);
    if (offRule(r)) return problem(`${n}: not the rule in this copy. Update your copy, or do not trust this number`);
    if (takenBack(was)) return tell(`${n}: Tickerz took this number back, so it is not signed`);
    // By number and not by report: the same number can come in a new report, after its source has moved.
    const before = otherCount(n, was.value);
    if (before !== undefined) return problem(`${n}: you counted ${before} before, and this report says ${was.value}. Not counted again, and not signed`);
    const c = await recount(was, { fetchImpl: source, solanaRpc, solanaStopAt: started + COUNT_MS, now: now() }).catch((e: unknown) => ({ value: null, how: "", error: reason(e) }));
    if (c.value === null) return problem(`${n}: no count (${c.error ?? "unknown"}), nothing written`);
    counted++;
    keep(n, c.value);
    const at = now(), decision = decideRecount(c.value, was.value, recountIsLate(was, at)), rows = rowsCompared(was, c);
    if (decision === "cosigned") {
      write("cosigns", hash, countFile({ ...env, report: was, hash }, { cosignature: cosign(hash, secret), how: c.how }, new Date(at).toISOString()));
      return tell(`${n}: counted ${c.value}, equal`);
    }
    if (decision === "late") write("late", hash, { ...lateRecount(hash, was, was.value, c.value, c.how, at), ...(rows ? { rows } : {}) });
    else write("disputes", hash, { report_hash: hash, ticker: r.ticker, period: r.period, signed: was.value, recounted: c.value, how: c.how, error: null, at: new Date(at).toISOString(), ...(rows ? { rows } : {}) });
    problem(`${n}: your count is ${c.value}, Tickerz signed ${was.value}${decision === "late" ? ". You counted late, so the source may have changed since" : ""}`);
  };
  for (const w of left.slice(0, MOST)) {
    try { await look(w); } catch (e) { problem(`${name(w)}: not looked at (${reason(e)})`); }
  }
  if (left.length > MOST) problem(`${left.length - MOST} more were not looked at. Name a period to reach one`);

  /** Final reports asked for because this key counted the number in an earlier run. */
  const owed = new Set<string>(), split = new Set<string>();
  let last = "";
  const fetched = async (c: { ticker: string; period: string; value: string }) => {
    const n = name(c), other = otherCount(n, c.value);
    if (other !== undefined) {
      if (!split.has(n)) problem(`${n}: you counted both ${c.value} and ${other}, so no final report is signed`);
      split.add(n);
      return null;
    }
    if (!read.has(n)) {
      read.set(n, null);
      owed.add(n);
      try { read.set(n, (await ask(`/api/indices/${c.ticker.toLowerCase()}/report?period=${encodeURIComponent(c.period)}`)) as ReportEnvelope); } catch (e) { problem(`${n}: final report not read (${reason(e)})`); }
    }
    return read.get(n) ?? null;
  };
  // Every owed report is read first, and nothing is signed. Then all are signed at one time, taken after the last was read:
  // a file dated before its signature was made could make one that missed a deadline count (evm/recounts.ts).
  await signFinals(folder, secret, now(), async (c) => { await fetched(c); return null; }, (line) => { last = line; }, publisher, started + FINALS_MS);
  const finals = await signFinals(folder, secret, now(), async (c) => (read.has(name(c)) ? fetched(c) : null), (line) => { if (line.includes(": ")) tell(`$${line}`); }, publisher);
  if (last.includes("not asked for")) problem(last);
  for (const [n, env] of read)
    if (env?.report?.status === "final" && !split.has(n) && !on(FINALS_DIR, env.hash) && (owed.has(n) || on("cosigns", env.report.finalizes))) problem(`${n}: final, and not signed`);

  if (problems.length) { say("PROBLEMS"); problems.forEach(say); }
  tell(`Counted ${counted}, signed ${finals} final, ${problems.length} problems. ${folder}`);
  return problems;
}

function stop(message: string): never {
  console.error(message);
  process.exit(2);
}

function newKey(file: string): never {
  let folder: string;
  try { folder = realpathSync.native(path.dirname(path.resolve(file))); } catch { stop("There is no such folder. Nothing was written"); }
  const from = path.relative(realpathSync.native(ROOT), folder);
  if (!path.isAbsolute(from) && from.split(path.sep)[0] !== "..") stop("Keep the key outside this folder");
  const jwk = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" }), publicKey = Buffer.from(jwk.x!, "base64url");
  try {
    writeFileSync(path.resolve(file), JSON.stringify([...Buffer.from(jwk.d!, "base64url"), ...publicKey]), { flag: "wx", mode: 0o600 });
  } catch (e) {
    stop((e as NodeJS.ErrnoException).code === "EEXIST" ? "That file exists. Nothing was written" : "The file could not be written");
  }
  console.log(`Your recount key: ${base58Encode(publicKey)}\nKeep ${file} secret. Use it for nothing else, and never send money to it.`);
  process.exit(0);
}

function readArgs() {
  try {
    return parseArgs({ allowPositionals: true, options: { "new-key": { type: "string" }, key: { type: "string" }, contact: { type: "string" }, out: { type: "string", default: "recounts" } } });
  } catch { return stop(USAGE); } // Never the error: it repeats what was typed, and that can be a secret.
}

async function main() {
  const typed = process.env.RECOUNT_KEY;
  delete process.env.RECOUNT_KEY;
  const { values, positionals } = readArgs(), words = positionals.flatMap((s) => s.split(/[\s,]+/)).filter(Boolean);
  if (values["new-key"] !== undefined) return words.length || !values["new-key"] ? stop(USAGE) : newKey(values["new-key"]);

  const wanted = words.map((w): Wanted => {
    const [ticker = "", period = null, more] = w.replace(/^\$/, "").toUpperCase().split(":");
    return !/^[A-Z0-9.]{2,20}$/.test(ticker) || (period !== null && !isCalendarDay(period)) || more !== undefined ? stop(USAGE) : { ticker, period };
  });
  if (!wanted.length) stop(USAGE);
  for (const { ticker } of wanted) {
    if (!RECOUNTED.includes(ticker)) stop(`$${ticker} is not recounted from its source, so there is nothing to count again`);
    if (FAMILY[indexByTicker(ticker)!.fetch.kind] === "senses") stop(`$${ticker} is counted by Tickerz's own job in this repo. Your count would read Tickerz's answer back`);
  }

  if (values.key === undefined && typed === undefined) stop(USAGE);
  let secret = "", address = "";
  try {
    secret = values.key === undefined ? typed! : readFileSync(values.key, "utf8");
    address = keypairFromSecret(secret).address;
  } catch { stop("The recount key could not be read"); } // Never the error: a secret pasted after --key would be in it.
  if (address === COSIGNER || address === SOLANA_PUBLISHER) stop("That is a Tickerz key. This is for your own");
  const contact = (values.contact ?? process.env.RECOUNT_CONTACT ?? "").trim();
  if (!/^[\x20-\x7e]{3,200}$/.test(contact)) stop("--contact takes your email address or web page: each source is told who is asking");

  const problems = await run(wanted, values.out, secret, contact, console.log, { solanaRpc: process.env.SOLANA_RPC_URL || undefined });
  process.exitCode = problems.length ? 1 : 0;
}

// Run as a script only: the test imports run().
if (path.basename(process.argv[1] ?? "") === "own-recount.ts") main().catch((e) => { console.error(plain(reason(e))); process.exit(1); });
