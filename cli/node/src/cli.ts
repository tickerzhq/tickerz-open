#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { ANSI, HELP, PLAIN, USER_AGENT, VERSION, amount, num, periodWords, renderIndex, renderList, slugOf, type Index, type ListEntry, type Paint } from "./core.js";
import { OPERATIONS, PaymentRequiredError, ResponseValidationError, responseKind, Tickerz, TickerzError, type FetchLike, type OperationId } from "./index.js";
import { CLOSE_KEY, RECEIPT_SCHEMA, RECOUNT_KEYS, checkReceipt, confirmReceipt, holdsForecast, readJson, shapeProblem, unmet, type ReadUrl, type ReceiptOptions } from "./receipt.js";
import { aliases } from "./response.js";

/** The fetch the CLI uses; the tests pass their own, so no test reaches tickerz.com. */
export type Fetcher = FetchLike;

type IO = {
  fetcher: Fetcher; out: (s: string) => void; bytes?: (b: Uint8Array) => void; err: (s: string) => void; color: boolean; baseUrl?: string;
  /** Standard input as text, for "verify -". */
  stdin?: () => string;
  /** Waits this many seconds; the tests pass their own. */
  sleep?: (seconds: number) => Promise<void>;
};

const VALUE_FLAGS = ["period", "class", "limit", "body", "base-url", "series", "rule", "require", "save", "every", "timeout"];

/** What is wrong with a command's flags and words, or null. A flag dropped without a word would leave a check unmade. */
function misuse({ words, flags }: Command, most: number, known: string[]): string | null {
  if (flags.twice) return `--${flags.twice} is given twice`;
  for (const [k, v] of Object.entries(flags)) {
    if (!["json", "base-url", ...known].includes(k)) return `--${k} is not a flag of this command`;
    if (VALUE_FLAGS.includes(k) ? typeof v !== "string" || !v.trim() : v !== true) return VALUE_FLAGS.includes(k) ? `--${k} needs a value` : `--${k} takes no value`;
  }
  return words.length > most ? `"${words[most]}" is one word too many` : null;
}

/** --name value and --name=value flags, and the words left over. */
function parse(argv: string[]): { words: string[]; flags: Record<string, string | true> } {
  const words: string[] = [], flags: Record<string, string | true> = Object.create(null);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h") flags.help = true;
    else if (a === "-v") flags.version = true;
    else if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split(/=(.*)/s);
      if (k in flags) flags.twice = k; // the last would win, and a check asked for would not be made
      if (v !== undefined) flags[k] = v;
      else if (VALUE_FLAGS.includes(k) && i + 1 < argv.length) flags[k] = argv[++i];
      else flags[k] = true;
    } else words.push(a);
  }
  return { words, flags };
}

const OPS = Object.keys(OPERATIONS) as OperationId[];

const short = (s: string, n = 80): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length <= n ? t : `${t.slice(0, n - 1).replace(/\s+\S*$/, "")}...`; };

function renderBoard(body: { updated_at?: string; assets?: Array<{ symbol: string; name: string; class?: string; score?: number | null; move_24h?: number; vol_mult?: number | null }> }, cls: string | undefined, paint: Paint): string[] {
  const rows = (body.assets ?? []).filter((a) => !cls || a.class === cls).filter((a) => typeof a.score === "number").sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 15);
  if (!rows.length) return [paint.dim("No scored assets right now.")];
  const sw = Math.max(...rows.map((r) => r.symbol.length)) + 1;
  const out = rows.map((r) => {
    const mv = typeof r.move_24h === "number" ? `${r.move_24h >= 0 ? "+" : "-"}${Math.abs(r.move_24h).toFixed(1)}%` : "";
    const vm = typeof r.vol_mult === "number" ? `${r.vol_mult.toFixed(1)}x vol` : "";
    return `${paint.brand(r.symbol.padEnd(sw))} ${paint.bold(String(Math.round(r.score as number)).padStart(3))}  ${mv.padStart(7)}  ${vm.padStart(9)}  ${paint.dim(r.name)}`;
  });
  return [paint.dim("Virgil score, 0 to 100: how unusual trading is against each asset's own 30 days. Not a price signal."), "", ...out, "", paint.dim(`${body.updated_at ? `As of ${body.updated_at}. ` : ""}https://tickerz.com/terminal`)];
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Command = { tz: Tickerz; io: IO; paint: Paint; json: boolean; words: string[]; flags: Record<string, string | true>; print: (body: unknown) => void };
const DAY = /^\d{4}-\d{2}(-\d{2})?$/;
/** Text from a receipt or the API without control characters, so it cannot redraw the screen or add a line. */
const plain = (s: unknown): string => String(s ?? "").replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, "?");

/** The indexes an unclear question may mean, one a line. */
function candidates(list: Json[] | undefined, paint: Paint): string[] {
  return (list ?? []).map((x) => `${paint.brand(`$${x.ticker}`.padEnd(12))} ${x.name ?? ""}  ${paint.dim(short(x.counts ?? ""))}`);
}

/** Reads a URL as text, in the exact bytes sent, for the parts of a receipt that are hashed. */
const reader = (io: IO): ReadUrl => async (url) => {
  const res = await io.fetcher(url, { method: "GET", headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(30_000) });
  // In the bytes sent: text() would drop a byte order mark, which is part of what was hashed.
  return { status: res.status, text: res.arrayBuffer ? Buffer.from(await res.arrayBuffer()).toString("utf8") : await res.text() };
};

/** An answer read as plain JSON, so a part that is wrong is refused by its check, by name. Null when it is not JSON. */
async function answer({ tz }: Command, op: "getIndexReceipt" | "getVirgilReceipt" | "getIndexProof" | "getCrawlerClose", args: { path?: Record<string, string>; query?: Record<string, unknown> }): Promise<Json | null> {
  const bytes = await tz.request<Uint8Array>(op, { ...args, binary: true });
  return parts(() => readJson(Buffer.from(bytes).toString("utf8")) as Json);
}
/** A receipt made from an answer's parts, or null when one is not there. */
function parts<T>(build: () => T): T | null {
  try {
    return build();
  } catch {
    return null;
  }
}

/** A forecast's receipt, built from the signed forecast as https://tickerz.com/spec says, with the seal that stamps it when one does. */
async function forecastReceipt(c: Command, read: ReadUrl, ticker: string, day?: string): Promise<Json | null> {
  const query = day ? { day } : {}, a = await answer(c, "getVirgilReceipt", { path: { ticker }, query }), f = a?.receipt;
  let seal: Json | null = null;
  try {
    const { day: sealed, digest_sha256, canonical_json, ots_proof_base64, bitcoin_height } = (await answer(c, "getIndexProof", { query })) ?? {};
    if (typeof sealed === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sealed)) {
      const file = await read(`${c.tz.baseUrl}/virgil/sealed?day=${sealed}`);
      const found = { day: sealed, digest_sha256, canonical_json, ots_proof_base64, bitcoin_height, forecasts: file.text };
      if (file.status === 200 && (day || holdsForecast(found, f))) seal = found;
    }
  } catch (e) {
    if (day) throw e;
  }
  return parts(() => ({
    schema: RECEIPT_SCHEMA, kind: "forecast", subject: { ticker: f.ticker, period: f.period, cadence: f.period_kind }, value: { scaled: f.output.p50, decimals: f.output.decimals, unit: "" },
    rule: { version: f.inputs.rule.version, hash: f.inputs.rule.hash }, vintage: { status: "forecast", first_recorded: null, first_published: null, revisions: 0, corrects: null, finalizes: null },
    source: { reads: [], run_root: null, recount: null }, proof: { virgil: { receipt: f, hash: a!.hash, signature: a!.signature, ...(a!.signature_pq != null ? { signature_pq: a!.signature_pq } : {}) } }, anchors: { seal, factory_close: null },
  }));
}

/** The receipt of one found series' count in the close of a day, or the newest close. */
async function seriesReceipt(command: Command, series: string, day?: string): Promise<Json | null> {
  const c = (await answer(command, "getCrawlerClose", { query: { series, ...(day ? { day } : {}) } })) as Json;
  return parts(() => ({
    schema: RECEIPT_SCHEMA, kind: "factory_count", subject: { ticker: c.leaf.code ?? c.leaf.id, period: c.leaf.period, cadence: "day" }, value: { scaled: String(c.leaf.value), decimals: 0, unit: "rows" },
    rule: { version: 1, hash: c.leaf.rule_sha256 }, vintage: { status: "counted", first_recorded: null, first_published: null, revisions: 0, corrects: null, finalizes: null },
    source: { reads: [], run_root: c.run?.root ?? null, recount: c.leaf.recount }, proof: { factory: { canonical: c.canonical, pq: c.pq, leaf: c.leaf, proof: c.proof } },
    anchors: { seal: null, factory_close: { digest_sha256: c.digest_sha256, opentimestamps: c.opentimestamps, bitcoin_height: c.bitcoin_height } },
  }));
}

/** The day a factory close was signed for, from the signed text itself. */
function closeDay(r: Json): string {
  try { return String((readJson(r.proof.factory.canonical) as Json).day); } catch { return "an unreadable day"; }
}

/** Whether a genuine receipt is for something other than what was asked. */
function isOther(r: Json, ticker: string, series: string | undefined, forecast: boolean, day: string | undefined): boolean {
  if (series !== undefined) return r.kind !== "factory_count" || ![r.proof.factory.leaf.id, r.proof.factory.leaf.code].includes(series) || (!!day && closeDay(r) !== day);
  if (r.kind !== (forecast ? "forecast" : "print") || r.subject.ticker !== ticker) return true;
  if (!day) return false;
  if (forecast) return r.anchors.seal?.day !== day;
  return day.length === 7 ? r.subject.cadence !== "month" || r.subject.period.slice(0, 7) !== day : r.subject.period !== day;
}

async function verify(c: Command): Promise<number> {
  const { io, paint, json, words, flags } = c;
  const wrong = misuse(c, flags.series !== undefined || flags.period !== undefined ? 1 : 2, ["period", "series", "forecast", "offline", "save", "require", "rule"])
    ?? (flags.series !== undefined && flags.period !== undefined && words.length ? "give the day once" : null);
  if (wrong) { io.err(`tickerz: ${wrong}. tickerz --help shows how`); return 1; }
  const text = (k: string) => (typeof flags[k] === "string" ? (flags[k] as string) : undefined);
  const series = text("series"), forecast = flags.forecast === true, offline = flags.offline === true;
  const what = series ?? words[0], day = text("period") ?? words[series === undefined ? 1 : 0];
  const isFile = series === undefined && (what === "-" || !!what?.endsWith(".json"));
  if (!what || (day && (isFile || !(forecast || series !== undefined ? /^\d{4}-\d{2}-\d{2}$/ : DAY).test(day))) || (forecast && (isFile || series !== undefined))) {
    io.err("tickerz: verify needs a ticker and maybe a day, or a receipt file, for example: tickerz verify mints, tickerz verify mints 2026-12-26, tickerz verify receipt.json");
    return 1;
  }
  const slug = isFile || series !== undefined ? "" : slugOf(what);
  if (slug === null) { io.err(`tickerz: "${what}" is not a ticker.`); return 1; }
  const rule = text("rule"), require = (text("require") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (flags.rule !== undefined && !/^[0-9a-f]{64}$/.test(rule ?? "")) { io.err("tickerz: --rule takes a SHA-256: 64 lowercase hex characters"); return 1; }
  if (flags.require !== undefined && (!require.length || require.some((id) => !/^[a-z_]+$/.test(id)))) { io.err("tickerz: --require takes the names of checks, for example --require bitcoin_stamp,cosignatures"); return 1; }
  if (offline && !isFile) { io.err("tickerz: --offline needs a saved receipt: tickerz verify mints --save receipt.json, then tickerz verify receipt.json --offline"); return 1; }

  const read = reader(io);
  let receipt: unknown;
  if (isFile) {
    let raw: string;
    try {
      raw = what === "-" ? (io.stdin ?? (() => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(0))))() : new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(what));
    } catch {
      io.err(`tickerz: ${what} could not be opened.`);
      return 1;
    }
    try {
      receipt = readJson(raw);
    } catch {
      io.err(`tickerz: ${what === "-" ? "standard input" : what} could not be read as JSON.`);
      return 1;
    }
    // The API wraps a receipt; a saved file may hold either. A body that is a receipt itself is never unwrapped.
    if (receipt && typeof receipt === "object" && "receipt" in receipt && !("schema" in receipt)) receipt = receipt.receipt;
  } else if (series !== undefined) receipt = await seriesReceipt(c, series, day);
  else if (forecast) receipt = await forecastReceipt(c, read, slug, day);
  else receipt = (await answer(c, "getIndexReceipt", { path: { ticker: slug }, query: day ? { period: day } : {} }))?.receipt ?? null;
  if (typeof flags.save === "string") {
    try {
      writeFileSync(flags.save, `${JSON.stringify(receipt, null, 1)}\n`);
    } catch {
      io.err(`tickerz: ${flags.save} could not be written.`);
      return 1;
    }
  }

  // Text inside an answer is not a receipt: only the object printed below is checked.
  if (typeof receipt === "string") receipt = null;
  const r = shapeProblem(receipt) ? null : (receipt as Json);
  // A forecast carries no day it was made. Only the day's seal shows it, and only the copy on GitHub shows the seal is real.
  const need = [...require, ...(forecast && day ? ["seal_mirrored"] : [])];
  const opts: ReceiptOptions = { recountKeys: RECOUNT_KEYS, ruleHash: rule, closeKey: CLOSE_KEY, require: need };
  const v = offline ? checkReceipt(receipt, { ...opts, mirror: { digest: null } }) : await confirmReceipt(receipt, read, opts);
  const other = !!r && !isFile && isOther(r, aliases.get(slug.toUpperCase()) ?? slug.toUpperCase(), series, forecast, day);
  const ok = v.ok && !!r && !other;
  // A forecast's unit is not signed, so it is left out here and below.
  const unit = r && r.kind !== "forecast" ? r.value.unit : "";
  const subject = r && { ticker: r.subject.ticker, period: r.subject.period, cadence: r.subject.cadence }, value = r && { scaled: r.value.scaled, decimals: r.value.decimals, unit };
  if (json) { c.print({ ok, anchored: v.anchored && ok, kind: r?.kind ?? null, subject, value, status: r?.vintage.status ?? null, checks: v.checks }); return ok ? 0 : 3; }
  if (r) {
    const signed = ["signature", "fields_match"].every((id) => v.checks.some((k) => k.id === id && k.status === "pass"));
    const f = r.kind === "forecast" ? r.proof.virgil.receipt.output : null, range = f && signed && [f.p10, f.p90].every((x) => typeof x === "string" && /^-?\d{1,19}$/.test(x)) ? f : null;
    const n = (s: string) => amount(s, r.value.decimals, !!f);
    io.out(`${paint.brand(plain(`$${r.subject.ticker}`))}  ${paint.bold(plain(`${n(r.value.scaled)} ${unit}`.trim()))}   ${paint.dim(plain(`${periodWords(r.subject.period, r.subject.cadence)}, ${r.vintage.status}`))}`);
    if (range) io.out(paint.dim(plain(`8 in 10: ${n(range.p10)} to ${n(range.p90)}`)));
    io.out("");
  }
  for (const k of v.checks) io.out(`${k.status === "pass" ? paint.up("pass") : k.status === "fail" ? paint.down("fail") : paint.dim("skip")}  ${k.id.padEnd(16)} ${paint.dim(plain(k.detail))}`);
  io.out("");
  const failed = v.checks.filter((k) => k.status === "fail").map((k) => k.id), short = unmet(v.checks, need);
  if (other && !failed.length) {
    const dated = !forecast || !day ? "" : r.anchors.seal ? `, sealed on ${r.anchors.seal.day}` : ", with no seal to show the day it was made";
    const got = `$${r.subject.ticker} ${series === undefined ? r.subject.period : `in the close of ${closeDay(r)}`}${dated}`;
    io.out(`${paint.bold("Refused.")} You asked for ${plain(series ?? `$${slug.toUpperCase()}`)}${day ? ` ${day}` : ""} and this receipt is for ${plain(got)}.`);
    return 3;
  }
  if (!ok) { io.out(`${paint.bold("Refused.")} ${failed.length ? `Failed: ${failed.join(", ")}.` : `Needed and not passed: ${plain(short.join("; "))}.`}`); return 3; }
  const noun = r!.kind === "forecast" ? "forecast" : "number";
  const skipped = v.checks.filter((k) => k.status === "skip").length;
  io.out(`${paint.bold("Accepted.")} Tickerz signed this ${noun} and no check failed.${v.anchored ? " A Bitcoin block holds it." : ""} ${skipped} skipped, with the reason beside each.`);
  io.out(paint.dim(`This shows that Tickerz published the ${noun}${v.anchored ? ", and that it existed by the time of that block" : ""}. It does not show that ${noun === "forecast" ? "it will be right" : "the source was right"}.`));
  return 0;
}

async function at(c: Command): Promise<number> {
  const { io, tz, paint, json, words, flags, print } = c, wrong = misuse(c, 2, ["period"]);
  if (wrong) { io.err(`tickerz: ${wrong}. tickerz --help shows how`); return 1; }
  const slug = words[0] ? slugOf(words[0]) : null, day = words[1];
  if (!slug || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) { io.err("tickerz: at needs a ticker and a past day, for example: tickerz at jobs 2026-12-10"); return 1; }
  const a = (await tz.request("getNumberAt", { query: { ticker: slug, as_of: day, ...(typeof flags.period === "string" ? { period: flags.period } : {}) } })) as Json;
  if (json) { print(a); return a.known === true ? 0 : 1; }
  io.out(`${paint.brand(`$${a.ticker}`)}  ${a.name ?? ""}`);
  if (a.known !== true) { io.out(a.why ?? "No number is on record for that day."); return 1; }
  io.out(`${paint.bold(a.text)}   ${paint.dim(`${a.period_words}, on record ${periodWords(a.as_of)}`)}`);
  io.out(paint.dim(`Recorded ${periodWords(a.recorded_on)}. ${a.as_first_published ? "The number first published." : "Changed since it was first published."}`));
  io.out(a.since?.changed ? `Now ${paint.bold(a.since.now.text)}, changed ${periodWords(a.since.now.day)}` : "Unchanged since.");
  io.out("");
  io.out(paint.dim(`${a.proof.bitcoin_height ? `In Bitcoin block ${a.proof.bitcoin_height}. ` : ""}A backtest can use it from ${String(a.proof.stamped_at).slice(0, 16).replace("T", " ")} UTC.`));
  io.out(paint.dim(a.proof.url));
  return 0;
}

const sleep = (seconds: number) => new Promise<void>((done) => setTimeout(done, seconds * 1000));

async function wait(c: Command): Promise<number> {
  const { io, tz, paint, json, words, flags, print } = c, wrong = misuse(c, 1, ["period", "every", "timeout"]);
  if (wrong) { io.err(`tickerz: ${wrong}. tickerz --help shows how`); return 1; }
  const slug = words[0] ? slugOf(words[0]) : null;
  if (!slug) { io.err("tickerz: wait needs a ticker, for example: tickerz wait mints"); return 1; }
  const count = (k: string, d: number) => (flags[k] === undefined ? d : /^\d{1,9}$/.test(String(flags[k])) ? Number(flags[k]) : 0);
  const every = count("every", 300), most = count("timeout", 86_400);
  if (every < 60 || most < 1) { io.err("tickerz: --every takes 60 seconds or more, and --timeout takes seconds"); return 1; }
  const want = typeof flags.period === "string" ? flags.period : undefined;
  if (want && !DAY.test(want)) { io.err("tickerz: --period takes YYYY-MM-DD, or YYYY-MM for a monthly index"); return 1; }
  let had: string | undefined;
  for (let waited = 0, next = 0; ; waited += next) {
    let body: Index | null = null;
    try {
      body = (await tz.getIndex(slug)) as unknown as Index;
    } catch (e) {
      // One bad read in a long wait is not an answer. An unknown ticker is, and so is a first read that fails.
      if (had === undefined || (e instanceof TickerzError && e.status === 404)) throw e;
    }
    const period = body?.latest_complete?.period ?? "";
    if (body && (want ? period.slice(0, want.length) >= want : had !== undefined && period > had)) {
      if (json) print(body);
      else renderIndex(body, slug, paint).forEach((l) => io.out(l));
      return 0;
    }
    if (had === undefined) {
      had = period;
      io.err(`Waiting for $${slug.toUpperCase()} ${want ?? `after ${period ? periodWords(period, body?.period) : "its first number"}`}, reading every ${every} seconds.`);
    }
    next = Math.min(every, most - waited);
    if (next <= 0) { io.err(`tickerz: no new number for $${slug.toUpperCase()} in ${most} seconds.`); return 5; }
    await (io.sleep ?? sleep)(next);
  }
}

/** Runs one command; returns the exit code. out and err take whole lines. */
export async function run(argv: string[], given: IO): Promise<number> {
  const { words, flags } = parse(argv);
  const json = Boolean(flags.json);
  // JSON and api answers go out as they are. In lines for a person, only a colour may start with an escape.
  const exact = json || words[0] === "api";
  const io: IO = { ...given, err: (s) => given.err(plain(s)), out: exact ? given.out : (s) => given.out(s.replace(/\x1b\[[\d;]*m|[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, (c) => (c.length > 2 || c === "\n" ? c : "?"))) };
  const paint = io.color && !json ? ANSI : PLAIN;
  if (flags.version) { io.out(VERSION); return 0; }
  if (flags.help || words.length === 0) { HELP.forEach((l) => io.out(l)); return words.length === 0 && !flags.help ? 1 : 0; }
  const tz = new Tickerz({ fetch: io.fetcher, baseUrl: typeof flags["base-url"] === "string" ? flags["base-url"] : io.baseUrl, headers: { "User-Agent": USER_AGENT }, maxRetries: 1 });
  const print = (body: unknown) => io.out(JSON.stringify(body, null, 2));
  const [cmd, ...rest] = words;
  const command: Command = { tz, io, paint, json, words: rest, flags, print };
  try {
    switch (cmd) {
      case "list": {
        const body = await tz.listIndices();
        if (json) print(body);
        else renderList((body.indices ?? []) as unknown as ListEntry[], paint).forEach((l) => io.out(l));
        return 0;
      }
      case "ask": {
        const q = rest.join(" ").trim();
        if (q.length < 2) { io.err('tickerz: ask needs a question, for example: tickerz ask "how many memecoins launched yesterday"'); return 1; }
        const a = await tz.getNumber({ q });
        if (json) { print(a); return 0; }
        if (a.status === "answered") {
          io.out(`${paint.brand(`$${a.ticker}`)}  ${a.name ?? ""}`);
          io.out(`${paint.bold(a.display ?? (a.value != null ? num(a.value) : "no number"))}   ${paint.dim(periodWords(a.period ?? "", a.period_kind))}`);
          if (a.counts) io.out(paint.dim(a.counts));
          if (a.page) { io.out(""); io.out(paint.dim(a.page)); }
        } else if (a.ticker) {
          io.out(`${paint.brand(`$${a.ticker}`)}  ${a.name ?? ""}`);
          io.out(a.note ?? "No number on file for that.");
          if (a.page) { io.out(""); io.out(paint.dim(a.page)); }
        } else if ((a as Json).candidates?.length) {
          io.out("More than one index could answer that. Ask again with one ticker:");
          candidates((a as Json).candidates, paint).forEach((l) => io.out(l));
        } else {
          io.out(a.note ?? "No ticker counts that yet.");
          io.out(paint.dim('Name it as a number to count: tickerz api startNumber --body \'{"q":"...","start":true}\''));
        }
        return 0;
      }
      case "check": {
        const [ticker, ...claimWords] = rest;
        const claim = claimWords.join(" ").trim();
        if (!ticker || !claim) { io.err("tickerz: check needs a ticker and a number, for example: tickerz check jobs 64k"); return 1; }
        const r = await tz.checkNumber({ ticker: ticker.replace(/^\$/, ""), claim, ...(typeof flags.period === "string" ? { period: flags.period } : {}) });
        const code = r.verdict === "match" || r.verdict === "match_rounded" ? 0 : r.verdict === "no_match" ? 3 : 1;
        if (json) { print(r); return code; }
        if (r.verdict == null) {
          io.out(`${paint.bold("Not compared")}  ${paint.dim(`$${r.ticker ?? ticker.toUpperCase()}`)}`);
          if (r.namesake) io.out(r.namesake);
          if (r.candidates?.length) { io.out("Which of these is it?"); candidates(r.candidates, paint).forEach((l) => io.out(l)); }
          return code;
        }
        const words: Record<string, string> = { match: "Matches", match_rounded: "Matches once rounded", no_match: "Does not match", unverified: "Cannot be checked" };
        const { card, recorded } = r as Json;
        const now = card?.current ?? (typeof recorded?.value === "number" ? num(recorded.value) : null), first = card?.first_print ?? null;
        io.out(`${paint.bold(words[r.verdict] ?? r.verdict)}  ${paint.dim(`$${r.ticker ?? ticker.toUpperCase()} ${card?.period ?? r.period ?? ""}`.trimEnd())}`);
        if (now) io.out(`The number is ${paint.bold(now)}${first && first !== now ? `, first published as ${paint.bold(first)}` : ""}`);
        if (r.matches) io.out(paint.dim(`against the ${{ first_print: "number first published", revised: "revised number", both: "number first published, never revised since", recorded: "number on file" }[r.matches] ?? r.matches}`));
        if (r.namesake) io.out(paint.dim(r.namesake));
        if (r.page) io.out(paint.dim(r.page));
        return code;
      }
      case "verify": return await verify(command);
      case "at": return await at(command);
      case "wait": return await wait(command);
      case "search": {
        const q = rest.join(" ").trim();
        if (q.length < 2) { io.err('tickerz: search needs words, for example: tickerz search "evictions in new york"'); return 1; }
        const r = await tz.findIndex({ q, ...(typeof flags.limit === "string" ? { limit: Number(flags.limit) } : {}) });
        if (json) { print(r); return 0; }
        const list = r.indices ?? [];
        if (!list.length) { io.out("No index counts that yet. tickerz list shows every one."); return 0; }
        list.forEach((x) => io.out(`${paint.brand(`$${x.ticker}`.padEnd(12))} ${x.name ?? ""}  ${paint.dim(short(x.counts ?? ""))}`));
        return 0;
      }
      case "board": {
        const body = await tz.getBoard();
        if (json) print(body);
        else renderBoard(body as Parameters<typeof renderBoard>[0], typeof flags.class === "string" ? flags.class : undefined, paint).forEach((l) => io.out(l));
        return 0;
      }
      case "asset": case "rule": case "report": case "listing": {
        const id = rest[0];
        if (!id) { io.err(`tickerz: ${cmd} needs a ${cmd === "asset" ? "symbol, for example: tickerz asset BTC" : "ticker, for example: tickerz " + cmd + " jobs"}`); return 1; }
        const body = cmd === "asset" ? await tz.getAsset(id) : cmd === "rule" ? await tz.getIndexRule(id) : cmd === "listing" ? await tz.getIndexListingKit(id) : await tz.getIndexReport(id, typeof flags.period === "string" ? { period: flags.period } : undefined);
        print(body);
        return 0;
      }
      case "status": {
        const s = await tz.getStatus();
        if (json) { print(s); return 0; }
        io.out(`${paint.bold(s.state ?? "unknown")}  ${paint.dim(`checked ${s.checked_at ?? ""}`)}`);
        for (const c of (s.checks ?? []) as Array<{ id?: string; name?: string; ok?: boolean; state?: string; detail?: string }>) {
          const st = c.state ?? (c.ok === false ? "failing" : c.ok ? "ok" : "");
          io.out(`  ${(c.id ?? c.name ?? "").padEnd(12)} ${st.padEnd(7)}${c.detail ? paint.dim(`  ${c.detail}`) : ""}`);
        }
        io.out(""); io.out(paint.dim("https://tickerz.com/status"));
        return 0;
      }
      case "ops": {
        for (const id of OPS) {
          const o = OPERATIONS[id];
          io.out(`${id.padEnd(22)} ${o.method.padEnd(4)} ${o.path}${o.paid ? paint.dim(`  $${o.paid} a call`) : ""}`);
        }
        return 0;
      }
      case "api": {
        const op = rest[0] as OperationId;
        if (!op || !(op in OPERATIONS)) { io.err(`tickerz: api needs an operation. tickerz ops lists all ${OPS.length}.`); return 1; }
        const spec = OPERATIONS[op];
        const kv: Record<string, string> = {};
        for (const w of rest.slice(1)) { const m = /^([A-Za-z_]+)=(.*)$/s.exec(w); if (!m) { io.err(`tickerz: "${w}" is not name=value`); return 1; } kv[m[1]] = m[2]; }
        const path: Record<string, string> = {}, query: Record<string, string> = {};
        for (const [k, v] of Object.entries(kv)) ((spec.pathParams as readonly string[]).includes(k) ? path : query)[k] = v;
        let body: unknown;
        if (typeof flags.body === "string") { try { body = JSON.parse(flags.body); } catch { io.err("tickerz: --body is not JSON"); return 1; } }
        const kind = responseKind(op, query.format);
        const r = await tz.request(op, { path, query, body });
        if (kind === "binary") { if (io.bytes) io.bytes(r as Uint8Array); else io.out(Buffer.from(r as Uint8Array).toString("base64")); }
        else if (typeof r === "string" && kind !== "json") io.out(String(r).replace(/\n$/, "")); else print(r);
        return 0;
      }
      default: {
        const slug = slugOf(cmd);
        if (!slug) { io.err(`tickerz: "${cmd}" is not a ticker or a command. tickerz --help lists them.`); return 1; }
        let body: Index;
        try {
          body = (await tz.getIndex(slug)) as unknown as Index;
        } catch (e) {
          if (e instanceof TickerzError && e.status === 404) { io.err(`tickerz: no index named ${slug.toUpperCase()}. tickerz list shows every one.`); return 1; }
          throw e;
        }
        if (!body || typeof body.ticker !== "string") { io.err(`tickerz: ${slug.toUpperCase()} could not be read just now. Try again in a minute.`); return 2; }
        if (json) print(body);
        else renderIndex(body, slug, paint).forEach((l) => io.out(l));
        return 0;
      }
    }
  } catch (e) {
    if (e instanceof ResponseValidationError) { io.err(`tickerz: ${e.message}`); return 2; }
    if (e instanceof PaymentRequiredError) { io.err(`tickerz: ${e.message}`); return 4; }
    if (e instanceof TickerzError) {
      const detail = typeof e.problem?.detail === "string" ? e.problem.detail : "";
      if (e.status === 404 && cmd !== "api") { io.err(`tickerz: not found (${detail || "HTTP 404"}).`); return 1; }
      io.err(`tickerz: ${cmd === "list" ? "the list" : cmd} could not be read just now (HTTP ${e.status}${detail && `: ${detail}`}). Try again in a minute.`);
      return 2;
    }
    io.err(`tickerz: could not reach tickerz.com (${e instanceof Error ? e.message : String(e)}).`);
    return 2;
  }
}

const isMain = process.argv[1] && /(?:^|[\\/])(?:cli\.(?:js|ts)|tickerz)$/.test(process.argv[1]);
if (isMain) {
  // `tickerz list | head` closes the pipe early; that is a normal end, not a crash.
  process.stdout.on("error", (e: NodeJS.ErrnoException) => { if (e.code === "EPIPE") process.exit(0); else throw e; });
  const color = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb";
  run(process.argv.slice(2), {
    fetcher: (url, init) => fetch(url, init),
    out: (s) => process.stdout.write(`${s}\n`),
    bytes: (b) => process.stdout.write(b),
    err: (s) => process.stderr.write(`${s}\n`),
    color,
  }).then((code) => { process.exitCode = code; });
}
