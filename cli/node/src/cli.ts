#!/usr/bin/env node
import { ANSI, HELP, PLAIN, USER_AGENT, VERSION, num, periodWords, renderIndex, renderList, slugOf, type Index, type ListEntry, type Paint } from "./core.js";
import { OPERATIONS, PaymentRequiredError, ResponseValidationError, responseKind, Tickerz, TickerzError, type FetchLike, type OperationId } from "./index.js";

/** The fetch the CLI uses; the tests pass their own, so no test reaches tickerz.com. */
export type Fetcher = FetchLike;

type IO = { fetcher: Fetcher; out: (s: string) => void; bytes?: (b: Uint8Array) => void; err: (s: string) => void; color: boolean; baseUrl?: string };

/** --name value and --name=value flags, and the words left over. */
function parse(argv: string[]): { words: string[]; flags: Record<string, string | true> } {
  const words: string[] = [], flags: Record<string, string | true> = {};
  const takesValue = new Set(["period", "class", "limit", "body", "base-url"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h") flags.help = true;
    else if (a === "-v") flags.version = true;
    else if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split(/=(.*)/s);
      if (v !== undefined) flags[k] = v;
      else if (takesValue.has(k) && i + 1 < argv.length) flags[k] = argv[++i];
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

/** Runs one command; returns the exit code. out and err take whole lines. */
export async function run(argv: string[], io: IO): Promise<number> {
  const { words, flags } = parse(argv);
  const json = Boolean(flags.json);
  const paint = io.color && !json ? ANSI : PLAIN;
  if (flags.version) { io.out(VERSION); return 0; }
  if (flags.help || words.length === 0) { HELP.forEach((l) => io.out(l)); return words.length === 0 && !flags.help ? 1 : 0; }
  const tz = new Tickerz({ fetch: io.fetcher, baseUrl: typeof flags["base-url"] === "string" ? flags["base-url"] : io.baseUrl, headers: { "User-Agent": USER_AGENT }, maxRetries: 1 });
  const print = (body: unknown) => io.out(JSON.stringify(body, null, 2));
  const [cmd, ...rest] = words;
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
        if (json) { print(r); return 0; }
        const words: Record<string, string> = { match: "Matches", match_rounded: "Matches once rounded", no_match: "Does not match", unverified: "Cannot be checked" };
        io.out(`${paint.bold(words[r.verdict ?? ""] ?? String(r.verdict))}  ${paint.dim(`$${r.ticker ?? ticker.toUpperCase()} ${r.period ?? ""}`)}`);
        if (r.matches) io.out(paint.dim(`against the ${r.matches.replace("_", " ")}`));
        if (r.page) io.out(paint.dim(r.page));
        return r.verdict === "no_match" ? 3 : 0;
      }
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
      if (e.status === 404 && cmd !== "api") { io.err(`tickerz: not found (${e.problem?.detail ?? "HTTP 404"}).`); return 1; }
      io.err(`tickerz: ${cmd === "list" ? "the list" : cmd} could not be read just now (HTTP ${e.status}${e.problem?.detail ? `: ${e.problem.detail}` : ""}). Try again in a minute.`);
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
