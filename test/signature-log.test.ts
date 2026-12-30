/** The signature log: what gets in, what a changed file breaks, and what a stolen key cannot hide. No network. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { base58Encode } from "../oracle/src/lib/solanaTx";
import { bitcoinHeight, parseOts } from "../oracle/src/lib/ots";
import { cosign, signReport, type Report, type ReportEnvelope } from "../oracle/src/lib/oracle/report";
import { check, next, parse, sha256, type Line, type LogFile, type Signers } from "../src/signature-log";
import { logged, publisherLines, read, recounts, SIGNERS, write, type Net } from "../scripts/signature-log";

let passed = 0;
const ok = async (name: string, run: () => void | Promise<void>) => { await run(); passed++; console.log(`ok ${name}`); };
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const keys = () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519"), pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32), seed = privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32);
  return { address: base58Encode(pub), secret: base58Encode(Buffer.concat([seed, pub])) };
};
const PUB = keys(), REC = keys(), NEWREC = keys(), THIEF = keys(), signers = { publisher: [PUB.address], recount: [REC.address, NEWREC.address] };
const jobs = JSON.parse(readFileSync(path.join(root, "evm/test/fixtures/jobs-2026-11-01.json"), "utf8")) as { final: ReportEnvelope; provisional: ReportEnvelope };
const signed = (o: Partial<Report>, k = PUB) => signReport({ ...jobs.provisional.report, publisher: k.address, ...o }, k.secret, undefined, { pqSeed: null });
const pub = (e: ReportEnvelope): Line => ({ kind: "publisher", hash: e.hash, by: e.signature.by, signature: e.signature.signature });
const rec = (hash: string, k = REC): Line => ({ kind: "recount", hash, ...cosign(hash, k.secret) });
const day = (n: number) => new Date(Date.UTC(2026, 11, n, 17, 10));
const text = (l: Line) => `${l.kind} ${l.hash} ${l.by} ${l.signature}`;
const a = signed({ value: "1" }), b = signed({ value: "2" }), c = signed({ value: "3" });

type Listed = { hash: string; report: Report | null; signature: { by: string; signature: string } };
const listed = (e: ReportEnvelope, report: Report | null = e.report): Listed => ({ hash: e.hash, report, signature: e.signature });
/** tickerz.com's list of signed reports, `size` a page; `down` is the page that does not answer. */
const site = (entries: unknown[], { size = 2, down = -1, asked = [] as string[] } = {}) => (async (u: string | URL) => {
  const url = new URL(String(u)), from = Number(url.searchParams.get("after") ?? 0);
  asked.push(url.pathname + url.search);
  if (from / size === down) return new Response("no", { status: 503 });
  return Response.json({ reports: entries.slice(from, from + size), next: from + size < entries.length ? String(from + size) : null });
}) as typeof fetch;

await ok("a day's new signatures make one file, a day without any makes none, and each file names the one before", () => {
  const one = next([], [rec(a.hash), pub(a), pub(a)], signers, day(30))!;
  assert.equal(one.name, "2026-12-30T17-10-00Z.txt");
  assert.deepEqual(one.text.split("\n").slice(0, 3), ["tickerz-signature-log-v1", "at 2026-12-30T17:10:00Z", "previous none"]);
  assert.equal(next([one], [pub(a), rec(a.hash)], signers, day(31)), null);
  const two = next([one], [pub(a), pub(b), rec(a.hash, NEWREC)], signers, day(31))!;
  assert.equal(parse(two).previous, sha256(one.text));
  // A second recount key's signature on a report already logged is new too.
  assert.deepEqual(parse(two).lines.map((l) => [l.hash, l.by]), [[b.hash, PUB.address], [a.hash, NEWREC.address]]);
  assert.deepEqual([...check([two, one], signers).values()].map((x) => x.file), [one.name, one.name, two.name, two.name]);
  // The newest file is the one by name, in whatever order they are read.
  const three = next([two, one], [pub(c)], signers, new Date(day(31).getTime() + 1000))!;
  assert.equal(parse(three).previous, sha256(two.text));
  assert.throws(() => next([one], [pub(b)], signers, day(30)), /not_after/);
});

await ok("nothing gets in that its signer did not sign", () => {
  for (const [line, why] of [
    [{ ...pub(a), hash: b.hash }, /bad_signature/], [pub(signed({}, THIEF)), /unknown_signer/], [{ ...pub(a), by: REC.address }, /unknown_signer/],
    [rec(a.hash, THIEF), /unknown_signer/], [{ ...rec(a.hash), kind: "publisher", by: PUB.address }, /bad_signature/], [{ ...pub(a), hash: "x" }, /bad_hash/],
  ] as [Line, RegExp][]) assert.throws(() => next([], [line], signers, day(30)), why);
});

await ok("a file changed, dropped, put in between or written twice breaks the chain", () => {
  const files: LogFile[] = [];
  for (const [i, e] of [a, b, c].entries()) files.push(next(files, [pub(e), rec(e.hash)], signers, day(28 + i))!);
  const [one, two, three] = files as [LogFile, LogFile, LogFile];
  assert.equal(check(files, signers).size, 6);
  assert.throws(() => check([one, three], signers), /does_not_follow/);
  assert.throws(() => check([two, three], signers), /does_not_follow/);
  assert.throws(() => check([{ ...one, text: one.text.replace("T17:10:00Z", "T17:10:01Z") }, two, three], signers), /bad_shape/);
  // A forged line with a real signature, slipped into a file already followed by another.
  const head = one.text.split("\n").slice(0, 3), extra = [...parse(one).lines, pub(signed({ value: "9" }))].map(text).sort();
  assert.throws(() => check([{ ...one, text: [...head, ...extra, ""].join("\n") }, two, three], signers), /does_not_follow/);
  assert.throws(() => check([one, { ...two, text: two.text.replace(parse(two).lines[0]!.hash, a.hash) }], signers), /bad_signature/);
  assert.throws(() => check([one, { name: two.name, text: one.text.replace("2026-12-28T", "2026-12-29T").replace("previous none", `previous ${sha256(one.text)}`) }], signers), /twice/);
  assert.throws(() => parse({ ...one, text: [...head, ...parse(one).lines.map(text).reverse(), ""].join("\n") }), /not_sorted/);
  assert.throws(() => parse({ ...one, text: [...head, ""].join("\n") }), /bad_shape/, "a file with no line");
  assert.throws(() => parse({ name: "notes.txt", text: one.text }), /bad_name/);
  for (const bad of ["", one.text.slice(0, -1), one.text + "\n", one.text.replace("publisher ", "publisher  "), one.text.replace("v1", "v2")]) assert.throws(() => parse({ ...one, text: bad }));
});

await ok("the whole list is read, to its last page, and one bad entry keeps no other out", async () => {
  const old = signed({ value: "4", published_at: "2026-12-01T00:00:00.000Z" }), theirs = signed({ value: "5" }, THIEF), said: string[] = [], asked: string[] = [];
  // Bad entries: none at all, another key's, one whose text is not what was signed, and one with an order to the runner in it.
  const list = [listed(a), null, listed(theirs), listed(b, { ...b.report, published_at: "2026-12-05T00:00:00.000Z" }), { ...listed(a), hash: "x\n::error::made up" }, listed(old), listed(c, null)];
  const net: Net = { fetchImpl: site(list, { asked }), now: new Date("2026-12-05T00:00:00Z"), pauseMs: 0, signers };
  const got = await publisherLines("https://example.test", new Set([a.hash]), false, (s) => said.push(s), net);
  assert.deepEqual([got.lines.map((l) => l.hash), got.failed, asked.length], [[old.hash, c.hash], 4, 4]);
  // A report that says it was signed long before it was first seen is said out loud, unless the log has just begun.
  assert.ok(said.some((s) => s.includes(old.hash) && s.includes("96 hours ago")) && !said.some((s) => s.includes(c.hash)));
  assert.ok(said.every((s) => s.startsWith("::warning::") && !s.includes("\n")));
  const begun: string[] = [];
  await publisherLines("https://example.test", new Set(), true, (s) => begun.push(s), net);
  assert.ok(!begun.some((s) => s.includes("hours ago")));
});

await ok("two final reports for one period are said out loud, and both are logged", async () => {
  const f = (value: string) => signed({ status: "final", finalizes: a.hash, value }), one = f("1"), two = f("2"), again = signed({ status: "final", finalizes: a.hash, value: "1" }, REC), said: string[] = [];
  const got = await publisherLines("https://example.test", new Set([one.hash]), false, (s) => said.push(s), { fetchImpl: site([listed(one), listed(one), listed(two)]), now: new Date(two.report.published_at), pauseMs: 0, signers });
  assert.deepEqual([got.lines.map((l) => l.hash), got.failed], [[two.hash], 0]);
  assert.deepEqual(said.map((s) => s.includes(one.hash) && s.includes(two.hash)), [true]);
  // The final under another publisher key is a number signed again, not a second final.
  const quiet: string[] = [];
  await publisherLines("https://example.test", new Set(), false, (s) => quiet.push(s), { fetchImpl: site([listed(one), listed(again)]), now: new Date(one.report.published_at), pauseMs: 0, signers: { ...signers, publisher: [PUB.address, REC.address] } });
  assert.deepEqual(quiet, []);
});

await ok("a list that stops, repeats itself or is empty is said, and what was read before it is kept", async () => {
  const run = async (fetchImpl: typeof fetch) => { const said: string[] = [], r = await publisherLines("https://example.test", new Set(), true, (s) => said.push(s), { fetchImpl, pauseMs: 0, signers }); return [r.lines.length, r.failed, said.length]; };
  assert.deepEqual(await run(site([listed(a), listed(b), listed(c)], { down: 1 })), [2, 1, 1]);
  assert.deepEqual(await run(site([listed(a)], { down: 0 })), [0, 1, 1]);
  assert.deepEqual(await run((async () => Response.json({ reports: [listed(a)], next: "1" })) as unknown as typeof fetch), [1, 1, 1]);
  for (const odd of [{ reports: [], next: null }, {}, { reports: [listed(a)] }]) assert.equal((await run((async () => Response.json(odd)) as unknown as typeof fetch))[1], 1);
});

/** Calendars and an explorer in this process: a promise at first, then block `height`, whose root is right unless `wrong`. */
const HEIGHT = 900_000, SEEN = Date.UTC(2026, 11, 30, 21) / 1000;
function chain(state: { mined: boolean; wrong?: boolean }): NonNullable<Net["ots"]> {
  const bytes = (tag: string, body: Buffer) => Buffer.concat([Buffer.from(`00${tag}`, "hex"), Buffer.from([body.length]), body]), cal = "https://a.pool.opentimestamps.org", held = "https://alice.btc.calendar.opentimestamps.org";
  let merkle = Buffer.alloc(32);
  return { calendars: [cal], explorer: "https://explorer.test", fetch: (async (u: string | URL) => {
    const url = String(u), { origin } = new URL(url);
    if (origin === cal) return new Response(new Uint8Array(bytes("83dfe30d2ef90c8e", Buffer.concat([Buffer.from([held.length]), Buffer.from(held)]))));
    if (origin === held) {
      if (!state.mined) return new Response("Pending", { status: 404 });
      // One more hash leads from the promise to the root of the block.
      merkle = createHash("sha256").update(Buffer.from(url.split("/").at(-1)!, "hex")).digest().reverse();
      return new Response(new Uint8Array(Buffer.concat([Buffer.from([0x08]), bytes("0588960d73d71901", Buffer.from([0xa0, 0xf7, 0x36]))])));
    }
    if (url.endsWith(`/block-height/${HEIGHT}`)) return new Response("ab".repeat(32));
    return Response.json({ id: "ab".repeat(32), height: HEIGHT, merkle_root: (state.wrong ? Buffer.alloc(32, 7) : merkle).toString("hex"), timestamp: SEEN });
  }) as typeof fetch };
}
async function folder(run: (dir: string) => Promise<void>) {
  const dir = mkdtempSync(path.join(tmpdir(), "log-"));
  for (const d of ["cosigns", "finals"]) mkdirSync(path.join(dir, d));
  try { await run(dir); } finally { rmSync(dir, { recursive: true }); }
}
const put = (dir: string, d: string, l: Line) => writeFileSync(path.join(dir, d, `${l.hash}.json`), JSON.stringify({ report_hash: l.hash, by: l.by, signature: l.signature }));

await ok("a run stamps what it writes, finishes the proof when a block holds it, and never keeps a false one", () => folder(async (dir) => {
  const state = { mined: false, wrong: false }, ots = chain(state), said: string[] = [], say = (s: string) => { said.push(s); };
  const go = (n: number, entries: unknown[], down = -1) => write(dir, "https://example.test", say, { fetchImpl: site(entries, { down }), ots, now: day(n), pauseMs: 0, signers });
  const logs = path.join(dir, "signatures"), first = "2026-12-30T17-10-00Z.txt", proof = () => readFileSync(path.join(logs, `${first}.ots`));
  put(dir, "cosigns", rec(a.hash)); put(dir, "finals", rec(b.hash));
  assert.equal(await go(30, [listed(a)]), 0);
  assert.deepEqual(readdirSync(logs), [first, `${first}.ots`]);
  assert.deepEqual(read(logs).flatMap((f) => parse(f).lines.map((l) => l.kind)), ["publisher", "recount", "recount"]);
  assert.equal(await logged(dir, undefined, say, { ots, signers }), true);
  assert.match(said.at(-2)!, /3 signatures, not in a Bitcoin block yet/);
  // The calendar gives a path that ends in no such block: the promise is kept, and the run says so.
  Object.assign(state, { mined: true, wrong: true });
  assert.equal(await go(31, [listed(a)]), 1);
  assert.equal(bitcoinHeight(parseOts(proof()).timestamp), null);
  assert.ok(said.some((l) => l.includes(`${first}: https://alice.btc.calendar.opentimestamps.org gave a path that was not kept (ots_merkle_root_mismatch)`)), said.join("\n"));
  state.wrong = false;
  // The site is down and one recount file is not the recount's: the other recount is logged all the same.
  put(dir, "cosigns", rec(c.hash)); put(dir, "finals", rec("cd".repeat(32), THIEF));
  assert.equal(await go(32, [listed(a)], 0), 2);
  assert.equal(bitcoinHeight(parseOts(proof()).timestamp), HEIGHT);
  assert.deepEqual(parse(read(logs).at(-1)!).lines.map((l) => l.hash), [c.hash]);
  assert.equal(await logged(dir, a.hash, say, { ots, signers }), true);
  assert.equal(said.at(-1), `${first}: publisher and recount, in Bitcoin block 900000, 2026-12-30T21:00Z`);
  assert.equal(await logged(dir, "ef".repeat(32), say, { ots, signers }), false);
  // Another file's proof: said for that file, and the others are still read.
  const at = readdirSync(logs).filter((n) => n.endsWith(".ots"));
  writeFileSync(path.join(logs, first + ".ots"), readFileSync(path.join(logs, at.at(-1)!)));
  said.length = 0;
  assert.equal(await logged(dir, undefined, say, { ots, signers }), false);
  assert.deepEqual([said.length, /does not check out \(the proof is of another file\)/.test(said[0]!)], [3, true]);
  // The next run makes that proof again, and one that is junk, and still writes what is new.
  writeFileSync(path.join(logs, at.at(-1)!), "junk");
  put(dir, "cosigns", rec(jobs.final.hash)); said.length = 0;
  assert.equal(await go(33, [listed(a)]), 3, "two bad proofs, and the recount file that is not the recount's");
  assert.equal(said.filter((s) => /stamped again, its proof was no good/.test(s)).length, 2);
  assert.equal(read(logs).length, 3);
  for (const f of read(logs)) assert.equal(Buffer.from(parseOts(readFileSync(path.join(logs, `${f.name}.ots`))).timestamp.msg).toString("hex"), sha256(f.text));
}));

await ok("every recount starts the log, by a dispatch, in a job that can do nothing else", () => {
  const job = readFileSync(path.join(root, ".github/workflows/cosign.yml"), "utf8").split(/^  log:\n/m)[1]!;
  assert.match(job, /^ {4}needs: commit\n {4}if: \$\{\{ always\(\) \}\}\n/);
  assert.match(job, /^ {4}permissions:\n {6}actions: write\n {4}timeout-minutes/m);
  assert.doesNotMatch(job, /uses:|secrets\.|github\.event/);
  assert.match(job, /-X POST "repos\/\$GH_REPO\/actions\/workflows\/signature-log\.yml\/dispatches" -f ref=main/);
  // GitHub starts no workflow_run after a run that a token started, and the clock's token starts the recount.
  const log = readFileSync(path.join(root, ".github/workflows/signature-log.yml"), "utf8");
  assert.match(log, /^ {2}workflow_dispatch:$/m);
  assert.doesNotMatch(log, /^ {2}(workflow_run|schedule):/m);
});

await ok("the commit step takes one new file that follows, or a finished proof, and nothing else", () => {
  const yml = readFileSync(path.join(root, ".github/workflows/signature-log.yml"), "utf8");
  const script = /- name: Commit the log\n {8}run: \|\n((?:(?: {10}.*)?\n)+?) {6}- name/.exec(yml)![1]!.replace(/^ {10}/gm, "").replace("sleep 5", "sleep 0");
  // The guard as it is, but for the test's clock and keys.
  const real = readFileSync(path.join(root, "scripts/log-guard.mjs"), "utf8"), guard = real.replace("Date.now() / 1000", "Number(process.env.NOW)").replace(/^const SIGNERS = (.*);$/m, `const SIGNERS = ${JSON.stringify(signers)};`);
  assert.notEqual(guard, real);
  const reads = /^function publishers[^]*?^}$/m.exec(real)![0], known = (text: string) => new Function("readFileSync", `${reads}\nreturn ${/^const SIGNERS = (.*);$/m.exec(real)![1]}`)(() => text) as Signers;
  const file = readFileSync(path.join(root, "oracle/src/lib/oracle/keys.ts"), "utf8"), none = "CLOSED_PUBLISHERS: readonly ClosedKey[] = [", [k1, k2] = [PUB.address, THIEF.address];
  assert.deepEqual(known(file), SIGNERS, "the guard and the log's job know the same keys");
  // After two key changes, however the list is laid out. A file it cannot read stops the push.
  const twice = file.replace(`${none}]`, `${none}\n  { key: "${k1}", last_good_log: "${"ab".repeat(32)}" }, // the first\n  { last_good_log: null, key: "${k2}" },\n]`);
  assert.notEqual(twice, file);
  assert.deepEqual(known(twice).publisher, [SIGNERS.publisher[0], k1, k2]);
  for (const bad of ["", file.replace(none, "CLOSED_PUBLISHERS = ["), twice.replace(`"${k1}"`, "OLD"), twice.replace(k1, "0OIl"), file + file]) assert.throws(() => known(bad), /keys could not be read/);
  execFileSync("node", ["scripts/log-guard.mjs"], { cwd: root, stdio: "pipe" });
  assert.equal(yml.match(/^          ref: main$/gm)?.length, 2);
  const dir = mkdtempSync(path.join(tmpdir(), "logrepo-")), files: LogFile[] = [];
  for (const [i, e] of [a, b, c].entries()) files.push(next(files, [pub(e)], signers, day(28 + i))!);
  const [one, two, three] = files as [LogFile, LogFile, LogFile], late = next([one], [pub(c)], signers, day(30))!;
  // The runner's clock: an hour after the file it commits was written.
  const hour = (d: number) => day(d).getTime() / 1000 + 3600;
  let now = hour(28);
  const sh = (cwd: string, s: string) => execFileSync("bash", ["-e", "-c", s], { cwd, stdio: "pipe", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", OUR_IGNORE: path.join(root, ".gitignore"), GUARD: guard, NOW: String(now) } }).toString().trim();
  const clone = (name: string) => { sh(dir, `git clone -q main.git ${name}`); mkdirSync(path.join(dir, name, "signatures"), { recursive: true }); return path.join(dir, name); };
  const proofFor = (text: string) => Buffer.concat([Buffer.from("004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e892940108", "hex"), createHash("sha256").update(text).digest(), Buffer.from("rest")]);
  const add = (at: string, ...fs: LogFile[]) => fs.forEach((f) => { writeFileSync(path.join(at, "signatures", f.name), f.text); writeFileSync(path.join(at, "signatures", `${f.name}.ots`), proofFor(f.text)); });
  const onMain = () => sh(dir, "git --git-dir main.git ls-tree -r --name-only main").split("\n").filter((n) => n.endsWith(".txt")).length;
  try {
    sh(dir, "git init -q --bare -b main main.git && git clone -q main.git seed && cd seed && git config user.name t && git config user.email t@example.test && git checkout -qb main && echo hi > README && cp $OUR_IGNORE .gitignore && mkdir scripts && printf %s \"$GUARD\" > scripts/log-guard.mjs && git add README .gitignore scripts/log-guard.mjs && git commit -qm seed && git push -q origin main");
    // What this repo's own .gitignore leaves out would never land, and a file without its proof does not.
    const bare = clone("bare"); add(bare, one); rmSync(path.join(bare, "signatures", `${one.name}.ots`));
    assert.throws(() => sh(bare, script), /has no proof/);
    const first = clone("first"); add(first, one); sh(first, script);
    assert.deepEqual(sh(dir, "git --git-dir main.git ls-tree -r --name-only main signatures").split("\n"), [`signatures/${one.name}`, `signatures/${one.name}.ots`]);
    // Two runs from the same commit: the second one's file follows the same file, and does not land.
    const x = clone("x"), y = clone("y");
    add(x, two); add(y, late);
    now = hour(29); sh(x, script);
    now = hour(30); assert.throws(() => sh(y, script), /Command failed/);
    assert.equal(onMain(), 2);
    // Another job pushed in between: the file still follows, and lands.
    const z = clone("z"), other = clone("other");
    sh(other, "git config user.name t && git config user.email t@example.test && echo more >> README && git commit -qam other && git push -q");
    // A second later it is too old: it would come with a time that readers have passed already.
    const slow = clone("slow"); add(slow, three); now++;
    assert.throws(() => sh(slow, script), /Command failed/);
    assert.equal(onMain(), 2);
    now = hour(30);
    add(z, three); writeFileSync(path.join(z, "signatures", `${one.name}.ots`), Buffer.concat([proofFor(one.text), Buffer.from("finished")])); sh(z, script);
    assert.equal(onMain(), 3);
    // One file no reader could read would stop them all, so none of these lands: each is well placed and has its proof.
    const four = next(files, [pub(signed({ value: "77" }))], signers, day(31))!, line = four.text.split("\n")[3]!, other77 = pub(signed({ value: "78" }));
    const as = (text: string, name = four.name): LogFile => ({ name, text });
    const swap = (x: string) => four.text.replace(line, x), one77 = line.split(" ");
    now = hour(31);
    const unread: [string, LogFile, RegExp, number?][] = [
      ["a time that has not come", four, /its time has not come/, hour(31) - 3600 - 301],
      ["a name that is not its time", as(four.text, four.name.replace("T17", "T18")), /its name is not the time/],
      ["a time that is no time", as(four.text.replace(/^at .*$/m, "at tomorrow")), /not a file of the log/],
      ["a line that is none", as(swap(`${line}\nhello`)), /no signature by a known key/],
      ["a signature of something else", as(swap([...one77.slice(0, 3), other77.signature].join(" "))), /not a good signature/],
      ["a key nobody knows", as(swap(`publisher ${one77[1]} ${THIEF.address} ${one77[3]}`)), /no signature by a known key/],
      ["a line the log holds", as(swap(three.text.split("\n")[3]!)), /in the log already/],
      ["no line at all", as(four.text.split("\n").slice(0, 3).join("\n") + "\n"), /not a file of the log/],
    ];
    for (const [i, [what, f, says, at]] of unread.entries()) {
      const c = clone(`unread${i}`); add(c, f); now = at ?? hour(31);
      assert.throws(() => sh(c, script), (e: { stdout: Buffer }) => says.test(String(e.stdout)), what);
      // The reader refuses it too, but for the clock, which a reader looks at when it settles.
      if (i) assert.throws(() => check([...files, f], signers), what);
    }
    assert.equal(onMain(), 3);
    // A proof that is junk or of another file, beside a good file or in place of an old proof, and a link instead of a file.
    now = hour(31);
    for (const [i, [change, says]] of ([[`echo junk > signatures/${four.name}.ots`, /its proof is of something else/], [`cp signatures/${one.name}.ots signatures/${four.name}.ots`, /its proof is of something else/], [`echo junk > signatures/${one.name}.ots`, /its proof is of something else/], [`mv signatures/${four.name} ../four && ln -s ../../four signatures/${four.name}`, /is no plain file/]] as const).entries()) {
      const c = clone(`proof${i}`); add(c, four); sh(c, change);
      assert.throws(() => sh(c, script), (e: { stdout: Buffer }) => says.test(String(e.stdout)), change);
    }
    now = hour(31) - 3600 - 299; { const c = clone("ahead"); add(c, four); sh(c, script); }
    assert.equal(onMain(), 4);
    // Nothing new is no failure. Any other change is.
    sh(clone("same"), script);
    for (const [i, change] of [`echo >> signatures/${one.name}`, `rm signatures/${three.name}`, "echo hi > signatures/evil.html", "mkdir signatures/x && echo hi > signatures/x/2026-12-30T17-10-00Z.txt", "echo hi >> README", `rm signatures/${one.name}.ots`].entries()) {
      const at = clone(`bad${i}`);
      sh(at, change);
      assert.throws(() => sh(at, script), /Command failed/, change);
    }
    assert.equal(onMain(), 4);
  } finally { rmSync(dir, { recursive: true }); }
});

await ok("every signature of the recount this repo holds can be logged, and the log kept here is whole", () => {
  const lines = recounts(root);
  assert.ok(lines.length > 300);
  const f = next([], [...lines, pub(jobs.final), pub(jobs.provisional)], SIGNERS, day(30))!;
  assert.equal(parse(f).lines.length, lines.length + 2);
  check(read(path.join(root, "signatures")), SIGNERS);
});

console.log(`${passed} passed`);
