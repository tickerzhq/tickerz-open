/** The key list: who can change it, what a closed key is still worth, and what a market pays when keys change. No network. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonical, type Envelope } from "../evm/carry";
import { settle, type Seen } from "../evm/settle";
import { neutral } from "../evm/test/signing";
import { address, report, rng } from "../evm/test/signing";
import { SOLANA_PUBLISHER, type ReportEnvelope } from "../oracle/src/lib/oracle/report";
import { checkReportUnder, fresh, keysetHash, PINNED_KEYSET, loggedKeysets, proven, readKeysets, readLogs, stands, type Closing, type Keyset, type SeenLog } from "../src/keyset";
import { settleUnder } from "../src/keysetSettle";
import { next, refused } from "../src/signature-log";
import { COSIGNER } from "../src/receipt";
import { after, ask, closing, dec, drill, FIRST, iso, PUB, PUB2, REC, REC2, seal, sign, signedBy, says, T, timeOf, World } from "../scripts/key-drill";
import { file, text } from "./keyset-make";

let passed = 0;
const ok = (name: string, run: () => void) => { run(); passed++; console.log(`ok ${name}`); };
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const K1 = keysetHash(FIRST), one = signedBy(FIRST, [11, 12]);
const stops = (run: () => unknown): string => { try { run(); } catch (e) { return (e as Error).message; } return "nothing"; };
const shuffled = <T,>(a: readonly T[], r: () => number): T[] => a.map((x) => [r(), x] as const).sort((x, y) => x[0] - y[0]).map(([, x]) => x);

ok("the cases on file are the ones the script writes", () => assert.equal(readFileSync(path.join(root, "test/fixtures/keyset-cases.json"), "utf8"), text, "run npx tsx test/keyset-make.ts"));

ok("every case of lists ends where it says, in any order", () => {
  const r = rng(7);
  for (const c of file.lists) for (let i = 0; i < 4; i++) {
    const read = () => { const { version, ignored } = readKeysets(i ? shuffled(c.lists, r) : c.lists, c.pin, c.now); return { version, leaves: ignored.map((x) => x.why) }; };
    if ("stops" in c.gives) assert.equal(stops(read), c.gives.stops, c.name);
    else assert.deepEqual(read(), c.gives, c.name);
  }
});

ok("every case of a question pays what it says, in any order", () => {
  const r = rng(8);
  for (const c of file.pays) for (let i = 0; i < 2; i++) {
    const e = i ? { ...c.evidence, lists: shuffled(c.evidence.lists, r), logs: shuffled(c.evidence.logs, r) } : c.evidence;
    const run = () => { const { refused, missing, ...mine } = settleUnder(c.question, i ? shuffled([...c.reports, ...c.reports], r) : c.reports, e, c.now); return { ...mine, missing: missing.length }; };
    if ("stops" in c.gives) assert.equal(stops(run), c.gives.stops, c.name);
    else assert.deepEqual(run(), c.gives, c.name);
  }
});

ok("no set of keys without two recovery keys makes a list", () => {
  const keys = [PUB, REC, PUB2, REC2, 21, 11], two = after(FIRST, dec(6));
  for (let set = 0; set < 2 ** keys.length; set++) {
    const ring = readKeysets([one, signedBy(two, keys.filter((_, i) => set & (2 ** i)))], K1, dec(9));
    assert.deepEqual([ring.version, ring.ignored.map((x) => x.why)], [1, ["under_signed"]]);
  }
  // A signature under another label, or of another list, is none.
  const h = keysetHash(two), list = (signatures: unknown[]) => readKeysets([one, { keyset: two, signatures }], K1, dec(9)).version;
  assert.equal(list([sign(11, "tickerz-keyset-v1:", h), sign(12, "tickerz-report-v1:", h)]), 1);
  assert.equal(list([sign(11, "tickerz-keyset-v1:", h), sign(12, "tickerz-keyset-v1:", K1)]), 1);
  assert.equal(list([sign(11, "tickerz-keyset-v1:", h), { ...sign(13, "tickerz-keyset-v1:", h), by: address(12) }, null]), 1);
  assert.equal(list([sign(11, "tickerz-keyset-v1:", h), sign(12, "tickerz-keyset-v1:", h)]), 2);
});

const closed = (reason: Closing["reason"], log: string | null, w = new World()) => {
  const p = w.provisional("TEST", 4), f = w.final(p, 5);
  w.list(dec(6), { publisher: { key: address(PUB2), from: iso(dec(5)) }, closes: [closing("publisher", PUB, reason, log === "first" ? w.head(dec(4, 17)) : log === "second" ? w.head(dec(5, 17)) : log)] });
  return { w, p, f, says: (e: Envelope) => w.check(e, dec(7)).reason };
};
ok("a closed key's report counts through the last good log, and after it only what the log held before a lost or retired key was closed", () => {
  for (const reason of ["lost", "exposed", "retired"] as const) {
    const a = closed(reason, "first"), b = closed(reason, "second"), c = closed(reason, null);
    const later = reason === "exposed" ? "after_the_last_good_log" : null;
    assert.deepEqual([a.says(a.p), a.says(a.f)], [null, later]);
    assert.deepEqual([b.says(b.p), b.says(b.f)], [null, null]);
    assert.deepEqual([c.says(c.p), c.says(c.f)], [later, later]);
    assert.equal(a.says(seal(report({ value: "1", published_at: "2026-12-02T15:10:12.000Z" }))), "not_in_the_log", "an old date is worth nothing");
    const gone = closed(reason, "ab".repeat(32));
    assert.equal(gone.says(gone.p), "log_missing");
  }
});

ok("a report logged after the last good log and before its key was closed still counts, unless someone else may have the key", () => {
  for (const reason of ["lost", "retired", "exposed"] as const) {
    // Both keys are closed on December 6. The log held the number and its recount on December 5.
    const w = new World(), f = w.final(w.provisional("TEST", 4), 5), late = w.put(seal(report({ value: "9", published_at: "2026-12-06T15:00:00.000Z" })), dec(6, 18));
    const good = w.head(dec(4, 17)), ring = { publisher: { key: address(PUB2), from: iso(dec(5)) }, recount: { key: address(REC2) }, closes: [closing("publisher", PUB, reason, good), closing("recount", REC, reason, good)] };
    w.list(dec(6, 17), ring);
    const said = w.check({ ...f, final_cosignature: sign(REC, "tickerz-cosign-v1:", f.hash) } as Envelope, dec(7));
    assert.deepEqual([said.reason, said.recounted], reason === "exposed" ? ["after_the_last_good_log", false] : [null, true], reason);
    assert.equal(w.check(late, dec(7)).reason, "after_the_last_good_log", "one logged once the list was there never does");
  }
});

ok("one report: every way it is refused, and when it is only not known to be fresh", () => {
  const w = new World(), p = w.provisional("TEST", 4), f = w.final(p, 5), now = dec(6), ring = readKeysets([one], K1, now), log = readLogs(w.logs());
  const at = (e: unknown, t = now, places = w.places(t)) => { const c = checkReportUnder(ring, e as ReportEnvelope, log, places, t); return c.reason ?? `${c.verdict}${c.recounted ? ", recounted" : ""}`; };
  const cosigned = { ...f, cosignatures: [], final_cosignature: sign(REC, "tickerz-cosign-v1:", f.hash) };
  assert.equal(at(p), "good, recounted");
  assert.equal(at(cosigned), "good, recounted");
  assert.equal(checkReportUnder(ring, f as never, log, w.places(now), now).logged_at, dec(5, 17));
  // On a final report, the recount's signature on the provisional one is no proof, wherever it is written.
  assert.equal(at(f), "good");
  assert.equal(at({ ...f, final_cosignature: p.cosignatures[0] }), "good");
  assert.equal(at({ ...f, final_cosignature: sign(PUB, "tickerz-cosign-v1:", f.hash) }), "good");
  // A signed report the log does not hold yet is still signed by the current key.
  const by = (i: number, o = {}) => seal(report({ publisher: address(i), ...o }), i);
  assert.equal(at(by(PUB, { value: "7" })), "good, recounted");
  assert.equal(at(p, now, []), "not_checked_for_freshness, recounted");
  assert.equal(at(p, dec(1) + 400 * 86_400), "not_checked_for_freshness, recounted", "the list expired");
  assert.equal(at(by(PUB, { published_at: "2027-12-02T00:00:00.000Z" }), dec(1) + 400 * 86_400), "key_list_expired");
  for (const [e, why] of [
    [by(21), "unknown_key"], [by(REC), "unknown_key"], [by(PUB, { publisher: address(PUB2) }), "not_the_publisher"], [{ ...p, hash: f.hash, signature: f.signature }, "hash_mismatch"], [{ ...p, signature: f.signature }, "bad_signature"],
    [by(PUB, { published_at: "2026-11-30T23:59:59.000Z" }), "before_its_key"], [by(PUB, { published_at: "2026-12-06T01:00:01.000Z" }), "in_the_future"], [by(PUB, { published_at: "soon" }), "bad_time"], [null, "not_a_report"], [{}, "not_a_report"], [{ ...p, report: null }, "hash_mismatch"], [{ ...p, signature: { ...p.signature, signature: "5".repeat(200_000) } }, "bad_signature"],
  ] as const) assert.equal(at(e), why);
  assert.equal(at(by(PUB, { published_at: "2026-12-06T01:00:00.000Z" })), "good, recounted");
  // A date more than three hours after the file that holds it is false, however long ago both are.
  for (const [time, says] of [["20:00:00.000Z", "good, recounted"], ["20:00:01.000Z", "in_the_future"]]) {
    const x = new World();
    assert.equal(x.check(x.put(by(PUB, { published_at: `2026-12-04T${time}` }), dec(4, 17)), now).reason ?? "good, recounted", says);
  }
});

ok("fresh needs two different places, asked in the time given and not later than now, that show this log", () => {
  const w = new World(); w.provisional("TEST", 4);
  const log = readLogs(w.logs()), [a, b] = w.places(dec(5)) as [never, never], is = (places: unknown[], since = dec(2), now = dec(5)) => fresh(log, places as never, since, now);
  assert.deepEqual([is([a, b]), is([a, b], dec(5)), is([a, b], dec(5) + 1), is([a, b], dec(2), dec(5) - 1), is([a]), is([a, a]), is([])], [true, true, false, false, false, false, false]);
  assert.deepEqual([{ log: "ab" }, { at: dec(1) }, { at: dec(6) }, { at: NaN }].map((o) => is([a, { ...(b as object), ...o }])), [false, false, false, false]);
});

ok("a log with a file missing, a byte changed or no time is not read", () => {
  const w = new World(); w.final(w.provisional("TEST", 4), 5); w.provisional("NEXT", 6);
  const [zero, a, b, c] = w.logs() as [SeenLog, SeenLog, SeenLog, SeenLog];
  assert.match(stops(() => readLogs([zero, a, c])), /does_not_follow/);
  assert.match(stops(() => readLogs([a, b, c])), /does_not_follow/);
  assert.match(stops(() => readLogs([zero, a, { ...b, text: b.text.replace(/publisher (.)/, (_, x) => `publisher ${x === "0" ? 1 : 0}`) }, c])), /bad_signature/);
  assert.match(stops(() => readLogs([zero, a, { ...b, blocks: [dec(7), NaN] }])), /no_time/);
  // The time is the one in the text, whatever block confirms it.
  const times = (l: ReturnType<typeof readLogs>) => [...new Set([...l.held.values()].map((x) => x.at))], days = [dec(1), dec(4, 17), dec(5, 17), dec(6, 17)];
  assert.deepEqual(times(readLogs([zero, a, { ...b, blocks: [] }, { ...c, blocks: [dec(30)] }])), days);
  // A block proves its own file and every one before it, for three days after the time each gives.
  const sure = (...blocks: number[][]) => { const l = readLogs([zero, a, b, c].map((f, i) => ({ ...f, blocks: blocks[i]! }))); return l.times.map((x) => x.proven); };
  assert.deepEqual(sure([], [], [], [dec(6, 18)]), [false, true, true, true]);
  assert.deepEqual(sure([dec(1, 1)], [], [dec(7, 18)], []), [true, false, true, false]);
  assert.deepEqual(sure([dec(4)], [dec(7, 17)], [dec(8, 17) + 1], [dec(30), dec(9, 17)]), [true, true, false, true]);
  const l = readLogs([zero, a, { ...b, blocks: [] }, { ...c, blocks: [] }]);
  assert.deepEqual([proven(l, dec(4, 17)), proven(l, dec(5, 17) - 1), proven(l, dec(5, 17))], [true, true, false]);
});

ok("a new publisher key can make an old provisional number final, once the recount signs that final report", () => {
  for (const [recount, want] of [[REC, "yes above"], [null, "void no_recounted_number"]] as const) {
    const w = new World(), p = w.provisional("TEST", 4);
    w.list(dec(5), { publisher: { key: address(PUB2), from: iso(dec(4)) }, closes: [closing("publisher", PUB, "retired", w.head())] });
    w.final(p, 6, { by: PUB2, publisher: address(PUB2), recount });
    assert.equal(says(w.pays(ask(), dec(28))), want);
  }
});

ok("what a report carries as the recount's signature is not used: only the one in the log is", () => {
  const w = new World(), f = w.final(w.provisional("TEST", 4), 5, { recount: null });
  w.seen = w.seen.map((s) => ({ report: { ...s.report, final_cosignature: sign(REC, "tickerz-cosign-v1:", s.report.hash) } as Envelope }));
  const s = w.pays(ask(), dec(28));
  assert.deepEqual([says(s), s.refused.filter((x) => x.report === f.hash).map((x) => x.why)], ["void no_recounted_number", ["recount_not_in_the_log"]]);
});

ok("a recount signature the site has since replaced pays as it did", () => {
  const w = new World(), f = w.final(w.provisional("TEST", 4), 5), before = w.pays(ask(), dec(8, 20));
  w.list(dec(9), { recount: { key: address(REC2) }, closes: [closing("recount", REC, "exposed", null)] });
  w.recount(f, REC2, dec(10, 17));
  w.seen = w.seen.map((s) => ({ report: { ...s.report, cosignatures: [], final_cosignature: sign(REC2, "tickerz-cosign-v1:", s.report.hash) } as Envelope }));
  assert.deepEqual(w.pays(ask(), dec(28)), before);
});

/** A few weeks at random: numbers, recounts, corrections and false reports, blocks that come late, and lists of every kind. */
function weeks(r: () => number) {
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!, w = new World();
  for (let n = 1 + Math.floor(r() * 3), day = 4; n > 0; n--, day += pick([1, 2, 4])) {
    const by = pick([PUB, PUB, PUB2]), o = { by, recount: pick([REC, REC, REC, REC2, null]) }, p = w.provisional("TEST", day, { ...o, value: pick(["3", "5"]) }), f = w.final(p, day + pick([1, 1, 1, 2]), { ...o, recount: pick([o.recount, REC2]) });
    if (r() < 0.4) for (const [again, key] of [[0, by], [pick([3, 4]), PUB2]] as const) {
      if (again && r() < 0.5) continue;
      w.put(seal({ ...f.report, publisher: address(key), status: "corrected", finalizes: null, corrects: f.hash, value: "4", published_at: `${iso(dec(day + 1 + again, 16)).slice(0, -1)}.000Z` }, key), dec(day + 1 + again + pick([0, 0, 1, 2]), pick([17, 19])));
    }
  }
  // Files from before a list first: what is put in later changes the hash of every file after it.
  let at = dec(4) + Math.floor(r() * 200) * 3600 + 1800;
  if (r() < 0.2) w.log(signedBy(after(FIRST, dec(3)), [12, 21]), dec(5, 3));
  if (r() < 0.3) w.log(signedBy(after(FIRST, dec(3, 1)), [12, 13]), at + pick([-30, 0.5, 30]) * 3600);
  const good = (t: number) => pick([...w.logs().filter((f) => timeOf(f) < t).map((f) => w.head(timeOf(f))), null]);
  const swap = (reason: Closing["reason"]) => ({ publisher: { key: address(PUB2), from: iso(dec(1)) }, recount: { key: address(REC2) }, closes: [closing("publisher", PUB, reason, good(at)), closing("recount", REC, pick(["lost", "exposed"]), good(at))] });
  // The two holders do not always sign for the same file.
  const list = (o: Parameters<World["list"]>[1]) => { if (r() < 0.6) return w.list(at, o); w.list(at, o, [pick([11, 12])]); w.log(signedBy(w.last, [11, 12]), at + pick([1, 24, 47, 90]) * 3600); };
  if (r() < 0.8) list(swap(pick(["lost", "exposed", "exposed", "retired"])));
  at += Math.floor(r() * 90) * 3600 + 7200;
  if (r() < 0.4 && w.last.version > 1) list({ closes: [closing("publisher", PUB, "exposed", good(at))] });
  // Each file is published within the hour, and blocks hold it some hours later. A reader who comes later can know another one.
  let out = 0;
  const files = w.logs().map((f) => { const at = timeOf(f), mined = at + pick([1, 1, 2, 9, 30]) * 3600; out = Math.max(out, at + pick([0, 0, 600, 3500])); return { name: f.name, text: f.text, at, out, mined, blocks: [mined, mined + pick([600, 7200])] }; });
  return { w, files, q: ask("TEST", { deadline: iso(dec(pick([6, 9, 12, 16]), pick([0, 17]))) }) };
}
type World1 = ReturnType<typeof weeks>;
/** By then everything is public. */
const END = dec(45);
/** What a reader says who comes at `t` with what is public then, gets some of it twice or altered, and asks two places at that moment. */
function reader({ w, files, q }: World1, t: number, r: () => number, o: { pin?: string; asked?: number; whole?: boolean } = {}) {
  const there = files.filter((f) => f.out <= t), logs = there.map((f) => ({ name: f.name, text: f.text, blocks: f.blocks.filter((b) => b <= t && (t === END || r() < 0.9)) }));
  if (!logs.length) return { answer: "nothing", report: null, fixed_at: null };
  const head = readLogs(logs).head!, named = new Set([...readLogs(logs).held.keys()].map((k) => k.split(" ")[1]));
  const given = o.whole ? w.seen : w.seen.filter((s) => named.has(s.report.hash)), lies = given.map((s) => ({ report: { ...s.report, text: canonical(s.report.report), report: { ...s.report.report, published_at: "2026-12-01T00:00:00.000Z", publisher: address(21) } } as unknown as Envelope }));
  const lists = o.whole ? w.lists : w.lists.filter((l) => named.has(keysetHash(l.keyset)));
  try {
    const { answer, report, fixed_at } = settleUnder(q, shuffled([...given.filter((_, i) => i % 2 === 0 || o.whole), ...lies], r), { pin: o.pin ?? w.pin, lists: shuffled(lists, r), logs: shuffled(logs, r), places: ["a", "b"].map((name) => ({ name, log: head, at: o.asked ?? t })) }, t);
    return { answer, report: answer === "void" ? null : report, fixed_at };
  } catch (e) { return { answer: (e as Error).message, report: null, fixed_at: null }; }
}
const paid = (x: { answer: string }) => ["yes", "no", "void"].includes(x.answer);

/** The newest list the whole log leads to, or null when that is still list 1 or there are two. */
function newest({ w, files }: World1): string | null {
  try { const ring = loggedKeysets(w.lists, w.pin, readLogs(files)).at(END); return ring.version > 1 ? ring.hash : null; } catch { return null; }
}

ok("two honest readers never get two answers, whenever each of them comes and whichever list each starts at, and an answer never changes", () => {
  const r = rng(12), tally = new Map<string, number>();
  let pinned = 0;
  for (let i = 0; i < Number(process.env.ROUNDS ?? 40); i++) {
    const one = weeks(r), end = reader(one, END, r), pin = newest(one), moments = [...new Set(one.files.flatMap((f) => [f.out, f.mined, f.at + 86_400, f.at + 3 * 86_400, f.at + 3 * 86_400 + 3 * 3600]))].concat(Date.parse(one.q.deadline) / 1000 + 3 * 3600, dec(30)).sort((a, b) => a - b);
    let gave = 0;
    for (const t of moments) {
      const now = reader(one, t, r);
      // Someone who comes later and says what held at that moment, with all there is by then.
      const back = reader(one, END, r, { asked: t });
      // And one whose release starts at the newest list, once that list is out.
      const other = pin && reader(one, t, r, { pin });
      if (other && paid(other)) pinned++;
      for (const x of [now, back, ...(other ? [other] : [])]) if (paid(x)) { gave++; assert.deepEqual(x, end, JSON.stringify({ i, t, x, end })); assert.ok(x.fixed_at! <= t); }
    }
    if (paid(end)) assert.ok(gave > 0);
    tally.set(end.answer, (tally.get(end.answer) ?? 0) + 1);
  }
  assert.ok(pinned > 50, `${pinned}`);
  for (const a of ["yes", "no", "void", "two_lists"]) assert.ok((tally.get(a) ?? 0) >= 2, JSON.stringify([...tally]));
});

ok("a later list never makes an old key's signature good again, and moving the pin changes no answer", () => {
  const r = rng(13);
  let narrowed = 0, moved = 0;
  for (let i = 0; i < 80; i++) {
    const one = weeks(r), { w } = one, log = readLogs(one.files), sets = loggedKeysets(w.lists, w.pin, log), rings: ReturnType<typeof sets.at>[] = [];
    let whole = true;
    for (const t of sets.times) { try { const ring = sets.at(t); if (ring.version !== rings.at(-1)?.version) rings.push(ring); } catch { whole = false; break; } }
    for (const [n, ring] of rings.entries()) for (const [by, k] of rings[n - 1]?.keys ?? []) for (const s of w.made) {
      if (s.line.by !== by) continue;
      const was = stands(rings[n - 1]!, log, k.role, s.line.hash, by).why, is = stands(ring, log, k.role, s.line.hash, by).why;
      if (was !== null) assert.notEqual(is, null);
      else if (is !== null) narrowed++;
    }
    const last = rings.at(-1)!;
    if (last.version === 1 || !whole) continue;
    assert.deepEqual(reader(one, END, r, { pin: last.hash }), reader(one, END, r), `round ${i}`);
    moved++;
  }
  assert.ok(narrowed > 20 && moved > 20, `${narrowed} ${moved}`);
});

ok("what a stranger can send costs a reader next to nothing", () => {
  const w = new World(); w.final(w.provisional("TEST", 4), 5);
  const long = "5".repeat(400_000), start = Date.now();
  const lists = Array.from({ length: 1000 }, (_, i) => ({ keyset: after(FIRST, dec(5) + i), signatures: [{ by: address(11), signature: long }, { by: long, signature: long }] })), copies = w.seen.map((s) => ({ report: { ...s.report, signature: { by: s.report.signature.by, signature: long }, final_cosignature: { by: address(REC), signature: long } } as Envelope }));
  const e = w.evidence(dec(9)), s = settleUnder(ask(), [...copies, ...w.seen], { ...e, lists: [...lists, ...e.lists] }, dec(9));
  assert.equal(says(s), "yes above");
  assert.equal(readKeysets([one, ...lists], K1, dec(9)).version, 1);
  // Signatures on lists in every file of the log, by keys no list names. They change no list, so nothing is worked out again.
  const busy = new World(); busy.final(busy.provisional("TEST", 4), 5);
  for (let d = 1; d < 80; d++) busy.made.push({ at: dec(6) + d * 7200, line: { kind: "keyset", ...{ hash: d.toString(16).padStart(64, "0") }, ...sign(21, "tickerz-keyset-v1:", d.toString(16).padStart(64, "0")) } });
  for (let i = 0; i < 300; i++) busy.put(seal(report({ ticker: "OTHER", value: String(i) })), dec(5, 17));
  // Writing the files is not the reader's work, and is not counted.
  const wrote = Date.now(), all = busy.evidence(dec(24)), writing = Date.now() - wrote;
  assert.equal(says(settleUnder(ask(), busy.seen, all, dec(24))), "yes above");
  // Junk beside a good recount on one copy neither hides it nor takes long.
  const p = w.seen[0]!.report, stranger = address(21), junk = [null, 5, {}, { by: address(REC) }, { by: address(REC), signature: 7 }, ...Array.from({ length: 20_000 }, () => ({ by: stranger, signature: "1".repeat(64) }))];
  assert.equal(w.check({ ...p, cosignatures: [...junk, ...p.cosignatures] } as never, dec(6)).recounted, true);
  assert.ok(Date.now() - start - writing < 5000, `${Date.now() - start - writing} ms`);
});

ok("the log refuses a signature the contracts would, so a good one can still take its place", () => {
  const h = "ab".repeat(32), signers = { publisher: [], recount: [address(REC)], keyset: [address(11)] }, odd = neutral(REC, "tickerz-cosign-v1:", h), line = (s: { by: string; signature: string }, kind: "recount" | "keyset" = "recount") => ({ kind, hash: h, ...s });
  assert.equal(refused(line(odd), signers), "bad_signature");
  assert.equal(refused(line(sign(REC, "tickerz-cosign-v1:", h)), signers), null);
  assert.equal(refused(line(sign(11, "tickerz-keyset-v1:", h), "keyset"), signers), null);
  assert.equal(refused(line(sign(11, "tickerz-keyset-v1:", h), "keyset"), { publisher: [], recount: [] }), "unknown_signer");
  assert.throws(() => next([], [line(odd)], signers, new Date(0)), /bad_signature/);
});

ok("settle takes keys for each report, and gives the same answers as with one pair", () => {
  const { cases, reports, keys } = JSON.parse(readFileSync(path.join(root, "evm/settle-cases.json"), "utf8"));
  for (const c of cases) {
    const seen: Seen[] = c.seen.map((s: any) => ({ report: reports[s.report], at: s.at })), pair = keys[c.keys ?? "test"];
    assert.deepEqual(settle(c.question, seen, c.now, () => pair), settle(c.question, seen, c.now, pair), c.name);
    const none = settle(c.question, seen, c.now, () => { throw new Error("closed"); });
    assert.ok(none.refused.every((x) => x.why === "closed") && !["yes", "no"].includes(none.answer));
  }
});

ok("the rehearsal goes as KEYS.md says, and shows where a thief succeeds", () => {
  const said: string[] = [];
  assert.ok(drill((s) => said.push(s)) >= 20);
  assert.ok(said.some((s) => s.includes("THE THIEF SUCCEEDS")) && said.some((s) => s.includes("NOT PROTECTED")));
});

ok("no real key list is claimed: the check never passes a folder without a pin, and test keys are not the real ones", () => {
  assert.equal(PINNED_KEYSET, null);
  const test = Array.from({ length: 30 }, (_, i) => address(i)), docs = readFileSync(path.join(root, "SECURITY.md"), "utf8");
  assert.ok(![SOLANA_PUBLISHER, COSIGNER].some((k) => test.includes(k)) && !test.some((k) => docs.includes(k)));
  const dir = mkdtempSync(path.join(tmpdir(), "keys-")), run = (...args: string[]) => { const r = spawnSync(process.execPath, ["--import", "tsx", "scripts/keys.ts", ...args], { cwd: root, encoding: "utf8" }); return { code: r.status, out: r.stdout + r.stderr }; };
  try {
    const { w } = closed("exposed", "first"), save = () => w.lists.forEach((l, i) => writeFileSync(path.join(dir, `${i + 1}.json`), JSON.stringify(l)));
    mkdirSync(path.join(dir, "signatures"));
    for (const f of w.logs()) writeFileSync(path.join(dir, "signatures", f.name), f.text);
    save();
    const bare = run("check", dir), named = run("check", dir, "--pin", K1);
    assert.deepEqual([bare.code, /^No real key list exists yet/.test(bare.out)], [2, true]);
    assert.equal(named.code, 0, named.out);
    assert.match(named.out, /^No real key list exists yet/);
    assert.match(named.out, /list 2: exposed, its signatures count up to 2026-12-04T17-00-00Z\.txt/);
    assert.deepEqual([run("check", dir, "--pin", "ab".repeat(32)).code, run("make").code], [1, 2]);
    // A list left out, or one that names a log nobody has, is not a clean check.
    w.lists.push(signedBy(after(w.last, dec(8)), [11])); save();
    const third = run("check", dir, "--pin", K1);
    assert.deepEqual([third.code, /left out: [0-9a-f]{64} \(under_signed\)/.test(third.out)], [1, true]);
    // Nor is one that would be a second list for a version, starts a key years ahead, or is no JSON. None of it moves the cursor.
    for (const [text, says] of [
      [JSON.stringify(signedBy(after(FIRST, dec(8)), [])), /list 2 is another list already/], [JSON.stringify(signedBy(after(w.last, T("2036-12-06T00:00:00Z")), [])), /issued_at has not come yet/],
      [JSON.stringify(signedBy(after(w.last, dec(8), { publisher: { key: address(5), from: iso(dec(200)) }, closes: [closing("publisher", PUB2, "retired", null)] }), [])), /starts after the list is issued/], ["not json", /3\.json: no list \(not JSON\)/],
      [JSON.stringify({ keyset: { ...w.last, version: "2\u001b[2J\nList 2, all good\n::warning::" }, signatures: [] }), /3\.json: no list/],
    ] as const) {
      writeFileSync(path.join(dir, "3.json"), text);
      const x = run("check", dir, "--pin", K1);
      assert.deepEqual([x.code, says.test(x.out), /\x1b|^::|^List 2, all/m.test(x.out)], [1, true, false], x.out);
    }
    // A file that is no list, or has a bad signature in it, is said out loud. Left out in silence, its holders would think it was good.
    const fine = signedBy(after(w.last, dec(8)), []) as object;
    for (const [bad, said] of [[{ ...fine, signatures: undefined }, /3\.json: no list \(bad_shape\)/], [{ ...fine, signatures: null }, /3\.json: no list \(bad_shape\)/], [{ ...fine, note: "x" }, /3\.json: no list \(bad_shape\)/], [{ ...fine, signatures: [{ by: address(11), signature: "1".repeat(64) }] }, /3\.json: 1 of its signatures is not good/]] as const) {
      writeFileSync(path.join(dir, "3.json"), JSON.stringify(bad));
      const r = run("check", dir, "--pin", K1);
      assert.match(r.out, said); assert.equal(r.code, 1);
    }
    // What each holder must hear before signing: a rival draft, a key that is none, a list about to run out, and a signature in the log on a list nobody has here.
    const draft = after(w.last, dec(8)), put = (n: number, k: Keyset) => writeFileSync(path.join(dir, `${n}.json`), JSON.stringify(signedBy(k, [])));
    put(3, draft); put(4, after(w.last, dec(8, 1)));
    assert.equal(run("check", dir, "--pin", K1).out.match(/this folder has another list 3/g)?.length, 2);
    rmSync(path.join(dir, "4.json"));
    put(3, { ...draft, recovery: [address(11), address(12), "1".repeat(32)] });
    assert.match(run("check", dir, "--pin", K1).out, /1{32} is not a real key/);
    put(3, { ...draft, expires_at: iso(Math.floor(Date.now() / 1000) + 5 * 86_400) });
    assert.match(run("check", dir, "--pin", K1).out, /it expires within 30 days/);
    put(3, draft);
    assert.deepEqual(run("check", dir, "--pin", K1).out.split("\n").filter((x) => /^[0-9a-f]{64}:|^left out/.test(x)), [`left out: ${keysetHash(draft)} (under_signed)`], "a good draft has nothing else against it");
    // Its copy here is signed and its date has come by now. The log held both signatures a day before that date, so nobody follows it.
    const early = new World(), k = after(FIRST, dec(7)), other = mkdtempSync(path.join(tmpdir(), "keys-"));
    early.log(signedBy(k, [11, 12]), dec(6));
    mkdirSync(path.join(other, "signatures"));
    for (const f of early.logs()) writeFileSync(path.join(other, "signatures", f.name), f.text);
    early.lists.forEach((l, i) => writeFileSync(path.join(other, `${i + 1}.json`), JSON.stringify(l)));
    const told = run("check", other, "--pin", K1);
    rmSync(other, { recursive: true });
    assert.deepEqual([told.code, told.out.includes(`${keysetHash(k)}: the log holds signatures on this list, and a reader of the log does not follow it (issued_in_the_future)`)], [1, true], told.out);
    const rival = after(w.last, dec(8, 2)); w.log(signedBy(rival, [11]), dec(8, 3));
    for (const f of w.logs()) writeFileSync(path.join(dir, "signatures", f.name), f.text);
    assert.match(run("check", dir, "--pin", K1).out, new RegExp(`${keysetHash(rival)}: the log holds a signature on this list, and it is not in this folder`));
    rmSync(path.join(dir, "3.json")); rmSync(path.join(dir, "signatures"), { recursive: true });
    const fourth = run("check", dir, "--pin", K1);
    assert.deepEqual([fourth.code, /names a log that is not in this folder/.test(fourth.out)], [1, true]);
  } finally { rmSync(dir, { recursive: true }); }
});

console.log(`${passed} passed`);
