#!/usr/bin/env node
import { ANSI, API, HELP, PLAIN, USER_AGENT, VERSION, renderIndex, renderList, slugOf, type Index, type ListEntry } from "./core.js";

/** The fetch the CLI uses; the tests pass their own, so no test reaches tickerz.com. */
export type Fetcher = (url: string, init: { headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

async function getJson(fetcher: Fetcher, url: string): Promise<{ status: number; body: unknown }> {
  const r = await fetcher(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } });
  let body: unknown = null;
  try { body = await r.json(); } catch { body = null; }
  return { status: r.status, body };
}

/** Runs one command; returns the exit code. out and err take whole lines. */
export async function run(argv: string[], io: { fetcher: Fetcher; out: (s: string) => void; err: (s: string) => void; color: boolean }): Promise<number> {
  const json = argv.includes("--json");
  const args = argv.filter((a) => !a.startsWith("-"));
  const paint = io.color && !json ? ANSI : PLAIN;
  if (argv.includes("--version") || argv.includes("-v")) { io.out(VERSION); return 0; }
  if (argv.includes("--help") || argv.includes("-h") || args.length === 0) { HELP.forEach((l) => io.out(l)); return args.length === 0 && !argv.includes("--help") && !argv.includes("-h") ? 1 : 0; }
  try {
    if (args[0] === "list") {
      const { status, body } = await getJson(io.fetcher, API);
      const list = (body as { indices?: ListEntry[] } | null)?.indices;
      if (status !== 200 || !Array.isArray(list)) { io.err(`tickerz: the list could not be read just now (HTTP ${status}). Try again in a minute.`); return 2; }
      if (json) io.out(JSON.stringify(body, null, 2));
      else renderList(list, paint).forEach((l) => io.out(l));
      return 0;
    }
    const slug = slugOf(args[0]);
    if (!slug) { io.err(`tickerz: "${args[0]}" is not a ticker. tickerz list shows every one.`); return 1; }
    const { status, body } = await getJson(io.fetcher, `${API}/${encodeURIComponent(slug)}`);
    if (status === 404) { io.err(`tickerz: no index named ${slug.toUpperCase()}. tickerz list shows every one.`); return 1; }
    if (status !== 200 || !body || typeof (body as Index).ticker !== "string") { io.err(`tickerz: ${slug.toUpperCase()} could not be read just now (HTTP ${status}). Try again in a minute.`); return 2; }
    if (json) io.out(JSON.stringify(body, null, 2));
    else renderIndex(body as Index, slug, paint).forEach((l) => io.out(l));
    return 0;
  } catch (e) {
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
    err: (s) => process.stderr.write(`${s}\n`),
    color,
  }).then((code) => { process.exitCode = code; });
}
