// The cases in cli/fixtures/commands.json: a command, what each address answers, and the exact output and exit code.
// The Python command runs the same file (cli/python/tests/test_commands.py), so the two give one output.
import { readFileSync } from "node:fs";
import { run } from "../dist/cli.js";

const json = (url) => JSON.parse(readFileSync(new URL(url, import.meta.url), "utf8"));
export const FILE = new URL("../../fixtures/commands.json", import.meta.url);
export const cases = JSON.parse(readFileSync(FILE, "utf8"));

/** A receipt from test/fixtures, with values changed. */
function receipt({ name, set = [] }) {
  const { receipt: r } = json(`../../../test/fixtures/receipt-${name}.json`);
  if (r.kind === "print") r.proof.envelope.provisional_at = "2026-12-27T15:10:12.400Z";
  for (const { path, value } of set) path.slice(0, -1).reduce((at, k) => at[k], r)[path.at(-1)] = value;
  return r;
}
/** What an address answers: text, JSON, or a part of a saved receipt in the API's own wrapper. */
function body(a) {
  if (a.text !== undefined) return a.text;
  if (a.json !== undefined) return JSON.stringify(a.json);
  if (a.receipt) return JSON.stringify({ receipt: receipt({ name: a.receipt, set: a.set }) });
  if (a.seal) return JSON.stringify({ canonical_json: receipt({ name: a.seal }).anchors.seal.canonical_json });
  if (a.virgil) return JSON.stringify(receipt({ name: a.virgil }).proof.virgil);
  const { proof, anchors, source } = receipt({ name: a.close });
  return JSON.stringify({ ...proof.factory, ...anchors.factory_close, run: { root: source.run_root } });
}
/** The two clients put a query's parts in their own order. */
const sorted = (url) => { const [at, query] = url.split("?"); return query ? `${at}?${query.split("&").sort().join("&")}` : at; };
/** The day the cases are read on. A seal missing from GitHub is a failure once it is a few days old, so the answers hold for one day. test_commands.py has the same. */
const TODAY = Date.parse("2026-12-30T12:00:00Z");
export async function play({ argv, routes: given, stdin }) {
  const out = [], err = [], reads = {}, routes = Object.fromEntries(Object.entries(given).map(([url, a]) => [sorted(url), a]));
  const fetcher = async (as) => {
    const url = sorted(as);
    const n = (reads[url] = (reads[url] ?? 0) + 1), all = [routes[url] ?? { status: 404, json: { error: "not_found" } }].flat();
    const a = all[Math.min(n, all.length) - 1], status = a.status ?? 200, text = body(a);
    return { ok: status === 200, status, headers: { get: () => null }, text: async () => text, arrayBuffer: async () => new TextEncoder().encode(text).buffer };
  };
  const clock = Date.now;
  Date.now = () => TODAY;
  let code;
  try {
    code = await run(argv, { fetcher, out: (s) => out.push(s), err: (s) => err.push(s), color: false, stdin: () => body(stdin), sleep: async () => {} });
  } finally {
    Date.now = clock;
  }
  return { code, out: out.join("\n"), err: err.join("\n") };
}
