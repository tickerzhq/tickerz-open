import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { signed, textOf, type Envelope } from "../carry";
import { deployments, PUBLISHER } from "../deploy";
import { COSIGN, onFile, recountKey, seenBy, settleAll, TICKERZ, withRecount } from "../recounts";
import { recountIn, utc } from "../reports";
import { onchain, seconds, settle, type Question } from "../settle";
import { address, bare, contracts, finalOf, jobs, recounted, report, RULE, seal, sign, to58 } from "./help";

const DIR = mkdtempSync(path.join(tmpdir(), "recounts-")), ME = address(3);
process.on("exit", () => rmSync(DIR, { recursive: true, force: true }));
/** A file as npm run own-recount writes it, but for what is changed. */
function put(kind: "cosigns" | "finals", hash: string, key = 3, change: object = {}) {
  const folder = path.join(DIR, address(key), kind);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `${hash}.json`), JSON.stringify({ report_hash: hash, ...sign(key, COSIGN, hash), at: "2026-12-30T12:00:00.500Z", ...change }));
}

test("--recount takes tickerz or a real public key, and never repeats what was typed", () => {
  assert.equal(recountKey("tickerz"), TICKERZ);
  assert.equal(recountKey(ME), ME);
  // The zero point and one of order 2: anyone can sign for those.
  const zero = to58(Uint8Array.from({ length: 32 }, (_, i) => (i ? 0 : 1))), two = to58(Uint8Array.from({ length: 32 }, (_, i) => (i === 0 ? 0xec : i === 31 ? 0x7f : 0xff)));
  for (const bad of ["", "Tickerz", zero, two, "z".repeat(44), "../finals", `${ME} `]) assert.throws(() => recountKey(bad), { message: "--recount takes tickerz, or a public key in base58" }, bad);
});

test("a signature on file counts only for its own key and report", () => {
  const { hash } = seal(report()), other = seal(report({ value: "6" })).hash;
  assert.equal(onFile(DIR, ME, "finals", hash), null);
  put("finals", hash);
  assert.deepEqual(onFile(DIR, ME, "finals", hash), { signature: sign(3, COSIGN, hash), at: Date.parse("2026-12-30T12:00:00Z") / 1000 });
  assert.equal(onFile(DIR, ME, "cosigns", hash), null, "a folder stands for itself");
  assert.equal(onFile(DIR, ME, "finals", `../finals/${hash}`), null, "only a hash becomes a path");
  // What else the file says of itself is not believed, and not needed.
  put("finals", hash, 3, { by: address(4), ticker: "OTHER", value: "9" });
  assert.equal(onFile(DIR, ME, "finals", hash)?.signature.by, ME);
  const wrong = { message: `${path.join(DIR, ME, "finals", `${hash}.json`)}: not that key's signature on this report` };
  for (const change of [{ signature: sign(4, COSIGN, hash).signature }, { signature: sign(3, COSIGN, other).signature }, { signature: sign(3, "tickerz-report-v1:", hash).signature }, { signature: undefined }, { at: "soon" }, { at: undefined }]) {
    put("finals", hash, 3, change);
    assert.throws(() => onFile(DIR, ME, "finals", hash), wrong, JSON.stringify(change));
  }
});

/** One question, and what the reports say of it: a provisional number, its final report a day later, and the keys that sign. */
const HOURS = 3600, T = 1796396400, DAY = 24 * HOURS, PUB = address(1), iso = (t: number) => new Date(t * 1000).toISOString();
const Q: Question = { ticker: "TEST", rule: RULE, period_start: "2026-11-01T00:00:00Z", period_end: "2026-12-01T00:00:00Z", above: "4", decimals: 0, deadline: iso(T + 3 * DAY).replace(".000Z", "Z") };
const LATE = T + 9 * DAY;
let made = 0;
/** A folder and a fresh number. Fresh, so no file of another test is about it. */
function number(value = "5") {
  const prov = seal(report({ value, unit: `things ${made++}`, published_at: iso(T) }));
  return { prov, final: bare(finalOf(prov, { published_at: iso(T + DAY) })) };
}
const signAt = (hash: string, key: number, at: number) => put("finals", hash, key, { at: iso(at) });
const entries = (...reports: Envelope[]) => reports.map((report) => ({ report }));

test("a signature on file counts from its own time, and one made after the deadline is late", () => {
  const { prov, final } = number(), list = entries(prov, final), keys = { publisher: PUB, recount: ME };
  const pays = () => { const { refused, ...s } = settle(Q, seenBy(list, PUB, ME, DIR), LATE, keys); return [s.answer, s.why, refused]; };
  assert.deepEqual(pays(), ["void", "no_recounted_number", []]);
  signAt(final.hash, 3, T + 2 * DAY);
  assert.deepEqual(pays(), ["yes", "above", []]);
  // A file cannot say the recount came before the report it is on.
  signAt(final.hash, 3, T);
  assert.equal(seenBy(list, PUB, ME, DIR).at(-1)!.at, T + DAY);
  signAt(final.hash, 3, T + 4 * DAY);
  assert.deepEqual(pays(), ["void", "came_late", []]);
  // Also when the report brings the same signature with it, and no time.
  const brings = entries(prov, { ...final, final_cosignature: sign(3, COSIGN, final.hash) });
  assert.equal(settle(Q, seenBy(brings, PUB, ME, DIR), LATE, keys).why, "came_late");
  // And when there is no file at all: nothing says when it was made, so it does not count. Tickerz's own does.
  assert.equal(settle(Q, seenBy(brings, PUB, ME, path.join(DIR, "none")), LATE, keys).why, "no_recounted_number");
});

test("another key's signature is left out, and what is no report is refused as it is without a key", () => {
  const { prov, final } = number(), tickerz = recounted(final), mine = { ...final, final_cosignature: sign(3, COSIGN, final.hash) };
  // Without this, settle refuses the whole report and the question is void.
  assert.equal(settle(Q, seenBy(entries(prov, tickerz), PUB, ME, DIR), T + DAY, { publisher: PUB, recount: ME }).refused.length, 0);
  assert.deepEqual([withRecount(tickerz, ME, DIR), withRecount(mine, ME, DIR)], [final, mine]);
  signAt(final.hash, 3, T + DAY);
  assert.deepEqual([withRecount(tickerz, ME, DIR), withRecount(final, ME, DIR)], [mine, mine]);
  const odd = [null, {}, { report: null }, { report: { hash: 5 } }, { report: { ...final, report: { ...final.report, value: "9" } } }] as unknown as { report: Envelope }[], keys = { publisher: PUB, recount: ME };
  const got = settle(Q, seenBy([...odd, ...entries(prov, final)], PUB, ME, DIR), LATE, keys);
  assert.deepEqual([got.answer, got.refused.map((x) => x.why)], ["yes", ["not_a_report", "not_a_report", "not_a_report", "not_a_report", "hash_mismatch"]]);
  signAt(final.hash, 3, T + DAY);
  put("finals", final.hash, 3, { signature: sign(4, COSIGN, final.hash).signature });
  assert.throws(() => seenBy(entries(final), PUB, ME, DIR), /not that key's signature/);
});

/** Every way two keys can stand to one question, with the answer all together. Keys 3 and 4 sign at the days given, or not at all. */
const both = [address(3), address(4)];
const twin = (f: Envelope, value: string) => bare(seal({ ...f.report, value, published_at: iso(T + DAY + 1) }));
type Case = { name: string; list: Envelope[]; signs: [Envelope, number, number][]; now: number; says: [string, string, number | null] };
const cases = (): Case[] => {
  const n = Array.from({ length: 8 }, () => number()), low = twin(n[5]!.final, "3"), same = twin(n[6]!.final, "9"), all = (i: number, ...more: Envelope[]) => [n[i]!.prov, n[i]!.final, ...more], f = (i: number) => n[i]!.final;
  return [
    { name: "both signed", list: all(0), signs: [[f(0), 3, 1], [f(0), 4, 2]], now: LATE, says: ["yes", "above", T + 3 * DAY] },
    { name: "one is missing at the deadline", list: all(1), signs: [[f(1), 3, 1]], now: LATE, says: ["void", "no_recounted_number", T + 3 * DAY] },
    { name: "one is missing and can still come", list: all(2), signs: [[f(2), 3, 1]], now: T + 2.5 * DAY, says: ["open", "waiting_for_the_number", null] },
    { name: "one is late", list: all(3), signs: [[f(3), 3, 1], [f(3), 4, 4]], now: LATE, says: ["void", "came_late", T + 3 * DAY] },
    { name: "one still waits out its day", list: all(4), signs: [[f(4), 3, 1], [f(4), 4, 2.5]], now: T + 3 * DAY, says: ["open", "waiting_for_corrections", null] },
    { name: "each signed another final report, and they pay the opposite", list: all(5, low), signs: [[f(5), 3, 1.5], [low, 4, 2]], now: LATE, says: ["void", "recounts_disagree", T + 3 * DAY] },
    { name: "each signed another final report, and they pay the same", list: all(6, same), signs: [[f(6), 3, 1.5], [same, 4, 2]], now: LATE, says: ["yes", "above", T + 3 * DAY] },
    { name: "nobody signed", list: all(7), signs: [], now: LATE, says: ["void", "no_recounted_number", T + 3 * DAY] },
  ];
};

test("a question asked of two recount keys pays only what both say", () => {
  for (const c of cases()) {
    for (const [e, key, day] of c.signs) signAt(e.hash, key, T + day * DAY);
    const got = settleAll(Q, entries(...c.list), c.now, PUB, both, DIR);
    assert.deepEqual([got.answer, got.why, got.fixed_at], c.says, c.name);
    assert.deepEqual(got.each.map((s) => s.recount), both);
    const [first] = got.each;
    if (got.answer === "yes") assert.equal(got.report, got.each.every((s) => s.report === first!.report) ? first!.report : null, c.name);
    // One key alone, named twice, is that key's own answer.
    const { recount: _, refused, ...alone } = first!, one = settleAll(Q, entries(...c.list), c.now, PUB, [ME, ME], DIR);
    assert.deepEqual([one.answer, one.why, one.report, one.each.length], [alone.answer, alone.why, alone.report, 1], c.name);
  }
  assert.throws(() => settleAll(Q, [], LATE, PUB, [], DIR), /name a recount key/);
});

test("a set of contracts holds one recount key: another key has other addresses, takes its own signature and refuses the other's", async () => {
  const at = (key?: string) => deployments(PUBLISHER, key).map((d) => d.address), other = at(ME);
  assert.deepEqual([at(), other.length, new Set([...at(), ...other]).size], [at(TICKERZ), 4, 8]);
  const { final } = number(), of3 = { ...final, final_cosignature: sign(3, COSIGN, final.hash) }, of4 = { ...final, final_cosignature: sign(4, COSIGN, final.hash) };
  for (const [key, mine, not] of [[both[0]!, of3, of4], [both[1]!, of4, of3]] as const) {
    const { numbers, clock } = await contracts(PUB, key);
    clock.now = BigInt(T + DAY);
    await assert.rejects(numbers.call("carry", [signed(not)]));
    await numbers.call("carry", [signed(withRecount(not, key, path.join(DIR, "none")))]);
    await numbers.call("carry", [signed(mine)]);
  }
});

test("two resolvers read together give the answer settleAll gives", async () => {
  for (const c of cases()) {
    for (const [e, key, day] of c.signs) signAt(e.hash, key, T + day * DAY);
    const says: string[] = [];
    for (const key of both) {
      const { numbers, deploy, clock } = await contracts(PUB, key), resolver = await deploy("TickerzResolver", [numbers.address]);
      for (const s of seenBy(entries(...c.list), PUB, key, DIR).sort((a, b) => a.at - b.at)) {
        if (s.at > c.now) continue;
        clock.now = BigInt(s.at);
        // A second final report without this key's signature is refused, as settle refuses it.
        await numbers.call("carry", [signed(s.report)]).catch(() => {});
      }
      clock.now = BigInt(c.now);
      says.push(await resolver.call("answer", [onchain(Q)]).then(([yes, no]: [bigint, bigint]) => (yes && no ? "void" : yes ? "yes" : "no"), (e: Error) => (assert.equal(e.message, "NotReady"), "open")));
    }
    const together = says.includes("void") || (says.includes("yes") && says.includes("no")) ? "void" : says.includes("open") ? "open" : says[0];
    assert.equal(settleAll(Q, entries(...c.list), c.now, PUB, both, DIR).answer, together, `${c.name}: ${says}`);
  }
});

const EVM = fileURLToPath(new URL("..", import.meta.url));
/** Loaded before the command: every request gets the answer in TEST_ANSWER. */
const STAND = `data:text/javascript,${encodeURIComponent("globalThis.fetch = async (u) => new URL(u).hostname === 'tickerz.com' ? new Response(process.env.TEST_ANSWER) : new Response('', { status: 404 })")}`;
/** One of the two commands, with every request answered by the real signed $JOBS report and none sent. */
function command(file: string, ...args: string[]) {
  const answer = JSON.stringify({ report: jobs.final });
  const r = spawnSync(process.execPath, ["--import", "tsx", "--import", STAND, file, ...args], { cwd: EVM, encoding: "utf8", env: { ...process.env, TEST_ANSWER: answer } });
  return { code: r.status, out: r.stdout, all: r.stdout + r.stderr };
}

test("npm run settle loads nothing the root's packages do not hold, such as the Solidity compiler", () => {
  const root = JSON.parse(readFileSync(path.join(EVM, "../package.json"), "utf8")) as { dependencies: object; devDependencies: object }, held = Object.keys({ ...root.dependencies, ...root.devDependencies });
  const files = new Set(["settle-cli.ts"]), packages = new Set<string>();
  for (const file of files) for (const [, from] of readFileSync(path.join(EVM, file), "utf8").matchAll(/^(?:import|export) (?!type )[^;]*?from "([^"]+)";/gm)) {
    if (from!.startsWith("./")) files.add(/\.\w+$/.test(from!) ? from!.slice(2) : `${from!.slice(2)}.ts`);
    else if (!from!.startsWith("node:")) packages.add(from!.split("/").slice(0, from!.startsWith("@") ? 2 : 1).join("/"));
  }
  assert.ok(files.has("reports.ts") && files.has("carry.ts") && !files.has("build.mjs"), [...files].join());
  assert.deepEqual([...packages].filter((p) => !held.includes(p)), []);
});

test("npm run settle answers for the recount keys named, and as before without one", () => {
  const list = path.join(DIR, "reports.json"), ask = (...more: string[]) => command("settle-cli.ts", "test/fixtures/jobs-question.json", list, "--at", "2026-12-12T00:00:00Z", ...more);
  writeFileSync(list, JSON.stringify(entries(jobs.provisional, jobs.final)));
  put("finals", jobs.final.hash, 3, { at: "2026-12-10T00:00:00.000Z" });
  const plain = JSON.parse(ask().out), mine = JSON.parse(ask("--recount", ME, "--recounts", DIR).out), two = JSON.parse(ask("--recount", ME, "--recount", "tickerz", "--recounts", DIR).out);
  assert.deepEqual(Object.keys(plain), ["question_id", "at", "answer", "why", "number", "fixed_at", "refused"]);
  assert.deepEqual([plain.answer, plain.why], ["open", "waiting_for_the_number"], "nobody but this test's key signed that final report in the file");
  assert.deepEqual([mine.answer, mine.why, mine.number.value, mine.fixed_at], ["no", "not_above", "-6000", "2026-12-11T00:00:00Z"]);
  assert.deepEqual(mine.recounts, [{ recount: ME, answer: "no", why: "not_above", report: jobs.final.hash, fixed_at: "2026-12-11T00:00:00Z", refused: [] }]);
  assert.deepEqual([two.answer, two.refused, two.recounts.map((x: { recount: string; answer: string }) => [x.recount, x.answer])], ["open", undefined, [[ME, "no"], [TICKERZ, "open"]]]);
  for (const bad of [["--recount", "5".repeat(88)], ["--recount"]]) {
    const r = ask(...bad);
    assert.ok(r.code !== 0 && r.out === "" && !r.all.includes("5".repeat(20)), r.all);
  }
  assert.deepEqual(JSON.parse(ask(`--recount=${ME}`, `--recounts=${DIR}`).out), mine, "both spellings of an option are one");
  // A wrong folder is an error. Read as a key that never signed, it would void the question.
  const lost = ask("--recount", ME, "--recounts", path.join(DIR, "none"));
  assert.ok(lost.code !== 0 && lost.out === "" && lost.all.includes(`has no folder for ${ME}`), lost.all);
  for (const bad of [["--recuont", ME], ["--at"], [ME]]) assert.deepEqual([ask(...bad).code, ask(...bad).out], [2, ""], bad.join(" "));
  assert.equal(command("settle-cli.ts", "reports", "JOBS", "2026-11-01", "--recount", ME).code, 2, "asking for reports takes no key");
});

test("npm run settle answers as of when its reports were read, never later", () => {
  const list = path.join(DIR, "read.json"), signed = Date.parse("2026-12-10T00:00:00Z"), day = 86_400_000, run = 300_000;
  put("finals", jobs.final.hash, 3, { at: new Date(signed).toISOString() });
  const at = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const ask = (read_at: string | undefined, ...more: string[]) => {
    writeFileSync(list, JSON.stringify(entries(jobs.provisional, jobs.final).map((e) => ({ ...e, ...(read_at ? { read_at } : {}) }))));
    return command("settle-cli.ts", "test/fixtures/jobs-question.json", list, "--recount", ME, "--recounts", DIR, ...more);
  };
  const says = (r: { out: string }) => { const a = JSON.parse(r.out); return [a.answer, a.why]; };
  // Read an hour after the recount signed the final number: a correction signed since is not in it, however late the command runs.
  assert.deepEqual(says(ask(at(signed + 3_600_000))), ["open", "waiting_for_corrections"]);
  // A correction carries the time its run began, so the day is over for this file only a run later.
  assert.deepEqual(says(ask(at(signed + day + run - 1_000))), ["open", "waiting_for_corrections"]);
  assert.deepEqual(says(ask(at(signed + day + run))), ["no", "not_above"]);
  assert.deepEqual(says(ask(undefined)), ["no", "not_above"], "a file with no read time answers as of now, as before");
  const later = ask(at(signed + 3_600_000), "--at", at(signed + 2 * day));
  assert.ok(later.code !== 0 && later.out === "" && later.all.includes("ask for them again"), later.all);
  const read = JSON.parse(command("settle-cli.ts", "reports", "JOBS", "2026-11-01").out);
  assert.ok(Math.abs(Date.parse(read[0].read_at) - Date.now()) < 120_000 && read[0].report.hash === jobs.final.hash);
});

test("npm run settle counts Tickerz's recount from when it was signed, and never guesses that time", async () => {
  const TICKERZ_KEYS = { publisher: PUBLISHER, recount: TICKERZ }, QUESTION = JSON.parse(readFileSync(path.join(EVM, "settle-question.json"), "utf8")) as Question;
  const list = path.join(DIR, "unemp.json"), real = JSON.parse(readFileSync(path.join(EVM, "test/fixtures/unemp-2026-10-01.json"), "utf8")) as Envelope;
  const ask = (entry: object, at: string) => { writeFileSync(list, JSON.stringify([entry])); return command("settle-cli.ts", "settle-question.json", list, "--at", at); };
  const says = (r: { out: string }) => { const a = JSON.parse(r.out); return [a.answer, a.why, a.fixed_at]; };
  // The report is dated November 7. finals/ in this repo says the recount signed it on December 30 at 16:52:58.
  const fixed = "2026-12-31T16:52:58Z", seen = seenBy([{ report: real }], TICKERZ_KEYS.publisher, TICKERZ, "", recountIn([{ report: real }]));
  assert.deepEqual(seen.map((x) => utc(x.at)), ["2026-11-07T15:10:12Z", "2026-12-30T16:52:58Z"]);
  const state = (now: string) => { const a = settle(QUESTION, seen, seconds(now), TICKERZ_KEYS); return [a.answer, a.why, a.fixed_at && utc(a.fixed_at)]; };
  assert.deepEqual([state("2026-12-31T16:52:57Z"), state(fixed)], [["open", "waiting_for_corrections", fixed], ["yes", "above", fixed]]);
  assert.deepEqual(says(ask({ report: real }, "2026-12-30T12:00:00Z")), ["open", "waiting_for_the_number", null], "before the recount signed");
  // A changed time is refused where finals/ has the real one. A copy of the program with no finals/ has only the file to go by.
  for (const at of ["2000-01-01T00:00:00.000Z", "2026-11-08T16:52:58.000Z"]) assert.match(ask({ report: real, recounted_at: at }, "2026-12-01T00:00:00Z").all, /gives two times for the recount/);
  const alone = path.join(DIR, "alone/evm");
  mkdirSync(alone, { recursive: true });
  for (const f of ["carry", "keys", "recounts", "reports", "settle"]) copyFileSync(path.join(EVM, `${f}.ts`), path.join(alone, `${f}.ts`));
  copyFileSync(path.join(EVM, "package.json"), path.join(alone, "package.json"));
  symlinkSync(path.join(EVM, "node_modules"), path.join(alone, "node_modules"));
  const there = (await import(pathToFileURL(path.join(alone, "reports.ts")).href)) as typeof import("../reports");
  assert.equal(utc(there.recountIn([{ report: real, recounted_at: "2026-12-30T16:52:58.000Z" }])(real.hash)!.at), "2026-12-30T16:52:58Z");
  assert.throws(() => there.recountIn([{ report: real }])(real.hash), /does not say when the recount signed/);
  // A report that came as its signed text alone is the same report.
  const asText = { report: { ...real, text: textOf(real), report: {} }, recounted_at: "2026-12-30T16:52:58.000Z" };
  assert.deepEqual(says(ask(asText, "2026-12-30T12:00:00Z")), ["open", "waiting_for_the_number", null]);
  assert.equal(settle(QUESTION, seenBy([asText], PUBLISHER, TICKERZ, "", recountIn([asText])), seconds("2027-06-01T00:00:00Z"), TICKERZ_KEYS).answer, "yes");
  for (const recounted_at of ["0", "2026-12-30", "soon"]) assert.match(ask({ report: real, recounted_at }, "2026-12-30T12:00:00Z").all, /recounted_at in the reports file: not that key's signature/);
  assert.throws(() => recountIn([{ report: { ...real, hash: "0".repeat(64) } }])("0".repeat(64)), /does not say when the recount signed 0+: ask for them again/);
  assert.deepEqual(says(ask({ report: bare(real) }, "2026-12-30T12:00:00Z")), ["open", "waiting_for_the_number", null], "no signature in the file, none looked for");
  // The same report beside it without the signature hides nothing, before or after it.
  const timed = { report: real, recounted_at: "2026-12-30T16:52:58.000Z" }, plain = { report: bare(real) }, then = seconds("2026-11-20T00:00:00Z");
  for (const list of [[timed, plain], [plain, timed], [{ report: real }, plain], [plain, { report: real }]]) {
    assert.deepEqual(seenBy(list, PUBLISHER, TICKERZ, "", recountIn(list)).filter((x) => x.report.final_cosignature).map((x) => utc(x.at)), ["2026-12-30T16:52:58Z"]);
    assert.equal(settle(QUESTION, seenBy(list, PUBLISHER, TICKERZ, "", recountIn(list)), then, TICKERZ_KEYS).answer, "open");
  }
  assert.throws(() => recountIn([timed, { ...timed, recounted_at: "2026-11-08T16:52:58.000Z" }])(real.hash), /gives two times for the recount/);
  // With nothing to give its time, a signature inside a report is left out, whoever's it is.
  assert.equal(settle(QUESTION, seenBy([{ report: real }], PUBLISHER, TICKERZ, path.join(DIR, "none")), seconds("2027-06-01T00:00:00Z"), TICKERZ_KEYS).why, "no_recounted_number");
});

test("npm run deploy and npm run carry print the contracts of the recount key named", () => {
  const theirs = deployments(PUBLISHER, ME);
  put("finals", jobs.final.hash, 3);
  assert.deepEqual(JSON.parse(command("show.ts", "deploy", "--recount", ME).out), theirs);
  const plain = JSON.parse(command("show.ts", "carry", "JOBS").out), mine = JSON.parse(command("show.ts", "carry", "JOBS", "--recount", ME, "--recounts", DIR).out);
  assert.deepEqual([plain.recounted, plain.recount_key, plain.carry.to === mine.carry.to], [false, undefined, false]);
  assert.deepEqual([mine.recounted, mine.recount_key, mine.carry.to], [true, ME, theirs[1]!.address]);
  const [r] = signed({ ...jobs.final, final_cosignature: sign(3, COSIGN, jobs.final.hash) }).recount;
  assert.ok([mine.carry.data, mine.pyth_style_update].every((data: string) => data.includes(r.slice(2))));
  assert.deepEqual(JSON.parse(command("show.ts", "deploy", `--recount=${ME}`).out), theirs);
  // What npm passes when -- is left out, a misspelling, and a key in another word's place: never Tickerz's contracts.
  for (const bad of [["deploy", ME], ["deploy", "--recuont", ME], ["carry", "JOBS", ME], ["carry", "JOBS", "2026-11-01", ME], ["carry"], []]) {
    const r = command("show.ts", ...bad);
    assert.ok(r.code === 1 && r.out === "" && r.all.startsWith("npm run deploy"), `${bad}: ${r.all}`);
  }
  const two = command("show.ts", "deploy", "--recount", ME, "--recount", "tickerz");
  assert.deepEqual([two.code, two.all], [1, "One set of contracts holds one recount key. Print each set on its own\n"]);
});
