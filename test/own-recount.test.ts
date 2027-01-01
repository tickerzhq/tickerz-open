/**
 * A recount under a key of your own (scripts/own-recount.ts), the check that holds a receipt to it (src/recountCheck.ts)
 * and the workflow to copy (own-recount/recount.yml). Test keys, stand-ins for tickerz.com and the sources, no network.
 * Run: node --import tsx test/own-recount.test.ts
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { closeSync, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { recountKey } from "../evm/recounts";
import { indexByTicker, withdrawnOf } from "../oracle/src/lib/indices/registry";
import { FAMILY, RECOUNTED } from "../oracle/src/lib/oracle/coverage";
import { countFile, signFinals } from "../oracle/scripts/cosign";
import { cosign, reportHash, signReport, type Report, type ReportEnvelope } from "../oracle/src/lib/oracle/report";
import { ruleForPeriod, ruleHash } from "../oracle/src/lib/oracle/rules";
import { periodStartOf } from "../oracle/src/lib/oracle/solanaFeed";
import { base58Encode, keypairFromSecret } from "../oracle/src/lib/solanaTx";
import { run, type Net, type Wanted } from "../scripts/own-recount";
import { COSIGNER, verifyReceipt, type PrintReceipt, type Receipt } from "../src/receipt";
import { recountCheck } from "../src/recountCheck";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const json = <T>(f: string) => JSON.parse(readFileSync(path.resolve(ROOT, f), "utf8")) as T;
const TMP = mkdtempSync(path.join(tmpdir(), "own-recount-"));
const NOTHING = path.join(TMP, "nothing.json");
writeFileSync(NOTHING, "{}");
const fresh = () => mkdtempSync(path.join(TMP, "out-"));
/** A key made for this run, as solana-keygen writes one. */
function key() {
  const jwk = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" }), secret = JSON.stringify([...Buffer.from(jwk.d!, "base64url"), ...Buffer.from(jwk.x!, "base64url")]);
  return { secret, address: keypairFromSecret(secret).address };
}
const me = key(), other = key(), PUB = key(), CONTACT = "someone@example.org";

const jobs = json<{ final: ReportEnvelope; provisional: ReportEnvelope }>("evm/test/fixtures/jobs-2026-11-01.json");
const FINAL: ReportEnvelope = { ...jobs.final, provisional_at: jobs.provisional.report.published_at };
const NAMED: Wanted[] = [{ ticker: "JOBS", period: "2026-11-01" }];
const FIRST = Date.parse(jobs.provisional.report.published_at), HOUR = 3600e3, LATER = Date.parse("2026-12-30T12:00:00Z");
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
/** The Bureau's answer that makes November's change this many jobs. */
const bls = (change: number) => answer({ status: "REQUEST_SUCCEEDED", Results: { series: [{ data: [{ year: "2026", period: "M11", value: String(159000 + change / 1000) }, { year: "2026", period: "M10", value: "159000" }] }] } });

/** One run against stand-ins: what it printed, its problems, and every request it made. */
async function go(out: string, site: (url: string) => unknown, source: () => Response | Promise<Response>, net: Net & { wanted?: Wanted[]; key?: { secret: string } } = {}) {
  const lines: string[] = [], asked: string[] = [], sources: { url: string; init?: RequestInit }[] = [];
  const { wanted = NAMED, key: k = me, ...rest } = net;
  const problems = await run(wanted, out, k.secret, CONTACT, (l) => lines.push(l), {
    now: () => LATER, pauseMs: 0,
    site: (async (url: string) => { asked.push(url.replace("https://tickerz.com", "")); const body = site(url); return body instanceof Response ? body : body === undefined ? answer({}, 404) : answer(body); }) as typeof fetch,
    source: (async (url: string, init?: RequestInit) => { sources.push({ url, init }); return source(); }) as typeof fetch,
    ...rest,
  });
  // On every run here: the key is in no request and in no file the run wrote, in any way it is usually written.
  const sent = JSON.stringify([asked, sources.map(({ url, init }) => [url, [...new Headers(init?.headers)], String(init?.body ?? "")])]);
  const wrote = existsSync(out) ? readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(path.join(f.parentPath, f.name), "utf8")).join("\n") : "";
  const bytes = Buffer.from(JSON.parse(k.secret) as number[]);
  for (const form of [k.secret.slice(1, 40), base58Encode(bytes).slice(0, 24), bytes.toString("hex").slice(0, 32), bytes.toString("base64").slice(0, 24)]) assert.ok(![sent, decodeURIComponent(sent.replace(/%(?![0-9a-f]{2})/gi, "%25")), wrote, lines.join("\n")].some((t) => t.includes(form)), "the key was sent or written");
  return { lines, problems, asked, sources, text: lines.join("\n") };
}
/** Who may read a file, and what it says, from one opening of it. */
function look(file: string) {
  const f = openSync(file, "r");
  try { return { mode: fstatSync(f).mode & 0o777, text: readFileSync(f, "utf8") }; } finally { closeSync(f); }
}
const files = (out: string, k = me) => (existsSync(path.join(out, k.address)) ? ["cosigns", "disputes", "late", "finals"].flatMap((d) => { const p = path.join(out, k.address, d); return existsSync(p) ? readdirSync(p).map((f) => `${d}/${f}`) : []; }) : []);
const never = () => { throw new Error("the source was asked"); };

/** A report signed by the test publisher, true to the rule in this copy but for what is changed. */
function made(ticker: string, period: string, change: Partial<Report> = {}): ReportEnvelope {
  const rule = ruleForPeriod(indexByTicker(ticker)!, period), at = change.published_at ?? "2026-12-29T15:10:12.000Z";
  return signReport({
    schema: "tickerz-report/1", kind: "index", ticker, period, period_start: periodStartOf(period, rule.cadence), cadence: rule.cadence, value: "-6000", decimals: rule.decimals, unit: rule.unit, status: "provisional",
    corrects: null, finalizes: null, rule: { version: rule.version, hash: ruleHash(rule) }, settleable: rule.settleable, sources: [{ provider: "x", value: "-6000", snapshot_sha256: "cd".repeat(32), fetched_at: at }],
    agreement: "official", published_at: at, publisher: PUB.address, ...change,
  }, PUB.secret, undefined, { pqSeed: null });
}
const finalOf = (p: ReportEnvelope, change: Partial<Report> = {}): ReportEnvelope =>
  ({ ...signReport({ ...p.report, status: "final", finalizes: p.hash, published_at: new Date(Date.parse(p.report.published_at) + 25 * HOUR).toISOString(), ...change }, PUB.secret, undefined, { pqSeed: null }), provisional_at: p.report.published_at });
const receiptOf = (env: ReportEnvelope) => ({ kind: "print", proof: { envelope: env } }) as unknown as Receipt;
const cli = (script: string, args: string[], env: Record<string, string> = {}) => {
  // Every request a command makes is answered 404 by a stand-in, so a check that breaks cannot reach the network either.
  const r = spawnSync(process.execPath, ["--import", "tsx", "--import", "./test/fixtures/fake-receipt-api.ts", `scripts/${script}`, ...args], { cwd: ROOT, encoding: "utf8", env: { ...process.env, RECOUNT_KEY: undefined, RECOUNT_CONTACT: undefined, FAKE_RECEIPT_API: NOTHING, ...env } });
  return { code: r.status, out: r.stdout + r.stderr };
};

let passed = 0;
async function check(title: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`ok ${title}`);
}

async function main() {
  // Whatever forgets its stand-in is caught here, and never reaches the network.
  const strays: string[] = [];
  globalThis.fetch = (async (url: unknown) => { strays.push(String(url)); throw new Error("the network was used"); }) as typeof fetch;

  await check("a number that is final already is counted and signed in one run, and the next run asks for nothing", async () => {
    const out = fresh(), one = await go(out, () => FINAL, () => bls(-6000));
    assert.deepEqual([one.problems, one.asked.length, files(out)], [[], 1, [`cosigns/${FINAL.report.finalizes}.json`, `finals/${FINAL.hash}.json`]], one.text);
    assert.equal(json<{ by: string }>(path.join(out, me.address, files(out)[1]!)).by, me.address);
    assert.match(one.lines.at(-1)!, /^Counted 1, signed 1 final, 0 problems\./);
    const two = await go(out, never, never);
    assert.deepEqual([two.problems, two.asked, files(out).length], [[], [], 2]);
  });

  await check("a provisional number is counted first, and its final report signed later without asking the source again", async () => {
    const out = fresh(), one = await go(out, () => jobs.provisional, () => bls(-6000), { now: () => FIRST + HOUR });
    assert.deepEqual([one.problems, files(out)], [[], [`cosigns/${jobs.provisional.hash}.json`]], one.text);
    // Asked for because this key counted it, though another number was named.
    const two = await go(out, (url) => (url.includes("/jobs/") ? FINAL : undefined), never, { wanted: [{ ticker: "CPI", period: "2026-11-01" }] });
    assert.deepEqual([two.problems.length, files(out)[1]], [1, `finals/${FINAL.hash}.json`], two.text);
    assert.match(two.problems[0]!, /^\$CPI 2026-11-01: not looked at \(tickerz\.com answered 404\)$/);
  });

  await check("a final report's signature is dated after the last report was read, not when the reading began", async () => {
    const out = fresh();
    await go(out, () => jobs.provisional, () => bls(-6000), { now: () => FIRST + HOUR });
    // Tickerz's answer takes an hour, and a question's deadline passes in between.
    let clock = LATER;
    const r = await go(out, (url) => { clock += HOUR; return url.includes("/jobs/") ? FINAL : undefined; }, never, { now: () => clock, wanted: [{ ticker: "CPI", period: "2026-11-01" }] });
    assert.equal(r.asked.length, 2, r.text);
    assert.equal(json<{ at: string }>(path.join(out, me.address, "finals", `${FINAL.hash}.json`)).at, new Date(LATER + 2 * HOUR).toISOString());
  });

  await check("Tickerz's recount dates each final signature after its report was read, not when the run began", async () => {
    const out = fresh(), first = jobs.provisional;
    mkdirSync(path.join(out, "cosigns"));
    writeFileSync(path.join(out, "cosigns", `${first.hash}.json`), JSON.stringify(countFile(first, { cosignature: cosign(first.hash, me.secret), how: "" }, new Date(FIRST + HOUR).toISOString())));
    let clock = LATER;
    assert.equal(await signFinals(out, me.secret, () => clock, async () => { clock += HOUR; return FINAL; }, () => {}), 1);
    assert.equal(json<{ at: string }>(path.join(out, "finals", `${FINAL.hash}.json`)).at, new Date(LATER + HOUR).toISOString());
  });

  await check("another count is a dispute in time and late after it, from the provisional date, and is never signed", async () => {
    for (const env of [jobs.provisional, FINAL]) for (const [hours, kind] of [[1, "disputes"], [7, "late"]] as const) {
      const out = fresh(), r = await go(out, () => env, () => bls(12000), { now: () => FIRST + hours * HOUR }), at = `${kind}/${jobs.provisional.hash}.json`;
      assert.deepEqual([files(out), r.problems.length], [[at], 1], r.text);
      assert.match(r.problems[0]!, /^\$JOBS 2026-11-01: your count is 12000, Tickerz signed -6000/);
      const f = json<Record<string, unknown>>(path.join(out, me.address, at));
      assert.deepEqual([f.signed, f.recounted, f.signature], ["-6000", "12000", undefined]);
      // It stays a problem, and the source is not asked until it gives the number that was signed.
      const again = await go(out, () => env, never, { now: () => FIRST + 30 * HOUR });
      assert.deepEqual([files(out), again.problems.length, again.sources.length], [[at], 1, 0], again.text);
      assert.match(again.text, /your count was another number/);
    }
  });

  await check("a source that fails, or a request that throws, writes nothing and is a problem", async () => {
    for (const source of [() => new Response("no", { status: 503 }), () => { throw new Error("down\n::add-mask::x ##[add-mask]y"); }]) {
      const out = fresh(), r = await go(out, () => FINAL, source);
      assert.deepEqual([files(out), r.problems.length], [[], 1], r.text);
      assert.match(r.problems[0]!, /^\$JOBS 2026-11-01: no count \(.*\), nothing written$/);
      assert.ok(r.lines.every((l) => !/[\n]|^::|##\[/.test(l)), "no line is a command to GitHub's runner");
    }
  });

  await check("nothing is signed for a report that is not what it says, a correction, a record, a number taken back, or a rule this copy does not have", async () => {
    const good = made("JOBS", "2026-11-01"), was = { publisher: PUB.address }, back = RECOUNTED.flatMap((t) => withdrawnOf(t).map((w) => made(t, w.period)))[0]!;
    const cases: [string, ReportEnvelope, RegExp, number, (Net & { wanted?: Wanted[] })?][] = [
      ["a changed provisional_at", { ...FINAL, provisional_at: "2026-12-04T15:10:12.247Z" }, /not of the number it names/, 1],
      ["another ticker", made("CPI", "2026-11-01"), /another number/, 1, was],
      ["another period", made("JOBS", "2026-10-01"), /another number/, 1, was],
      ["another publisher", good, /not a report Tickerz signed/, 1],
      ["a changed value", { ...FINAL, report: { ...FINAL.report, value: "12000" } }, /hash_mismatch/, 1],
      ["a correction", made("JOBS", "2026-11-01", { status: "corrected", corrects: good.hash }), /a correction/, 0, was],
      ["a record", made("JOBS", "2026-11-01", { agreement: "record" }), /from the record/, 0, was],
      ["a false unit", made("JOBS", "2026-11-01", { unit: "MILLION jobs" }), /not the rule in this copy/, 1, was],
      ["a false rule hash", made("JOBS", "2026-11-01", { rule: { version: 1, hash: "ab".repeat(32) } }), /not the rule in this copy/, 1, was],
      ["a false start", made("JOBS", "2026-11-01", { period_start: 0 }), /not the rule in this copy/, 1, was],
    ];
    // Signed by hand: Tickerz's own code refuses to sign a final report that names no provisional one.
    const loose = { ...good.report, status: "final" as const }, hash = reportHash(loose);
    const { createPrivateKey, sign } = await import("node:crypto");
    const signer = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from((JSON.parse(PUB.secret) as number[]).slice(0, 32))]), format: "der", type: "pkcs8" });
    cases.push(["a final that names no provisional", { report: loose, hash, signature: { by: PUB.address, signature: base58Encode(sign(null, Buffer.concat([Buffer.from("tickerz-report-v1:"), Buffer.from(hash, "hex")]), signer)) }, cosignatures: [] }, /neither a provisional nor a final/, 1, was]);
    cases.push(["a number Tickerz took back", back, /took this number back/, 0, { ...was, wanted: [{ ticker: back.report.ticker, period: back.report.period }] }]);
    for (const [title, env, why, problems, net] of cases) {
      const out = fresh(), r = await go(out, () => env, () => bls(-6000), net);
      assert.deepEqual([files(out), r.problems.length, r.sources.length], [[], problems, 0], `${title}: ${r.text}`);
      assert.match(r.text, why, title);
    }
    const out = fresh();
    assert.deepEqual([(await go(out, () => good, () => bls(-6000), was)).problems, files(out)], [[], [`cosigns/${good.hash}.json`]], "the same report, unchanged, is signed");
  });

  await check("a second final report for a period is not signed, and the check names the first", async () => {
    const out = fresh(), p = made("JOBS", "2026-11-01"), one = finalOf(p), two = finalOf(p, { published_at: "2026-12-30T17:00:00.000Z" }), net = { publisher: PUB.address, now: () => LATER + 9 * HOUR };
    assert.deepEqual((await go(out, () => one, () => bls(-6000), net)).problems, []);
    const r = await go(out, (url) => (url.includes("signed") ? { numbers: [] } : two), never, { ...net, wanted: [{ ticker: "JOBS", period: null }] });
    assert.deepEqual(r.problems, ["$JOBS 2026-11-01: final, and not signed"]);
    assert.equal(files(out).filter((f) => f.startsWith("finals/")).length, 1);
    assert.deepEqual(recountCheck(receiptOf(two), me.address, out), { id: "recount_key", status: "fail", detail: `${me.address} signed another final report for this period: ${one.hash}` });
    assert.equal(recountCheck(receiptOf(one), me.address, out).status, "pass");
  });

  await check("a number counted once is never signed with another value, whichever report brings it", async () => {
    const net = { publisher: PUB.address, now: () => LATER + 60 * HOUR }, worth = (value: string, published_at?: string) => made("JOBS", "2026-11-01", { value, sources: [{ provider: "x", value, snapshot_sha256: "cd".repeat(32), fetched_at: "2026-12-29T15:10:12.000Z" }], ...(published_at ? { published_at } : {}) });
    const first = worth("-6000"), again = "2026-12-29T15:10:12.001Z";
    // Counted and signed at one value. The source moves, and the same number comes in a new report with the new value.
    const a = fresh();
    assert.deepEqual((await go(a, () => first, () => bls(-6000), net)).problems, []);
    for (const env of [worth("12000", again), finalOf(worth("12000", again))]) {
      const r = await go(a, () => env, () => bls(12000), net);
      assert.deepEqual([files(a), r.sources.length], [[`cosigns/${first.hash}.json`], 0], r.text);
      assert.match(r.problems[0]!, /you counted -6000 before, and this report says 12000/);
    }
    // Disputed, and the same value is signed again once the source gives it. The right value, signed again, is signed.
    const b = fresh();
    assert.equal((await go(b, () => first, () => bls(12000), net)).problems.length, 1);
    const same = await go(b, () => finalOf(worth("-6000", again)), () => bls(-6000), net);
    assert.deepEqual([files(b).length, same.problems.length, same.sources.length], [1, 1, 0], same.text);
    assert.deepEqual((await go(b, () => finalOf(worth("12000", again)), () => bls(12000), net)).problems, []);
    // Equal first, another count of a second report later: no final report of the first is signed either.
    const c = fresh(), second = worth("-6000", again);
    await go(c, () => first, () => bls(-6000), net);
    assert.match((await go(c, () => second, () => bls(12000), net)).text, /you counted both -6000 and 12000, so no final report is signed/);
    const last = await go(c, () => finalOf(first), never, net);
    assert.deepEqual([files(c).filter((f) => f.startsWith("finals/")), last.problems.length], [[], 1], last.text);
  });

  await check("one run at a time with a key, and a file the key did not write stops the run", async () => {
    const out = fresh(), folder = path.join(out, me.address);
    let open: (() => void) | undefined;
    const slow = go(out, () => FINAL, () => new Promise<Response>((done) => { open = () => done(bls(-6000)); }));
    while (!existsSync(path.join(folder, ".lock"))) await new Promise((done) => setTimeout(done, 1));
    const beside = await go(out, never, never);
    assert.match(beside.problems.join(), /^Another run holds .*\.lock, or one was stopped halfway\. If none is running, delete that file\. Nothing was counted or signed$/);
    while (!open) await new Promise((done) => setTimeout(done, 1));
    open();
    assert.deepEqual([(await slow).problems, existsSync(path.join(folder, ".lock")), files(out).length], [[], false, 2]);

    const good = json<Record<string, unknown>>(path.join(folder, "cosigns", `${FINAL.report.finalizes}.json`)), h = "ab".repeat(32);
    const planted: [string, string, unknown][] = [
      ["cosigns", h, { ...good, report_hash: h }], ["finals", h, { ...good, report_hash: h }], ["cosigns", h, good], ["cosigns", FINAL.report.finalizes!, { ...good, by: other.address }],
      ["cosigns", FINAL.report.finalizes!, { ...good, ...cosign(FINAL.report.finalizes!, other.secret) }], ["disputes", h, { report_hash: h }], ["late", h, null], ["finals", "x", good],
    ];
    for (const [kind, file, body] of planted) {
      const dir = fresh();
      mkdirSync(path.join(dir, me.address, kind), { recursive: true });
      writeFileSync(path.join(dir, me.address, kind, `${file}.json`), JSON.stringify(body));
      const r = await go(dir, never, never);
      assert.deepEqual([r.problems, r.asked], [[`${kind}/${file}.json is not a file this key wrote. Nothing was counted or signed`], []]);
      assert.ok(!existsSync(path.join(dir, me.address, ".lock")));
    }
  });

  await check("a report that could decide no question is not signed, and a hash that is a path hides nothing", async () => {
    const was = { publisher: PUB.address };
    for (const [change, why] of [[{ kind: "launch" }, /not in the one form/], [{ extra: 1 }, /not in the one form/], [{ published_at: "2026-10-30T15:10:12.000Z" }, /dated before its period began/]] as const) {
      const out = fresh(), r = await go(out, () => made("JOBS", "2026-11-01", change as Partial<Report>), never, was);
      assert.deepEqual([files(out), r.problems.length], [[], 1], r.text);
      assert.match(r.problems[0]!, why);
    }
    const out = fresh();
    await go(out, () => jobs.provisional, () => bls(-6000), { now: () => FIRST + HOUR });
    const r = await go(out, (url) => (url.includes("/jobs/") ? { ...FINAL, hash: `../cosigns/${jobs.provisional.hash}` } : FINAL), never, { wanted: [{ ticker: "CPI", period: "2026-11-01" }] });
    assert.ok(r.problems.includes("$JOBS 2026-11-01: final, and not signed"), r.text);
  });

  await check("every request to a source says who is asking, and none names Tickerz, for every index that can be counted", async () => {
    const mine = RECOUNTED.filter((t) => FAMILY[indexByTicker(t)!.fetch.kind] !== "senses"), day = { month: "2026-11-01", week: "2026-12-19", day: "2026-12-18", hour: "2026-12-28T05" };
    const reports = mine.map((t) => made(t, day[ruleForPeriod(indexByTicker(t)!, "2026-12-19").cadence])), quiet = new Set(mine);
    strays.length = 0;
    // Some readers wait between tries. The waits are the reader's own and show nothing here.
    // $MODELS is asked for only with an OpenRouter key. This one is made up, and no request leaves the test.
    const key = process.env.OPENROUTER_API_KEY;
    process.env.OPENROUTER_API_KEY = "test";
    const wait = globalThis.setTimeout;
    globalThis.setTimeout = ((fn: () => void, _ms?: number, ...rest: []) => wait(fn, 0, ...rest)) as typeof setTimeout;
    try {
      for (const env of reports) {
        const r = await go(fresh(), () => env, () => new Response("{}", { status: 404 }), { publisher: PUB.address, wanted: [{ ticker: env.report.ticker, period: env.report.period }] });
        for (const { url, init } of r.sources) {
          assert.equal(new Headers(init?.headers).get("user-agent"), `own-recount (${CONTACT})`, url);
          const all = `${decodeURIComponent(url)} ${JSON.stringify([...new Headers(init?.headers)])} ${String(init?.body ?? "")}`;
          assert.doesNotMatch(all, /tickerz/i, env.report.ticker);
          quiet.delete(env.report.ticker);
        }
        assert.equal(r.problems.length, 1, r.text);
      }
    } finally {
      globalThis.setTimeout = wait;
      if (key === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = key;
    }
    assert.deepEqual([strays, [...quiet]], [[], []], "none used the network directly, and each asked its source");
  });

  await check("requests to tickerz.com come one at a time with a pause, at most 50 numbers a run, and never carry the contact", async () => {
    const days = Array.from({ length: 55 }, (_, i) => new Date(Date.parse("2026-12-28") - i * 24 * HOUR).toISOString().slice(0, 10)), reports = new Map(days.map((d) => [d, made("TSA", d)]));
    let busy = 0, most = 0, last = 0, asked = 0, shortest = Infinity;
    const site = (async (url: string, init?: RequestInit) => {
      asked++;
      most = Math.max(most, ++busy);
      shortest = Math.min(shortest, performance.now() - last);
      assert.ok(!JSON.stringify([url, [...new Headers(init?.headers)]]).includes(CONTACT), "the contact is for the sources");
      assert.equal(new Headers(init?.headers).get("user-agent"), "tickerz-open/own-recount");
      await new Promise((done) => setTimeout(done, 1));
      busy--;
      last = performance.now();
      // The list names another address for a report, and an index nobody asked for. Neither is followed.
      return url.includes("/signed?") ? answer({ numbers: [...days.map((period) => ({ ticker: "TSA", period, recount_status: "final", report_url: "https://example.org/x" })), { ticker: "CPI", period: "2026-11-01" }] }) : (assert.ok(url.startsWith("https://tickerz.com/api/indices/tsa/report?period=")), answer(reports.get(url.slice(-10))));
    }) as typeof fetch;
    const out = fresh(), r = await go(out, never, () => new Response("", { status: 404 }), { site, publisher: PUB.address, pauseMs: 20, wanted: [{ ticker: "TSA", period: null }] });
    assert.deepEqual([asked, most, files(out)], [51, 1, []]);
    assert.ok(shortest >= 18, `only ${shortest} ms between two`);
    assert.equal(r.problems.at(-1), "5 more were not looked at. Name a period to reach one");
    // No list: said, and the newest report is still looked at.
    const none = await go(fresh(), (url) => (url.includes("/signed?") ? undefined : FINAL), () => bls(-6000), { wanted: [{ ticker: "JOBS", period: null }] });
    assert.deepEqual([none.asked[1], none.problems], ["/api/indices/jobs/report", ["The list of signed numbers was not read (tickerz.com answered 404)"]]);
  });

  await check("the key is made once, for its owner alone, outside this repo, and no output or file repeats a secret", () => {
    const file = path.join(TMP, "key.json"), first = cli("own-recount.ts", ["--new-key", file]);
    assert.equal(first.code, 0, first.out);
    const { mode, text } = look(file);
    assert.equal(mode, 0o600);
    assert.ok(first.out.startsWith(`Your recount key: ${keypairFromSecret(text).address}\n`) && !first.out.includes(text.slice(1, 40)));
    assert.deepEqual([cli("own-recount.ts", ["--new-key", file]), look(file)], [{ code: 2, out: "That file exists. Nothing was written\n" }, { mode, text }]);
    for (const inside of ["key.json", path.join(ROOT, "src", "key.json")]) assert.deepEqual([cli("own-recount.ts", ["--new-key", inside]), existsSync(path.resolve(ROOT, inside))], [{ code: 2, out: "Keep the key outside this folder\n" }, false]);

    const secret58 = base58Encode(Uint8Array.from(JSON.parse(me.secret) as number[])), shut = (r: { code: number | null; out: string }, code: number, says: RegExp) => {
      assert.equal(r.code, code, r.out);
      assert.match(r.out, says);
      for (const s of [me.secret, me.secret.slice(1, 30), secret58, secret58.slice(0, 20)]) assert.ok(!r.out.includes(s), "a secret was printed");
    };
    for (const s of [me.secret, secret58]) {
      shut(cli("own-recount.ts", ["JOBS", "--key", s, "--contact", CONTACT]), 2, /^The recount key could not be read\n$/);
      shut(cli("own-recount.ts", ["JOBS", s, "--contact", CONTACT]), 2, /^npm run own-recount/);
      shut(cli("own-recount.ts", ["JOBS", `--${s}`]), 2, /^npm run own-recount/);
      shut(cli("verify-receipt.ts", ["pi-roam/test/jobs-receipt.json", "--recount", s]), 2, /^--recount takes tickerz, or a public key in base58\n$/);
      shut(cli("own-recount.ts", ["JOBS"], { RECOUNT_KEY: s }), 2, /^--contact takes/);
    }
    shut(cli("own-recount.ts", ["JOBS"], { RECOUNT_KEY: `${me.secret.slice(0, -2)}]`, RECOUNT_CONTACT: CONTACT }), 2, /^The recount key could not be read\n$/);
  });

  await check("bad arguments and indexes with nothing to count again are refused before any request", () => {
    const ask = (...words: string[]) => cli("own-recount.ts", [...words, "--contact", CONTACT], { RECOUNT_KEY: me.secret });
    for (const words of [[], [""], ["JOBS:2026-13-01"], ["JOBS:2026-11-01:x"], ["J"]]) assert.equal(ask(...words).code, 2, words.join(" "));
    const senses = RECOUNTED.filter((t) => FAMILY[indexByTicker(t)!.fetch.kind] === "senses");
    assert.ok(senses.length > 0);
    // Every one of them, each after an index that is fine.
    for (const t of senses) assert.match(ask(`JOBS,${t}`).out, new RegExp(`^\\$${t} is counted by Tickerz's own job in this repo`));
    assert.match(ask("NOSUCH").out, /^\$NOSUCH is not recounted from its source/);
  });

  await check("a receipt is held to the key named: each answer in words", async () => {
    const out = fresh(), K = me.address, p = made("JOBS", "2026-11-01"), f = finalOf(p), says = (env: ReportEnvelope, dir = out, k = K) => { const c = recountCheck(receiptOf(env), k, dir); return [c.status, c.detail]; };
    assert.deepEqual(says(p), ["fail", `no signature by ${K} on this report`]);
    assert.deepEqual(says({ ...p, cosignatures: [cosign(p.hash, other.secret), cosign(p.hash, me.secret)] }), ["pass", `${K} signed this provisional report. It is not final`]);
    assert.deepEqual(says({ ...f, final_cosignature: cosign(f.hash, me.secret) }), ["pass", `${K} signed this final report`]);
    assert.deepEqual(says({ ...f, cosignatures: [cosign(p.hash, me.secret)] }), ["fail", `${K} signed only the provisional report, not this final one`]);
    for (const wrong of [cosign(p.hash, me.secret), { ...cosign(f.hash, other.secret), by: K }, { ...cosign(p.hash, me.secret), hash: p.hash }]) assert.equal(says({ ...f, final_cosignature: wrong })[0], "fail");
    // One that is not final cannot borrow the signature on a report it names.
    const borrows = { ...p.report, value: "12000", finalizes: p.hash };
    assert.equal(says({ ...p, report: borrows, hash: reportHash(borrows), cosignatures: [cosign(p.hash, me.secret)] })[0], "fail");
    assert.equal(says({ ...f, hash: p.hash })[0], "fail");
    assert.deepEqual(says(made("JOBS", "2026-11-01", { status: "corrected", corrects: f.hash })), ["fail", "no recount signs a correction"]);
    assert.deepEqual(recountCheck({ kind: "forecast" } as Receipt, K, out).detail, "no recount signs a forecast or a dataset count");
    assert.equal(recountCheck(null as unknown as Receipt, K, out).status, "fail", "it never throws");

    await go(out, () => p, () => bls(12000), { publisher: PUB.address });
    assert.deepEqual(says(f), ["fail", `${K} counted 12,000, and Tickerz signed -6,000`]);
    writeFileSync(path.join(out, K, "late", `${p.hash}.json`), JSON.stringify({ signed: "0", recounted: "9\nPASS" }));
    assert.deepEqual(says(p), ["fail", `no signature by ${K} on this report`], "a number that is no number is not repeated");
    // A file is only as good as the signature in it.
    mkdirSync(path.join(out, K, "finals"), { recursive: true });
    const at = path.join(out, K, "finals", `${f.hash}.json`);
    for (const body of ["{", JSON.stringify({ ...cosign(p.hash, me.secret), at: "2026-12-30T00:00:00.000Z" }), JSON.stringify({ ...cosign(f.hash, me.secret), at: "soon" })]) {
      writeFileSync(at, body);
      assert.deepEqual(says(f), ["fail", `${at}: not that key's signature on this report`]);
    }
  });

  await check("only a real key can be named", () => {
    assert.deepEqual([recountKey("tickerz"), recountKey(me.address)], [COSIGNER, me.address]);
    // The zero point's own bytes, a point of order 2, one off the curve, and text that is no key.
    const low = (first: number, rest = 0) => base58Encode(Uint8Array.from({ length: 32 }, (_, i) => (i ? rest : first)));
    for (const bad of [low(1), base58Encode(Uint8Array.from({ length: 32 }, (_, i) => (i === 0 ? 0xec : i === 31 ? 0x7f : 0xff))), low(2), "", "Tickerz", "z".repeat(44), "../finals"]) assert.throws(() => recountKey(bad), { message: "--recount takes tickerz, or a public key in base58" }, bad);
  });

  await check("one of the known keys is enough for verifyReceipt, and each --recount is a demand of its own", async () => {
    const out = fresh(), file = "pi-roam/test/jobs-receipt.json", saved = json<{ receipt?: PrintReceipt }>(file), r = structuredClone(saved.receipt ?? (saved as unknown as PrintReceipt));
    r.proof.envelope.provisional_at = FINAL.provisional_at!;
    const status = (v: ReturnType<typeof verifyReceipt>) => v.checks.find((c) => c.id === "cosignatures")!.status;
    assert.equal(status(verifyReceipt(r, { cosigners: [COSIGNER, me.address] })), "pass");
    assert.deepEqual((await go(out, () => FINAL, () => bls(-6000))).problems, []);

    const plain = cli("verify-receipt.ts", [file]), mine = cli("verify-receipt.ts", [file, "--recount", me.address, "--recount", me.address, "--recounts", out]);
    assert.equal(plain.code, 0, plain.out);
    assert.doesNotMatch(plain.out, /recount_key|recount key you named/);
    const line = `PASS  recount_key     ${me.address} signed this final report\n`, more = " Each recount key you named signed it too.";
    assert.ok(mine.out.includes(line) && mine.out.includes(more), mine.out);
    assert.deepEqual([mine.code, mine.out.replace(line, "").replace(more, "")], [0, plain.out], "nothing else in the answer changes");
    const both = cli("verify-receipt.ts", [file, "--recount", me.address, "--recount", "tickerz", "--recounts", out]);
    assert.equal(both.code, 1);
    assert.match(both.out, /PASS {2}recount_key[^]*FAIL {2}recount_key {5}7TYV\w+ signed only the provisional report, not this final one\n\nREFUSED: recount_key\n/);
    assert.doesNotMatch(both.out, /ACCEPTED/);
  });

  await check("the workflow to copy keeps the key from pull requests and from the job that writes", () => {
    const yml = readFileSync(path.join(ROOT, "own-recount", "recount.yml"), "utf8"), [top = "", rest = ""] = yml.split(/^jobs:\n/m), [count = "", commit = ""] = rest.split(/^  commit:\n/m);
    assert.ok(count && commit);
    const uses = [...yml.matchAll(/uses: (.+)/g)].map((m) => m[1]!);
    assert.equal(uses.length, 6);
    for (const u of uses) assert.match(u, /^actions\/[\w-]+@[0-9a-f]{40} # v\d/);
    assert.match(top, /^on:\n  workflow_dispatch:\n(  #.*\n)+permissions:\n  contents: read\n/m);
    assert.doesNotMatch(yml.replace(/#.*/g, ""), /pull_request|push:|schedule/);
    assert.match(count, /environment: own-recount/);
    assert.doesNotMatch(count, /: write/);
    assert.equal(count.match(/persist-credentials: false/g)?.length, 2);
    assert.doesNotMatch(commit, /secrets|npm|npx|setup-node/);
    assert.equal(yml.match(/secrets\./g)?.length, 1);
    // What a repo's settings hold reaches a shell only through the environment.
    for (const m of yml.matchAll(/run: (\|\n(?: {10}.*\n)+|.*)/g)) assert.doesNotMatch(m[1]!, /\$\{\{/);
    assert.ok(readdirSync(path.join(ROOT, ".github", "workflows")).every((f) => !readFileSync(path.join(ROOT, ".github", "workflows", f), "utf8").includes("name: own-recount")));

    // Its guard on two finals for one period, as the runner would run it.
    const guard = /^ {10}(find recounts .*)$/m.exec(commit)![1]!, dir = fresh(), put = (k: string, name: string, period: string) => { const d = path.join(dir, "recounts", k, "finals"); mkdirSync(d, { recursive: true }); writeFileSync(path.join(d, `${name}.json`), JSON.stringify({ by: k, ticker: "JOBS", period, publisher: "p" })); };
    const sh = () => spawnSync("bash", ["-e", "-c", guard], { cwd: dir }).status;
    mkdirSync(path.join(dir, "recounts"));
    assert.equal(sh(), 0, "no finals is fine");
    put("a", "1", "2026-10-01"); put("a", "2", "2026-11-01"); put("b", "3", "2026-11-01");
    assert.equal(sh(), 0);
    put("a", "4", "2026-11-01");
    assert.equal(sh(), 1);
  });

  assert.deepEqual(strays, []);
  console.log(`${passed} passed`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => rmSync(TMP, { recursive: true, force: true }));
