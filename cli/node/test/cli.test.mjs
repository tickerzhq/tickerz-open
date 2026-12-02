// The tickerz CLI against fixtures of the public API. A fake fetch answers every request; nothing reaches tickerz.com.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { run } from "../dist/cli.js";
import { USER_AGENT, VERSION, changeWords, num, periodWords, slugOf, sparkline } from "../dist/core.js";

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
let checks = 0;
const ok = (fn) => { fn(); checks++; };

function fake(routes) {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url, init });
    if (!url.startsWith("https://tickerz.com/api/v1/indices")) throw new Error(`unexpected host ${url}`);
    const r = routes[url];
    if (r instanceof Error) throw r;
    return { ok: r?.status === 200, status: r?.status ?? 404, json: async () => r?.body ?? { error: "not_found" } };
  };
  return { fetcher, calls };
}
async function cli(argv, routes, color = false) {
  const f = fake(routes);
  const out = [], err = [];
  const code = await run(argv, { fetcher: f.fetcher, out: (s) => out.push(s), err: (s) => err.push(s), color });
  return { code, out: out.join("\n"), err: err.join("\n"), calls: f.calls };
}
const MINTS = { "https://tickerz.com/api/v1/indices/mints": { status: 200, body: fixture("mints") } };
const LIST = { "https://tickerz.com/api/v1/indices": { status: 200, body: fixture("list") } };

// Pieces.
ok(() => assert.equal(slugOf("$MINTS"), "mints"));
ok(() => assert.equal(slugOf("mints.grads"), "mints.grads"));
ok(() => assert.equal(slugOf("../etc"), null));
ok(() => assert.equal(slugOf(""), null));
ok(() => assert.equal(sparkline([1, 2, 3, 4, 5, 6, 7, 8]), "▁▂▃▄▅▆▇█"));
ok(() => assert.equal(sparkline([5, 5, 5]), "▄▄▄"));
ok(() => assert.equal(sparkline([5]), ""));
ok(() => assert.equal(sparkline([1, null, 3]), "▁█"));
ok(() => assert.equal(num(43336), "43,336"));
ok(() => assert.equal(num(4.25), "4.25"));
ok(() => assert.equal(periodWords("2026-12-01"), "Dec 1 2026"));
ok(() => assert.equal(periodWords("2026-11-01", "month"), "Nov 2026"));
ok(() => assert.deepEqual(changeWords([{ period: "a", value: 100 }, { period: "b", value: 104.7 }]), { text: "+4.7% on the period before", dir: "up" }));
ok(() => assert.deepEqual(changeWords([{ period: "a", value: -20 }, { period: "b", value: 30 }]), { text: "+50 on the period before", dir: "up" }));
ok(() => assert.equal(changeWords([{ period: "a", value: 1 }]), null));

// One index.
const one = await cli(["mints"], MINTS);
ok(() => assert.equal(one.code, 0));
ok(() => assert.match(one.out, /^\$MINTS  Memecoin launches/));
ok(() => assert.match(one.out, /43,336 coins   Dec 1 2026\n/), "no first print on file yet: no 'as first published'");
ok(() => assert.match(one.out, /▲ \+4\.7% on the day before/));
ok(() => assert.match(one.out, /[▁▂▃▄▅▆▇█]{5}  last 5 days/), "the provisional day is left out of the line");
ok(() => assert.match(one.out, /Next: likely 43,799 coins for Dec 2 2026/));
ok(() => assert.match(one.out, /8 in 10: 39,363 to 48,206\. A forecast, display only\./));
ok(() => assert.match(one.out, /https:\/\/tickerz\.com\/x\/mints$/));
ok(() => assert.doesNotMatch(one.out, /\x1b\[/, "no colour when not asked"));
ok(() => assert.doesNotMatch(one.out, /[–—]/, "no dashes"));
ok(() => assert.equal(one.calls[0].init.headers["User-Agent"], `tickerz-cli/${VERSION}`));
ok(() => assert.equal(USER_AGENT, `tickerz-cli/${VERSION}`));

// As first published, when the record has it.
const printed = fixture("mints");
printed.first_print = { period: "2026-12-01", value: 43330 };
const fp = await cli(["MINTS"], { "https://tickerz.com/api/v1/indices/mints": { status: 200, body: printed } });
ok(() => assert.match(fp.out, /43,330 coins   Dec 1 2026, as first published/));

// Withheld and no forecast.
const held = { ...fixture("mints"), latest_complete: { period: "2026-12-01", value: null }, days: [], engine: null };
const h = await cli(["mints"], { "https://tickerz.com/api/v1/indices/mints": { status: 200, body: held } });
ok(() => assert.match(h.out, /keep this number off the API/));
ok(() => assert.doesNotMatch(h.out, /Next:/));

// Colour when asked: the brand teal on the ticker.
const c = await cli(["mints"], MINTS, true);
ok(() => assert.match(c.out, /\x1b\[1;38;2;65;211;206m\$MINTS/));

// --json passes the API's record through.
const j = await cli(["mints", "--json"], MINTS);
ok(() => assert.equal(JSON.parse(j.out).ticker, "MINTS"));

// list.
const l = await cli(["list"], LIST);
ok(() => assert.equal(l.code, 0));
ok(() => assert.match(l.out, /\$GOON\s+on tickerz\.com/));
ok(() => assert.match(l.out, /\$MINTS\s+43,336 coins  Memecoin launches/));
ok(() => assert.match(l.out, /3 indexes\./));
const lj = await cli(["list", "--json"], LIST);
ok(() => assert.equal(JSON.parse(lj.out).indices.length, 3));

// Errors: unknown ticker, a bad name, the API down, no network, no arguments.
const nf = await cli(["nope"], {});
ok(() => assert.equal(nf.code, 1));
ok(() => assert.match(nf.err, /no index named NOPE/));
const bad = await cli(["../x"], {});
ok(() => assert.equal(bad.code, 1));
ok(() => assert.equal(bad.calls.length, 0, "a bad name never makes a request"));
const down = await cli(["mints"], { "https://tickerz.com/api/v1/indices/mints": { status: 503, body: { error: "halted" } } });
ok(() => assert.equal(down.code, 2));
const offline = await cli(["mints"], { "https://tickerz.com/api/v1/indices/mints": new Error("getaddrinfo ENOTFOUND") });
ok(() => assert.match(offline.err, /could not reach tickerz\.com/));
const none = await cli([], {});
ok(() => assert.equal(none.code, 1));
ok(() => assert.match(none.out, /tickerz list/));
const ver = await cli(["--version"], {});
ok(() => assert.equal(ver.out, VERSION));

console.log(`${checks} passed`);
