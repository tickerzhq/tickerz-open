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
    if (!url.startsWith("https://tickerz.com/api/v1/")) throw new Error(`unexpected host ${url}`);
    const r = routes[url];
    if (r instanceof Error) throw r;
    const status = r?.status ?? 404;
    const body = r?.body ?? { error: "not_found", detail: "no such route in the fixture" };
    return { ok: status >= 200 && status < 300, status, headers: { get: (k) => (r?.headers ?? {})[k.toLowerCase()] ?? null }, text: async () => (typeof body === "string" ? body : JSON.stringify(body)), arrayBuffer: async () => { const u = body instanceof Uint8Array ? body : new TextEncoder().encode(typeof body === "string" ? body : JSON.stringify(body)); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); } };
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
ok(() => assert.match(one.out, /8 in 10: 39,363 to 48,206\. Display only\./));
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
const down = await cli(["mints"], { "https://tickerz.com/api/v1/indices/mints": { status: 503, headers: { "retry-after": "0" }, body: { error: "halted" } } });
ok(() => assert.equal(down.code, 2));
const offline = await cli(["mints"], { "https://tickerz.com/api/v1/indices/mints": new Error("getaddrinfo ENOTFOUND") });
ok(() => assert.match(offline.err, /could not reach tickerz\.com/));
const none = await cli([], {});
ok(() => assert.equal(none.code, 1));
ok(() => assert.match(none.out, /tickerz list/));
const ver = await cli(["--version"], {});
ok(() => assert.equal(ver.out, VERSION));

// The commands added with the client.
const B = "https://tickerz.com/api/v1";
const ask = await cli(["ask", "how", "many", "memecoins"], { [`${B}/number?q=how+many+memecoins`]: { status: 200, body: { status: "answered", ticker: "MINTS", name: "Memecoin launches", display: "43,336 coins", value: 43336, period: "2026-12-01", period_kind: "day", page: "https://tickerz.com/x/mints" } } });
ok(() => assert.equal(ask.code, 0));
ok(() => assert.match(ask.out, /^\$MINTS  Memecoin launches\n43,336 coins   Dec 1 2026/));
const noTicker = await cli(["ask", "how many unicorns"], { [`${B}/number?q=how+many+unicorns`]: { status: 200, body: { status: "no_ticker", q: "how many unicorns", note: "No ticker counts that yet." } } });
ok(() => assert.match(noTicker.out, /No ticker counts that yet/));
const chk = await cli(["check", "$JOBS", "64k"], { [`${B}/check?ticker=JOBS&claim=64k`]: { status: 200, body: { ticker: "JOBS", period: "2026-11-01", verdict: "match_rounded", matches: "first_print", page: "https://tickerz.com/x/jobs" } } });
ok(() => assert.equal(chk.code, 0));
ok(() => assert.match(chk.out, /Matches once rounded  \$JOBS 2026-11-01\nagainst the number first published/));
const miss = await cli(["check", "jobs", "1", "--period", "2026-11-01"], { [`${B}/check?ticker=jobs&claim=1&period=2026-11-01`]: { status: 200, body: { ticker: "JOBS", verdict: "no_match" } } });
ok(() => assert.equal(miss.code, 3, "a claim that does not match exits 3, so scripts can branch on it"));
const srch = await cli(["search", "evictions"], { [`${B}/indices/search?q=evictions`]: { status: 200, body: { indices: [{ ticker: "EVICTED", name: "NYC evictions", counts: "evictions carried out" }] } } });
ok(() => assert.match(srch.out, /\$EVICTED\s+NYC evictions/));
const board = await cli(["board", "--class", "crypto"], { [`${B}/board`]: { status: 200, body: { updated_at: "2026-12-08T20:00:00Z", assets: [
  { symbol: "BTC", name: "Bitcoin", class: "crypto", score: 41, move_24h: 1.2, vol_mult: 1.1 },
  { symbol: "PEPE", name: "Pepe", class: "crypto", score: 88, move_24h: -12.5, vol_mult: 4.2 },
  { symbol: "NVDA", name: "Nvidia", class: "equity", score: 95, move_24h: 3, vol_mult: 2 },
] } } });
ok(() => assert.match(board.out, /PEPE\s+88\s+-12\.5%\s+4\.2x vol  Pepe\nBTC/));
ok(() => assert.doesNotMatch(board.out, /NVDA/, "--class keeps one kind"));
ok(() => assert.match(board.out, /Not a price signal/));
const st = await cli(["status"], { [`${B}/status`]: { status: 200, body: { state: "ok", checked_at: "2026-12-08T20:00:00Z", checks: [{ id: "board", ok: true, detail: "live" }] } } });
ok(() => assert.match(st.out, /^ok  checked 2026-12-08/));
const rule = await cli(["rule", "jobs"], { [`${B}/indices/jobs/rule`]: { status: 200, body: { version: 3, hash: "abc" } } });
ok(() => assert.equal(JSON.parse(rule.out).hash, "abc"));
const ops = await cli(["ops"], {});
ok(() => assert.match(ops.out, /^getHistory\s+GET\s+\/history\/\{symbol\}\s+\$0\.1 a call$/m));
ok(() => assert.equal(ops.calls.length, 0));
const raw = await cli(["api", "getIndexHistoryCsv", "ticker=jobs"], { [`${B}/indices/jobs/history.csv`]: { status: 200, body: "ticker,period,value\nJOBS,2026-11-01,64000\n" } });
ok(() => assert.equal(raw.out, "ticker,period,value\nJOBS,2026-11-01,64000"));
const post = await cli(["api", "startNumber", "--body", '{"q":"how many robins"}'], { [`${B}/number`]: { status: 200, body: { status: "no_ticker" } } });
ok(() => assert.equal(post.calls[0].init.method, "POST"));
ok(() => assert.equal(post.calls[0].init.body, '{"q":"how many robins"}'));
const paid = await cli(["api", "getHistory", "symbol=BTC"], { [`${B}/history/BTC`]: { status: 402, headers: { "www-authenticate": "Payment x" }, body: { x402Version: 2 } } });
ok(() => assert.equal(paid.code, 4));
ok(() => assert.match(paid.err, /payment required \(\$0\.1 a call over x402 or MPP/));
const badOp = await cli(["api", "nope"], {});
ok(() => assert.equal(badOp.code, 1));

// Every command the help and the README name is one the CLI runs.
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
for (const m of [...readme.matchAll(/^tickerz ([a-z]+)/gm)]) {
  const word = m[1];
  ok(() => assert.ok(["list", "ask", "check", "verify", "at", "wait", "search", "board", "asset", "rule", "report", "listing", "status", "ops", "api", "mints", "jobs", "cpi"].includes(word), `README names "${word}"`));
}

// The client.
const { Tickerz, TickerzError, PaymentRequiredError, OPERATIONS, API_VERSION } = await import("../dist/index.js");
const spec = JSON.parse(readFileSync(new URL("../../openapi.json", import.meta.url), "utf8"));
const ids = Object.values(spec.paths).flatMap((path) => Object.values(path).map((op) => op.operationId).filter(Boolean));
ok(() => assert.deepEqual(Object.keys(OPERATIONS).sort(), ids.sort()));
ok(() => assert.equal(API_VERSION, spec.info.version));
// The seven new reads need no payment and never call either POST.
const sample = spec.paths["/gym/sample"].get.responses[200].content["application/json"].examples.answer.value;
const reads = fake({
  [`${B}/launch/usdcb`]: { status: 200, body: { ticker: "USDCB" } },
  [`${B}/cite/jobs/2026-10/165000`]: { status: 200, body: { ticker: "JOBS" } },
  [`${B}/cite/jobs/2026-10/165000/badge`]: { status: 200, body: "<svg/>" },
  [`${B}/observe/batch?day=2026-12-20`]: { status: 200, body: { count: 0 } },
  [`${B}/sheet?since=2026-12-25T02%3A40%3A45Z`]: { status: 200, body: "sheet\n" },
  [`${B}/revised?ticker=JOBS`]: { status: 200, body: { indexes: [] } },
  [`${B}/gym/sample`]: { status: 200, body: sample },
});
const reader = new Tickerz({ fetch: reads.fetcher, apiKey: "", maxRetries: 0 });
assert.equal((await reader.getLaunchedTicker("usdcb")).ticker, "USDCB");
assert.equal((await reader.getCite("jobs", "2026-10", "165000")).ticker, "JOBS");
assert.deepEqual(await reader.getCiteBadge("jobs", "2026-10", "165000"), new TextEncoder().encode("<svg/>"));
assert.equal((await reader.getObservedBatch({ day: "2026-12-20" })).count, 0);
assert.equal(await reader.getSheet({ since: "2026-12-25T02:40:45Z" }), "sheet\n");
assert.deepEqual(await reader.listRevisedNumbers({ ticker: "JOBS" }), { indexes: [] });
assert.deepEqual(await reader.getGymSample(), sample);
ok(() => assert.deepEqual(reads.calls.map(({ init }) => init.method), Array(7).fill("GET")));
ok(() => assert.deepEqual(Object.keys(OPERATIONS).filter(id => OPERATIONS[id].paid).sort(),
  ["getBoardAt", "getGym", "getHistory", "getReceiptsFull"]));

// Keep ambiguity, explicit nulls and late recounts distinct on the wire.
const ambiguous = { status: "which_index", candidates: [{ ticker: "JOBS" }] };
const variants = fake({
  [`${B}/number?q=jobs`]: { status: 200, body: { ...ambiguous, value: null } },
  [`${B}/check?q=jobs&claim=10`]: { status: 200, body: { ...ambiguous, verdict: null } },
  [`${B}/oracle/signed`]: { status: 200, body: { numbers: [{ recount_status: "late" }] } },
});
const numbers = new Tickerz({ fetch: variants.fetcher, apiKey: "", maxRetries: 0 });
const unsure = await numbers.getNumber({ q: "jobs" });
const unchecked = await numbers.checkNumber({ q: "jobs", claim: "10" });
const signed = await numbers.listSignedNumbers();
ok(() => assert.deepEqual(unsure, { ...ambiguous, value: null }));
ok(() => assert.deepEqual(unchecked, { ...ambiguous, verdict: null }));
ok(() => assert.equal(signed.numbers[0].recount_status, "late"));

// A historical answer keeps the later revision separate. An unknown reading is a successful response.
const past = spec.paths["/number-at"].get.responses[200].content["application/json"].examples.sample.value;
const unknown = { kind: "observed", series: { key: "inhmfyjsau" }, as_of: "2026-12-20", known: false, reason: "not_on_record" };
const history = fake({
  [`${B}/number-at?as_of=2026-11-20&ticker=%24JOBS&period=2026-10`]: { status: 200, body: past },
  [`${B}/number-at?as_of=2026-12-20&series=inhmfyjsau`]: { status: 200, body: unknown },
  [`${B}/observe/at?series=inhmfyjsau&as_of=2026-12-20`]: { status: 200, body: unknown },
  [`${B}/observe/at?series=inhmfyjsau&as_of=2026-12-21`]: { status: 503, body: { error: "unavailable" } },
});
const historical = new Tickerz({ fetch: history.fetcher, apiKey: "", maxRetries: 0 });
const recorded = await historical.getNumberAt({ as_of: "2026-11-20", ticker: "$JOBS", period: "2026-10" });
ok(() => assert.deepEqual(recorded, past));
const viaSeries = await historical.getNumberAt({ as_of: unknown.as_of, series: unknown.series.key });
ok(() => assert.deepEqual(viaSeries, unknown));
const observed = await historical.getObservedAt({ series: unknown.series.key, as_of: unknown.as_of });
ok(() => assert.deepEqual(observed, unknown));
await assert.rejects(historical.getObservedAt({ series: unknown.series.key, as_of: "2026-12-21" }),
  e => e instanceof TickerzError && e.status === 503);
ok(() => assert.ok(history.calls.every(({ init }) => init.method === "GET" && !init.body && !init.headers.Authorization)));

// One index by platform: the month and the platform go in the query, and an index without platforms is a 404.
const byPlatform = spec.paths["/indices/{ticker}/platforms"].get.responses[200].content["application/json"].examples.tiktok.value;
const moderation = fake({
  [`${B}/indices/MODBOT/platforms`]: { status: 200, body: byPlatform },
  [`${B}/indices/MODBOT/platforms?month=2026-12&platform=tiktok`]: { status: 200, body: byPlatform },
  [`${B}/indices/JOBS/platforms`]: { status: 404, body: { title: "No platforms", error: "no_platforms" } },
});
const platforms = new Tickerz({ fetch: moderation.fetcher, apiKey: "", maxRetries: 0 });
const oneMonth = await platforms.getIndexPlatforms("$MODBOT", { month: "2026-12", platform: "tiktok" });
const thisMonth = await platforms.getIndexPlatforms("MODBOT");
ok(() => assert.deepEqual(oneMonth, byPlatform));
ok(() => assert.deepEqual(thisMonth, byPlatform));
await assert.rejects(platforms.getIndexPlatforms("JOBS"),
  e => e instanceof TickerzError && e.status === 404 && e.problem.error === "no_platforms");
checks++;
{
  const r = await cli(["api", "getIndexPlatforms", "ticker=MODBOT", "month=2026-12", "platform=tiktok"], { [`${B}/indices/MODBOT/platforms?month=2026-12&platform=tiktok`]: { status: 200, body: byPlatform } });
  ok(() => assert.equal(r.code, 0));
  ok(() => assert.deepEqual(JSON.parse(r.out), byPlatform));
}

const candidates = { ok: true, q: "food permits", state: "quiet", count: 0, series: [] };
const crawler = fake({ [`${B}/crawler/series?q=food+permits&state=quiet`]: { status: 200, body: candidates } });
const found = await new Tickerz({ fetch: crawler.fetcher }).listCrawlerSeries({ q: candidates.q, state: candidates.state });
ok(() => assert.deepEqual(found, candidates));
const f1 = fake({ [`${B}/indices/MINTS`]: { status: 200, body: fixture("mints") }, [`${B}/indices/nope`]: { status: 404, body: { type: "about:blank", title: "Not listed", status: 404, detail: "no index nope", error: "not_found", docs: "x" } } });
const tz = new Tickerz({ fetch: f1.fetcher });
ok(() => assert.equal(tz.baseUrl, B));
const got = await tz.getIndex("$MINTS");
ok(() => assert.equal(got.ticker, "MINTS"));
ok(() => assert.equal(f1.calls[0].url, `${B}/indices/MINTS`, "a leading $ is dropped from a path value"));
ok(() => assert.match(f1.calls[0].init.headers["User-Agent"], /^tickerz-js\//));
let thrown;
try { await tz.getIndex("nope"); } catch (e) { thrown = e; }
ok(() => assert.ok(thrown instanceof TickerzError && thrown.status === 404 && thrown.problem.detail === "no index nope"));
const f2 = fake({ [`${B}/board/at?ts=2026-12-01T00%3A00%3A00Z`]: { status: 402, body: {} } });
let p402;
try { await new Tickerz({ fetch: f2.fetcher }).getBoardAt({ ts: "2026-12-01T00:00:00Z" }); } catch (e) { p402 = e; }
ok(() => assert.ok(p402 instanceof PaymentRequiredError && p402.price === "0.05"));
const keyed = fake({ [`${B}/status`]: { status: 200, body: { state: "ok" } } });
await new Tickerz({ fetch: keyed.fetcher, apiKey: "tk_test", headers: { "PAYMENT-SIGNATURE": "sig" } }).getStatus();
ok(() => assert.equal(keyed.calls[0].init.headers.Authorization, "Bearer tk_test"));
ok(() => assert.equal(keyed.calls[0].init.headers["PAYMENT-SIGNATURE"], "sig"));
let tries = 0;
const flaky = async (url, init) => { tries++; return tries < 2 ? { ok: false, status: 503, headers: { get: () => "0" }, text: async () => "{}" } : { ok: true, status: 200, headers: { get: () => null }, text: async () => '{"state":"ok"}' }; };
const s2 = await new Tickerz({ fetch: flaky }).getStatus();
ok(() => assert.equal(s2.state, "ok"));
ok(() => assert.equal(tries, 2, "a 503 is retried once"));

// Gym pages as JSON Lines come back as an array; the Long Book proof comes back as the original bytes.
const jl = fake({ [`${B}/gym?format=jsonl`]: { status: 200, headers: { "content-type": "application/x-ndjson" }, body: '{"id":1}\n{"id":2}\n' } });
const rows = await new Tickerz({ fetch: jl.fetcher }).getGym({ format: "jsonl" });
ok(() => assert.deepEqual(rows, [{ id: 1 }, { id: 2 }]));
const bytes = new Uint8Array([0, 255, 128, 10, 79, 84, 83]);
const pf = fake({ [`${B}/long-book/proof?edition=2026-11`]: { status: 200, headers: { "content-type": "application/octet-stream" }, body: bytes } });
const got2 = await new Tickerz({ fetch: pf.fetcher }).getLongBookProof({ edition: "2026-11" });
ok(() => assert.deepEqual([...got2], [...bytes]));
ok(() => assert.equal(pf.calls[0].init.headers.Authorization, undefined));

const csv = "ticker,period,value\nJOBS,2026-11-01,64000\n";
const formats = fake({
  [`${B}/long-book/proof?edition=2026-11`]: { status: 200, body: bytes },
  [`${B}/indices/MINTS/history.csv`]: { status: 200, body: csv },
  [`${B}/indices/proof`]: { status: 200, body: { day: "2026-12-08" } },
  [`${B}/indices/proof?format=ots`]: { status: 200, body: bytes },
  [`${B}/receipts/proof?event_id=example&horizon=24h&format=ots`]: { status: 200, body: bytes },
  [`${B}/receipts/dataset?format=csv`]: { status: 200, body: csv },
  [`${B}/indices/proof?day=2026-12-01&format=ots`]: { status: 404, body: { title: "No proof on file", error: "not_found" } },
});
const typed = new Tickerz({ fetch: formats.fetcher });
const genericProof = await typed.request("getLongBookProof", { query: { edition: "2026-11" } });
const genericCsv = await typed.request("getIndexHistoryCsv", { path: { ticker: "MINTS" } });
const jsonProof = await typed.getIndexProof();
const dayProof = await typed.getIndexProof({ format: "ots" });
const receiptProof = await typed.getReceiptProof({ event_id: "example", horizon: "24h", format: "ots" });
const receiptsCsv = await typed.getReceiptsDataset({ format: "csv" });
ok(() => assert.deepEqual(genericProof, bytes));
ok(() => assert.equal(genericCsv, csv));
ok(() => assert.deepEqual(jsonProof, { day: "2026-12-08" }));
ok(() => assert.deepEqual(dayProof, bytes));
ok(() => assert.deepEqual(receiptProof, bytes));
ok(() => assert.equal(receiptsCsv, csv));
ok(() => assert.match(formats.calls[3].init.headers.Accept, /application\/octet-stream/));
await assert.rejects(() => typed.getIndexProof({ day: "2026-12-01", format: "ots" }),
  (e) => e instanceof TickerzError && e.status === 404 && e.problem.error === "not_found");
checks++;

// `tickerz api getLongBookProof` writes the proof bytes, not JSON.
{
  const pf2 = fake({ [`${B}/long-book/proof?edition=2026-11`]: { status: 200, headers: { "content-type": "application/octet-stream" }, body: bytes } });
  const chunks = [];
  const code = await run(["api", "getLongBookProof", "edition=2026-11"], { fetcher: pf2.fetcher, out: () => {}, err: () => {}, bytes: (b) => chunks.push(b), color: false });
  ok(() => assert.equal(code, 0));
  ok(() => assert.deepEqual([...chunks[0]], [...bytes]));
}

{
  const chunks = [];
  const code = await run(["api", "getIndexProof", "format=ots"], { fetcher: formats.fetcher, out: () => {}, err: () => {}, bytes: (b) => chunks.push(b), color: false });
  ok(() => assert.equal(code, 0));
  ok(() => assert.deepEqual(chunks, [bytes]));
}

const invalidIndex = await cli(["mints"], { [`${B}/indices/mints`]: { status: 200, body: { ticker: 42 } } });
ok(() => assert.equal(invalidIndex.code, 2));
ok(() => assert.match(invalidIndex.err, /getIndex: invalid response at ticker/));
await import("./responses.mjs");
console.log(`${checks} passed`);

