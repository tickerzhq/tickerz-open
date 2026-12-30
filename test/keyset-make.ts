/** Writes fixtures/keyset-cases.json: key lists, logs and reports, and what follows from them. `npx tsx test/keyset-make.ts` after a change. */
import { writeFileSync } from "node:fs";
import { canonical, type Envelope } from "../evm/carry";
import type { Question } from "../evm/settle";
import { keysetHash, type Keyset } from "../src/keyset";
import type { Evidence } from "../src/keysetSettle";
import { address, report } from "../evm/test/signing";
import { base58Encode } from "../oracle/src/lib/solanaTx";
import { seal, after, ask, closing, dec, FIRST, iso, PUB, PUB2, REC, REC2, signedBy, T, THIEF, World } from "../scripts/key-drill";

const K1 = keysetHash(FIRST), one = signedBy(FIRST, [11, 12]), swap = { publisher: { key: address(PUB2), from: iso(dec(6)) }, closes: [closing("publisher", PUB, "exposed", "ab".repeat(32))] };
const two = after(FIRST, dec(6), swap), three = after(two, dec(7));

/** Which list a reader ends at. `leaves` is why the others were left out. */
type ListCase = { name: string; pin: string; now: number; lists: unknown[]; gives: { version: number; leaves: string[] } | { stops: string } };
const list = (name: string, lists: unknown[], gives: ListCase["gives"], pin = K1): ListCase => ({ name, pin, now: dec(10), lists, gives });
/** List 2 with something else in it, signed by two keys of list 1 all the same. */
const odd = (name: string, why: string, o: Partial<Keyset> | ((k: Keyset) => unknown), keys = [11, 12]) => {
  const k = (typeof o === "function" ? o(two) : { ...two, ...o }) as Keyset;
  return list(`left out: ${name}`, [one, signedBy(k, keys)], { version: 1, leaves: [why] });
};
const key = (i: number, from = two.publisher.from) => ({ key: address(i), from });
export const lists: ListCase[] = [
  list("list 1 alone", [one], { version: 1, leaves: [] }),
  list("three lists, in any order", [signedBy(three, [12, 13]), one, signedBy(two, [11, 13])], { version: 3, leaves: [] }),
  list("the pin at list 2: the list before it is known by its hash", [one, signedBy(two, [11, 12]), signedBy(three, [11, 12])], { version: 3, leaves: [] }, keysetHash(two)),
  list("the pin at list 2: another list 2 changes nothing", [one, signedBy(two, [11, 12]), signedBy(after(FIRST, dec(6, 1)), [12, 13])], { version: 2, leaves: ["does_not_follow"] }, keysetHash(two)),
  list("two copies of one list put their signatures together", [one, signedBy(two, [11]), signedBy(two, [13])], { version: 2, leaves: [] }),
  list("a list 2 that breaks a rule does not stand in the way of a good one", [one, signedBy({ ...two, closes: [] }, [11, 12]), signedBy(two, [11, 12])], { version: 2, leaves: ["not_closed"] }),
  list("new recovery keys: two of the old and two of the new sign", [one, signedBy(after(FIRST, dec(6), { recovery: [14, 15, 16].map(address) }), [11, 12, 14, 15])], { version: 2, leaves: [] }),
  list("stops: the pinned list is not there", [signedBy(two, [11, 12])], { stops: "no_pinned_list" }),
  list("stops: the list before the pinned one is not there", [signedBy(two, [11, 12])], { stops: "list_missing" }, keysetHash(two)),
  list("stops: one signature on the pinned list", [signedBy(FIRST, [11])], { stops: "under_signed" }),
  list("stops: two good lists for one version", [one, signedBy(two, [11, 12]), signedBy(after(FIRST, dec(6)), [12, 13])], { stops: "two_lists" }),
  list("left out: a list whose list before is not here", [one, signedBy(three, [11, 12])], { version: 1, leaves: ["does_not_follow"] }),
  list("left out: something that is no list", [one, { hello: 1 }, null, signedBy({ ...two, note: 1 } as unknown as Keyset, [11, 12])], { version: 1, leaves: ["bad_shape", "bad_shape", "bad_shape"] }),
  odd("one recovery signature", "under_signed", {}, [11]),
  odd("one recovery signature, twice", "under_signed", {}, [11, 11]),
  odd("the two keys that sign numbers", "under_signed", {}, [PUB, REC]),
  odd("only the new recovery keys", "under_signed", { recovery: [14, 15, 16].map(address) }, [14, 15]),
  odd("only the old recovery keys", "under_signed", { recovery: [14, 15, 16].map(address) }, [11, 12]),
  odd("a version is skipped", "does_not_follow", { version: 3 }),
  odd("another list before it", "does_not_follow", { previous: "cd".repeat(32) }),
  odd("no list before it", "bad_version", { previous: null }),
  odd("signed no later than the list before", "issued_before_the_last", { issued_at: FIRST.issued_at, expires_at: FIRST.expires_at }),
  odd("a changed publisher that is not closed", "not_closed", { closes: [] }),
  odd("a changed recount that is not closed", "not_closed", { recount: { key: address(REC2) } }),
  odd("a key closed and still named", "bad_closing", { publisher: FIRST.publisher }),
  odd("a closing of a key nobody has named", "bad_closing", { closes: [...two.closes, closing("recount", REC2, "lost", null)] }),
  odd("a closing in the wrong role", "bad_closing", { closes: [...two.closes, closing("publisher", REC, "lost", null)] }),
  odd("a key that keeps signing but starts earlier", "from_moved", { publisher: key(PUB, "2026-11-01T00:00:00Z"), closes: [] }),
  odd("a new key that starts before list 1 was signed", "from_too_early", { publisher: key(PUB2, "2026-11-30T23:59:59Z") }),
  odd("the recount's key as publisher", "key_returns", { publisher: key(REC), recount: { key: address(REC2) }, closes: [...two.closes, closing("recount", REC, "lost", null)] }),
  odd("a recovery key as publisher", "one_key_two_roles", { publisher: key(11) }),
  odd("an old recovery key as publisher", "key_returns", { publisher: key(11), recovery: [12, 13, 14].map(address) }, [12, 13]),
  odd("two recovery keys", "not_three_recovery_keys", { recovery: RECOVERY(2) }),
  odd("four recovery keys", "not_three_recovery_keys", { recovery: RECOVERY(4) }),
  odd("one recovery key named twice", "one_key_two_roles", { recovery: [11, 11, 12].map(address) }),
  odd("good for longer than 400 days", "bad_expiry", { expires_at: iso(dec(6) + 400 * 86_400 + 1) }),
  odd("expired when it was signed", "bad_expiry", { expires_at: two.issued_at }),
  odd("a time written another way", "bad_time", { issued_at: "2026-12-06T00:00:00.000Z" }),
  odd("a day that does not exist", "bad_time", { publisher: key(PUB2, "2027-02-30T00:00:00Z") }),
  odd("a key written another way", "bad_key", { publisher: key(PUB2), recount: { key: `1${address(REC)}` } }),
  odd("another schema", "bad_schema", { schema: "tickerz-keyset/2" as never }),
  odd("a reason that is none", "bad_closing", { closes: [{ ...two.closes[0]!, reason: "tired" as never }] }),
  odd("dated a day after it is read", "issued_in_the_future", { issued_at: iso(dec(11)), expires_at: iso(dec(300)) }),
  odd("a new key that starts after the list expires", "from_after_it_expires", { publisher: key(PUB2, "2062-12-06T00:00:00Z") }),
  odd("more than twenty closings", "bad_shape", { closes: Array.from({ length: 21 }, () => two.closes[0]!) }),
  list("left out: more signatures than keys that can sign", [one, signedBy(two, [11, 12, 13, 14, 15, 16, 17])], { version: 1, leaves: ["bad_shape"] }),
  odd("a log that is no hash", "bad_hash", { closes: [{ ...two.closes[0]!, last_good_log: "log" }] }),
  odd("a closing with one more field", "bad_shape", { closes: [{ ...two.closes[0]!, note: "" } as never] }),
  odd("a recovery key that anyone can sign for", "not_a_real_key", { recovery: [address(11), address(12), "1".repeat(32)] }),
  odd("a publisher key that nobody can sign with", "not_a_real_key", { publisher: { ...two.publisher, key: base58Encode(Buffer.from([2, ...Array(31).fill(0)])) } }),
  list("left out: a closed key that comes back", [one, signedBy(two, [11, 12]), signedBy(after(two, dec(7), { publisher: key(PUB), closes: [closing("publisher", PUB2, "retired", null)] }), [11, 12])], { version: 2, leaves: ["key_returns"] }),
];
function RECOVERY(n: number) { return [11, 12, 13, 14].slice(0, n).map(address); }

/** What a question pays. Everything is in the file: the lists, the log's files with the time of the block that holds each, and the reports. */
type PayCase = { name: string; question: Question; now: number; evidence: Evidence; reports: { report: Envelope }[]; gives: { answer: string; why: string; report: string | null; fixed_at: number | null; keyset: number; missing: number } | { stops: string } };
const pay = (name: string, run: (w: World) => { now: number; answer: string; fixed?: number | null; keyset?: number; missing?: number; number?: number; q?: Partial<Question>; evidence?: (e: Evidence) => Evidence }): PayCase => {
  const w = new World(), { now, answer, fixed = null, keyset = 1, missing = 0, number, q, evidence = (e) => e } = run(w), [a, why] = answer.split(" "), question = ask("TEST", q), decides = why === "above" || why === "not_above" || why === "waiting_for_corrections" || why === "came_late" || why === "corrected_in_time";
  const finals = w.seen.filter((s) => s?.report?.report?.status === "final" && s.report.report.ticker === "TEST");
  // The number that decides is the first final one signed by the key that list calls current, or by the key it closed when there is no other.
  const by = number !== undefined ? finals[number] : finals.find((s) => s.report.report.publisher === address(keyset > 1 ? PUB2 : PUB)) ?? finals[0];
  return { name, question, now, evidence: evidence(w.evidence(now)), reports: w.seen, gives: a === "stops" ? { stops: why! } : { answer: a!, why: why!, report: decides ? by!.report.hash : null, fixed_at: fixed, keyset, missing } };
};
const basic = (w: World, o = {}) => w.final(w.provisional("TEST", 4, o), 5);
/** The number logged on December 5 at 17:00 waits three days. Its answer can be given three hours later. */
const FIXED = dec(8, 17), SAID = dec(8, 20);
const close = (w: World, at: number, reason: "lost" | "exposed" | "retired", log: string | null) => w.list(at, { publisher: { key: address(PUB2), from: iso(dec(5)) }, closes: [closing("publisher", PUB, reason, log)] });
const again = (w: World, day: number) => w.final(w.provisional("TEST", day, { by: PUB2 }), day + 1, { by: PUB2 });
const correct = (w: World, f: Envelope, signed: string, at: number, by = PUB) => w.put(seal({ ...f.report, publisher: address(by), status: "corrected", finalizes: null, corrects: f.hash, value: "1", published_at: signed }, by), at);
/** The blocks that hold the last file but `i`. */
const block = (e: Evidence, i: number, ...blocks: number[]): Evidence => ({ ...e, logs: e.logs.map((l, n) => (n === e.logs.length - 1 - i ? { ...l, blocks } : l)) });
const pinned = (e: Evidence, k: Keyset): Evidence => ({ ...e, pin: keysetHash(k) });
/** List 2, with its two signatures in files of the log three days apart. */
const split = (w: World, at: number, later: number): Keyset => { const k = after(FIRST, dec(6), { ...swap, closes: [closing("publisher", PUB, "exposed", w.head(dec(4, 17)))] }); w.log(signedBy(k, [11]), at); w.log(signedBy(k, [12]), later); return k; };
const asked = (e: Evidence, at: number): Evidence => ({ ...e, places: e.places.map((x) => ({ ...x, at })) });
/** Lists, logs and reports made at random, for ../scripts/lean-differential.ts: numbers by both keys, corrections, closings and thefts, in any order. */
export function history(r: () => number): { question: Question; now: number; w: World } {
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!, w = new World(), f = w.final(w.provisional("TEST", 4), 5, { recount: pick([REC, REC, REC, null]) });
  const day = () => 4 + Math.floor(r() * 12), hour = () => pick([12, 17, 17, 17, 18, 20]), signed = (d: number) => `${iso(dec(d, pick([1, 14, 16]))).slice(0, -1)}.000Z`;
  for (let n = 1 + Math.floor(r() * 5); n > 0; n--) {
    const d = day(), h = hour(), by = pick([PUB, PUB, PUB2]), kind = pick(["recount", "correct", "correct", "list", "list", "again", "false", "same"]);
    if (kind === "recount") w.recount(f, pick([REC, REC, REC2]), dec(d, h));
    else if (kind === "correct") correct(w, pick(w.seen.map((s) => s.report).filter((e) => e.report.status !== "provisional")), signed(d), dec(d + pick([0, 0, 1]), h), by);
    else if (kind === "again") again(w, d);
    else if (kind === "false") w.final(seal(report({ ticker: "TEST", value: "1", published_at: signed(d) })), d, { recount: pick([null, REC]) });
    else if (kind === "same") w.list(dec(d, h), {});
    else {
      const old = w.last.publisher.key === address(PUB), head = r() < 0.2 ? null : w.head(dec(pick([1, d]), h));
      w.list(dec(d, h), old ? { publisher: { key: address(PUB2), from: iso(dec(pick([3, 5]))) }, closes: [closing("publisher", PUB, pick(["lost", "exposed", "retired"]), head)] } : { closes: [closing("publisher", PUB, "exposed", head)] }, pick([[11, 12], [11, 12], [11, 12], [11]]));
    }
  }
  return { question: ask("TEST", { above: pick(["4", "5", "0"]), deadline: iso(dec(pick([6, 8, 10, 20]))) }), now: dec(pick([6, 9, 12, 28]), 21), w };
}

export const pays: PayCase[] = [
  pay("yes: three days after the log held the number and its recount", (w) => (basic(w), { now: SAID, answer: "yes above", fixed: FIXED })),
  pay("open: one second before the three days are over", (w) => (basic(w), { now: FIXED - 1, answer: "open waiting_for_corrections", fixed: FIXED })),
  pay("stops: the three days are over, and the places were asked less than three hours later", (w) => (basic(w), { now: SAID - 1, answer: "stops not_fresh" })),
  pay("stops: two places asked before the three days were over, by a reader who settles later", (w) => (basic(w), { now: dec(9), answer: "stops not_fresh", evidence: (e) => asked(e, dec(6, 17)) })),
  pay("stops: a place asked in the future", (w) => (basic(w), { now: dec(9), answer: "stops not_fresh", evidence: (e) => asked(e, dec(9) + 1) })),
  pay("yes: two places asked weeks ago, but after the answer was fixed", (w) => (basic(w), { now: dec(28), answer: "yes above", fixed: FIXED, evidence: (e) => asked(e, SAID) })),
  pay("yes: a file that came after the answer was fixed is in no block yet", (w) => (basic(w), w.provisional("NEXT", 9), { now: dec(9, 18), answer: "yes above", fixed: FIXED, evidence: (e) => block(e, 0) })),
  pay("open: a number whose file is in no block yet counts from the time in the file", (w) => (basic(w), { now: dec(5, 18), answer: "open waiting_for_corrections", fixed: FIXED, evidence: (e) => block(e, 0) })),
  pay("stops: no block holds the number's file yet", (w) => (basic(w), { now: dec(9), answer: "stops waits_for_a_block", evidence: (e) => block(e, 0) })),
  pay("stops: the first block that holds it came more than three days after the time in the file", (w) => (basic(w), { now: dec(9), answer: "stops waits_for_a_block", evidence: (e) => block(e, 0, FIXED + 1) })),
  pay("yes: a block that came three days after it, beside a later one", (w) => (basic(w), { now: dec(9), answer: "yes above", fixed: FIXED, evidence: (e) => block(e, 0, FIXED + 9000, FIXED) })),
  pay("yes: the same two blocks, named the other way round", (w) => (basic(w), { now: dec(9), answer: "yes above", fixed: FIXED, evidence: (e) => block(e, 0, FIXED, FIXED + 9000) })),
  pay("yes: the block of the number's file came too late, and the next file's did not", (w) => { basic(w); w.provisional("NEXT", 6); return { now: dec(10), answer: "yes above", fixed: FIXED, evidence: (e) => block(e, 1, dec(9)) }; }),
  pay("yes: no block holds the number's file, and one holds the next file, which names it", (w) => { basic(w); w.provisional("NEXT", 6); return { now: dec(9), answer: "yes above", fixed: FIXED, evidence: (e) => block(e, 1) }; }),
  ...[17, 18].map((hour) => pay(`yes: a correction logged half an hour after the three days changes nothing, for a reader whose block is from ${hour}:00`, (w) => { correct(w, basic(w), "2026-12-08T12:00:00.000Z", FIXED + 1800); return { now: dec(28), answer: "yes above", fixed: FIXED, evidence: (e) => block(e, 1, dec(5, hour)) }; })),
  pay("open: a number the log does not hold yet", (w) => (basic(w), { now: dec(5, 16), answer: "open waiting_for_the_number" })),
  pay("yes: a report dated an hour after the file that holds it counts from its own date", (w) => { w.final(w.provisional("TEST", 4), 5, { published_at: "2026-12-05T18:00:00.000Z" }); return { now: dec(9), answer: "yes above", fixed: dec(8, 18) }; }),
  pay("yes: a recount logged a day after its number starts the three days", (w) => { const f = w.final(w.provisional("TEST", 4), 5, { recount: null }); w.recount(f, REC, dec(6, 17)); return { now: dec(10), answer: "yes above", fixed: dec(9, 17) }; }),
  pay("void: the log holds the recount's signatures and not the publisher's", (w) => { const f = basic(w); w.made = w.made.filter((m) => m.line.hash !== f.hash || m.line.kind === "recount"); return { now: dec(28), answer: "void no_recounted_number", fixed: dec(20) }; }),
  pay("void: a number and its correction in one file of the log are read in the order of their dates", (w) => {
    const f = basic(w), c = ["1", "2", "3", "4", "6", "7", "8", "9"].map((value) => seal({ ...f.report, status: "corrected", finalizes: null, corrects: f.hash, value, published_at: "2026-12-05T16:00:00.000Z" })).find((x) => x.hash < f.hash)!;
    w.put(c, dec(5, 17));
    return { now: dec(28), answer: "void corrected_in_time", fixed: dec(20) };
  }),
  pay("void: a correction signed within a day, in the next day's file, which came an hour later than usual", (w) => { correct(w, basic(w), "2026-12-06T14:00:00.000Z", dec(6, 18)); return { now: dec(28), answer: "void corrected_in_time", fixed: dec(20) }; }),
  pay("void: a correction signed a day after the number was logged, just after that day's file, in the next one, which came three hours late", (w) => { correct(w, basic(w), "2026-12-06T17:10:00.000Z", dec(7, 20)); return { now: dec(28), answer: "void corrected_in_time", fixed: dec(20) }; }),
  pay("void: a copy of the correction with another date beside its signed text", (w) => {
    // In one file with its number, so only its date says it came second.
    const c = correct(w, basic(w), "2026-12-05T16:00:00.000Z", dec(5, 17));
    w.seen = w.seen.map((s) => (s.report === c ? { report: { ...c, text: canonical(c.report), report: { ...c.report, published_at: "2026-12-05T01:00:00.000Z" } } as Envelope } : s));
    return { now: dec(28), answer: "void corrected_in_time", fixed: dec(20) };
  }),
  pay("yes, and one report is missing: a correction the log names was not given", (w) => { const c = correct(w, basic(w), "2026-12-06T12:00:00.000Z", dec(6, 17)); w.seen = w.seen.filter((s) => s.report !== c); return { now: dec(28), answer: "yes above", fixed: FIXED, missing: 1 }; }),
  pay("no, and one report is missing: the number that had paid before a later list took it away", (w) => { const f = basic(w); close(w, dec(9), "exposed", w.head(dec(4, 17))); w.final(w.provisional("TEST", 10, { by: PUB2, value: "1" }), 11, { by: PUB2 }); w.seen = w.seen.filter((s) => s.report !== f); return { now: dec(28), answer: "no not_above", fixed: dec(14, 17), keyset: 2, missing: 1 }; }),
  ...[true, false].map((given) => pay(given ? "void: a correction before the deadline, which a list took away after it" : "yes, and one report is missing: that correction, not given", (w) => {
    const c = correct(w, basic(w), "2026-12-06T12:00:00.000Z", dec(6, 17)), q = { deadline: iso(dec(7)) };
    close(w, dec(8), "exposed", w.head(dec(5, 17)));
    if (given) return { now: dec(28), answer: "void corrected_in_time", fixed: dec(7), q };
    w.seen = w.seen.filter((s) => s.report !== c);
    return { now: dec(28), answer: "yes above", fixed: dec(11), keyset: 2, missing: 1, q };
  })),
  ...([["with no recount in the log", null, false, 0], ["recounted, and its three days were over before a list took it away", 4, false, 1], ["recounted a day before a list took it away", 7, false, 0], ["recounted, and another list had started its three days again", 4, true, 0]] as const).map(([what, recounted, between, missing]) => pay(`yes, and ${missing ? "one report" : "nothing"} is missing: a hash nobody gave, ${what}`, (w) => {
    const e = w.put(seal(report({ value: "9" })), dec(4, 17));
    w.seen.pop();
    if (recounted) w.recount(e, REC, dec(recounted, 17));
    if (between) w.list(dec(6), {});
    w.list(dec(8), { publisher: { key: address(PUB2), from: iso(dec(7)) }, closes: [closing("publisher", PUB, "exposed", w.head(dec(1)))] });
    w.final(w.provisional("TEST", 7, { by: PUB2 }), 8, { by: PUB2 });
    return { now: dec(28), answer: "yes above", fixed: dec(11, 17), keyset: between ? 3 : 2, missing };
  })),
  ...([[7, "void corrected_in_time"], [8, "yes above"]] as const).map(([day, answer]) => pay(`${answer.split(" ")[0]}: after the deadline, a false correction ${day === 7 ? "in the very file" : "a file after the one"} that brings the list that closes its key`, (w) => {
    const f = basic(w), log = w.head(dec(5, 17));
    correct(w, f, `2026-12-0${day}T15:00:00.000Z`, dec(day, 17));
    close(w, dec(7, 17), "exposed", log);
    return { now: dec(28), answer, fixed: day === 7 ? dec(7, 17) : dec(10, 17), keyset: day === 7 ? 1 : 2, q: { deadline: iso(dec(6)) } };
  })),
  pay("yes, and nothing is missing: a hash logged while the number waited, by a key that a list then closed", (w) => { basic(w); w.put(seal(report({ value: "9" })), dec(6, 17)); w.seen.pop(); close(w, dec(8), "exposed", w.head(dec(5, 17))); return { now: dec(28), answer: "yes above", fixed: dec(11), keyset: 2 }; }),
  pay("void: a correction logged before the recount of the number it corrects, with another final number ahead of both", (w) => {
    const p = w.provisional("TEST", 4);
    w.final(p, 5, { recount: null, value: "9" });
    const f = w.final(p, 6, { recount: null });
    correct(w, f, "2026-12-07T12:00:00.000Z", dec(7, 17));
    w.recount(f, REC, dec(8, 17));
    return { now: dec(28), answer: "void corrected_in_time", fixed: dec(20), number: 1 };
  }),
  pay("void: the same when the recount's key is closed and the new one signs again", (w) => {
    const p = w.provisional("TEST", 4);
    w.final(p, 5, { recount: null, value: "9" });
    const f = w.final(p, 6);
    correct(w, f, "2026-12-07T12:00:00.000Z", dec(7, 17));
    w.list(dec(8), { recount: { key: address(REC2) }, closes: [closing("recount", REC, "exposed", w.head(dec(4, 17)))] });
    w.recount(f, REC2, dec(9, 17));
    return { now: dec(28), answer: "void corrected_in_time", fixed: dec(20), keyset: 2, number: 1 };
  }),
  pay("void: a correction dated half an hour before its number, because one clock ran ahead", (w) => { const f = w.final(w.provisional("TEST", 4), 5, { published_at: "2026-12-05T19:30:00.000Z" }); correct(w, f, "2026-12-05T19:00:00.000Z", dec(5, 19)); return { now: dec(28), answer: "void corrected_in_time", fixed: dec(20) }; }),
  pay("void: a correction in one file with its number, dated a tenth of a second before it", (w) => { correct(w, basic(w), "2026-12-05T14:59:59.900Z", dec(5, 17)); return { now: dec(28), answer: "void corrected_in_time", fixed: dec(20) }; }),
  pay("void: a report dated nine days after the file that holds it, by a key whose list came that day", (w) => { w.final(w.provisional("TEST", 4, { by: PUB2 }), 5, { by: PUB2, published_at: "2026-12-14T02:00:00.000Z" }); close(w, dec(14), "lost", null); return { now: dec(28), answer: "void no_recounted_number", fixed: dec(20), keyset: 2 }; }),
  ...([[1, true, "yes above"], [1, false, "stops list_missing"], [2, true, "yes above"], [2, false, "yes above"]] as const).map(([pin, given, answer]) => pay(`${answer.split(" ")[0]}: two holders signed a list that is good for 401 days, before a good list 2, for a reader who starts at list ${pin} and was ${given ? "" : "not "}given it`, (w) => {
    basic(w);
    const bad = signedBy(after(FIRST, dec(6), { expires_at: iso(dec(6) + 401 * 86_400) }), [11, 12]);
    w.log(bad, dec(6, 12));
    const k = close(w, dec(9), "exposed", w.head(dec(4, 17)));
    w.final(w.provisional("TEST", 10, { by: PUB2, value: "1" }), 11, { by: PUB2 });
    if (!given) w.lists = w.lists.filter((l) => l !== bad);
    return { now: dec(28), answer, ...(answer === "yes above" ? { fixed: FIXED } : {}), evidence: (e) => (pin === 2 ? pinned(e, k) : e) };
  })),
  pay("yes, and nothing is missing: a hash logged after the answer was fixed", (w) => { basic(w); w.provisional("TEST", 20); w.seen.pop(); return { now: dec(28), answer: "yes above", fixed: FIXED }; }),
  pay("yes, and nothing is missing: a hash logged before the period began", (w) => { basic(w); w.put(seal(report({ value: "9" })), T("2026-10-31T20:59:59Z")); w.seen.pop(); return { now: dec(9), answer: "yes above", fixed: FIXED }; }),
  pay("yes, and nothing is missing: a signed text that was given and is no report of a number", (w) => { basic(w); w.put(seal({ ...report(), kind: "launch" } as never), dec(5, 17)); return { now: dec(9), answer: "yes above", fixed: FIXED }; }),
  pay("yes, and nothing is missing: a hash signed with a key that was closed before it was logged", (w) => { basic(w); close(w, dec(5, 18), "exposed", w.head(dec(5, 17))); w.provisional("TEST", 6); w.seen.pop(); return { now: dec(10), answer: "yes above", fixed: dec(8, 18), keyset: 2 }; }),
  pay("yes: entries that are no reports are refused alone", (w) => { basic(w); w.seen.unshift(...[null, {}, { report: null }, { report: { report: { publisher: { toString: null } } } }, { report: { report: {}, hash: { toString: null } } }, { report: { text: 5 } }] as never[]); return { now: dec(9), answer: "yes above", fixed: FIXED }; }),
  pay("void: a number logged after the deadline, though it was signed before", (w) => (basic(w), { now: dec(9), answer: "void came_late", fixed: dec(5, 16), q: { deadline: iso(dec(5, 16)) } })),
  pay("void: the recount signed the provisional report and never the final one", (w) => { w.final(w.provisional("TEST", 4), 5, { recount: null }); return { now: dec(28), answer: "void no_recounted_number", fixed: dec(20) }; }),
  pay("void: a report dated more than three hours after the file that holds it", (w) => { w.final(w.provisional("TEST", 4), 5, { published_at: "2026-12-05T20:00:01.000Z" }); return { now: dec(28), answer: "void no_recounted_number", fixed: dec(20) }; }),
  pay("open: a list that says exposed, one second before the three days are over, takes the number away", (w) => { basic(w); close(w, FIXED - 1, "exposed", w.head(dec(4, 17))); return { now: dec(9), answer: "open waiting_for_the_number", keyset: 2 }; }),
  pay("yes: the same list one second later changes nothing", (w) => { basic(w); close(w, FIXED, "exposed", w.head(dec(4, 17))); return { now: dec(9), answer: "yes above", fixed: FIXED }; }),
  pay("yes: a number the last good log holds stays, and waits three days again from the list that says exposed", (w) => { basic(w); close(w, dec(6), "exposed", w.head(dec(5, 17))); return { now: dec(10), answer: "yes above", fixed: dec(9), keyset: 2 }; }),
  pay("yes: a lost key's waiting number stays, though it is past the last good log, and waits three days again", (w) => { basic(w); close(w, dec(6), "lost", w.head(dec(4, 17))); return { now: dec(10), answer: "yes above", fixed: dec(9), keyset: 2 }; }),
  pay("yes: a retired key's waiting number stays, with no good log named", (w) => { basic(w); close(w, dec(6), "retired", null); return { now: dec(10), answer: "yes above", fixed: dec(9), keyset: 2 }; }),
  pay("yes: a lost key's number that is logged in the same file as the list stays", (w) => { basic(w); close(w, dec(5, 17), "lost", w.head(dec(4, 17))); return { now: dec(9), answer: "yes above", fixed: FIXED, keyset: 2 }; }),
  pay("yes: a number by a new key counts from the moment the list that names the key comes", (w) => { w.final(w.provisional("TEST", 6, { by: PUB2 }), 7, { by: PUB2 }); close(w, dec(10), "lost", null); return { now: dec(28), answer: "yes above", fixed: dec(13), keyset: 2 }; }),
  pay("open: a lost key's number that is logged after the list came does not count", (w) => { basic(w); close(w, dec(5, 12), "lost", w.head(dec(4, 17))); return { now: dec(9), answer: "open waiting_for_the_number", keyset: 2 }; }),
  pay("yes: a second recount by a new key adds nothing to the wait the list brought", (w) => {
    const f = basic(w);
    w.list(dec(6), { recount: { key: address(REC2) }, closes: [closing("recount", REC, "lost", w.head(dec(5, 17)))] });
    w.recount(f, REC2, dec(6, 12));
    return { now: dec(10), answer: "yes above", fixed: dec(9), keyset: 2 };
  }),
  pay("open: a key first said to be lost, then exposed, with an earlier log", (w) => { basic(w); close(w, dec(6), "lost", w.head(dec(5, 17))); w.list(dec(6, 12), { closes: [closing("publisher", PUB, "exposed", w.head(dec(4, 17)))] }); return { now: dec(9), answer: "open waiting_for_the_number", keyset: 3 }; }),
  pay("open: a later list that names a later log gives nothing back", (w) => { basic(w); close(w, dec(6), "exposed", w.head(dec(4, 17))); w.list(dec(6, 12), { closes: [closing("publisher", PUB, "exposed", w.head(dec(5, 17)))] }); return { now: dec(9), answer: "open waiting_for_the_number", keyset: 3 }; }),
  pay("yes: signed again with the new key, in time", (w) => { basic(w); close(w, dec(6), "exposed", w.head(dec(4, 17))); again(w, 8); return { now: dec(28), answer: "yes above", fixed: dec(12, 17), keyset: 2 }; }),
  pay("void: signed again with the new key, too late", (w) => { basic(w); close(w, dec(6), "exposed", w.head(dec(4, 17))); again(w, 20); return { now: dec(28), answer: "void came_late", fixed: dec(20), keyset: 2 }; }),
  pay("yes: a list that takes a false correction away frees the number, three days after it came", (w) => { correct(w, basic(w), "2026-12-06T15:10:12.000Z", dec(6, 16)); close(w, dec(8), "exposed", w.head(dec(5, 17))); return { now: dec(28), answer: "yes above", fixed: dec(11), keyset: 2 }; }),
  pay("void: a true correction taken away with the key is signed again with the new one in those three days", (w) => { const f = basic(w); correct(w, f, "2026-12-06T12:00:00.000Z", dec(6, 17)); close(w, dec(8), "exposed", w.head(dec(5, 17))); correct(w, f, "2026-12-09T12:00:00.000Z", dec(9, 17), PUB2); return { now: dec(28), answer: "void corrected_in_time", fixed: dec(20), keyset: 2 }; }),
  pay("void: a true correction signed again with the new key within three days of a list that says lost", (w) => { const f = basic(w); close(w, dec(6, 16), "lost", w.head(dec(5, 17))); correct(w, f, "2026-12-06T12:00:00.000Z", dec(6, 17)); correct(w, f, "2026-12-09T12:00:00.000Z", dec(9, 15), PUB2); return { now: dec(28), answer: "void corrected_in_time", fixed: dec(20), keyset: 2 }; }),
  pay("yes: a number that came in time still pays when the deadline passes while it waits again", (w) => { basic(w); close(w, dec(6), "exposed", w.head(dec(5, 17))); return { now: dec(28), answer: "yes above", fixed: dec(9), keyset: 2, q: { deadline: iso(dec(7)) } }; }),
  pay("yes: and when the deadline had passed before the list came", (w) => { basic(w); close(w, dec(7), "exposed", w.head(dec(5, 17))); return { now: dec(28), answer: "yes above", fixed: dec(10), keyset: 2, q: { deadline: iso(dec(6)) } }; }),
  pay("yes: of two final numbers with a recount the one logged first decides, whatever their dates, with a list between", (w) => {
    const p = w.provisional("TEST", 4);
    w.final(p, 5); w.final(p, 6, { value: "1", published_at: "2026-12-04T18:00:00.000Z" });
    w.list(dec(7, 10), { recount: { key: address(REC2) }, closes: [closing("recount", REC, "exposed", w.head(dec(6, 17)))] });
    return { now: dec(28), answer: "yes above", fixed: dec(10, 10), keyset: 2 };
  }),
  ...[FIRST, null].map((pin) => pay(`yes: list 2 gets its second signature after the number was fixed, for a reader who starts at list ${pin ? 1 : 2}`, (w) => { basic(w); const k = split(w, dec(7), dec(9)); again(w, 11); return { now: dec(28), answer: "yes above", fixed: FIXED, evidence: (e) => pinned(e, pin ?? k) }; })),
  ...[FIRST, null].map((pin) => pay(`yes: and when it comes while the number waits, the new key's number decides, for a reader who starts at list ${pin ? 1 : 2}`, (w) => { basic(w); const k = split(w, dec(6), dec(8)); again(w, 9); return { now: dec(28), answer: "yes above", fixed: dec(13, 17), keyset: 2, evidence: (e) => pinned(e, pin ?? k) }; })),
  ...([[THIEF[0]!, THIEF[1]!], [PUB, REC], [13, THIEF[0]!]] as const).map((keys, i) => pay(`yes: a list nobody gave, signed by ${["two made-up keys", "the two keys that sign numbers", "one recovery key and a made-up one"][i]}, stops nothing`, (w) => { basic(w); w.log(signedBy(after(FIRST, dec(5), swap), keys), dec(6)); w.lists.pop(); return { now: dec(9), answer: "yes above", fixed: FIXED }; })),
  pay("yes: a list nobody gave, signed by two holders after the answer was fixed, changes nothing", (w) => { basic(w); w.log(signedBy(after(FIRST, dec(6), swap), [11, 12]), dec(8, 18)); w.lists.pop(); return { now: dec(9), answer: "yes above", fixed: FIXED }; }),
  pay("stops: the newest file of the log has a time that has not come", (w) => { basic(w); w.provisional("NEXT", 12); return { now: dec(12, 15), answer: "stops log_in_the_future" }; }),
  pay("yes: a third list while the number waits starts the three days once more", (w) => { basic(w); close(w, dec(6), "lost", w.head(dec(5, 17))); w.list(dec(7), {}); return { now: dec(28), answer: "yes above", fixed: dec(10), keyset: 3 }; }),
  pay("yes: a new key's number that the log held before its list came does not go ahead of the one that was waiting", (w) => {
    const p = w.provisional("TEST", 4);
    w.final(p, 7, { by: PUB2, publisher: address(PUB2), value: "1" }); w.final(p, 8);
    close(w, dec(9), "lost", w.head(dec(8, 17)));
    return { now: dec(28), answer: "yes above", fixed: dec(12), keyset: 2, number: 1 };
  }),
  pay("stops: a deadline that passes after one list expired and before the next one came, which has expired too", (w) => { const gives = short(w, dec(5), { now: dec(28), answer: "stops key_list_expired", q: { deadline: iso(dec(5, 10)) } }); w.log(signedBy(after(w.last, dec(6), { expires_at: iso(dec(7)) }), [11, 12]), dec(9)); return gives; }),
  pay("yes: false lists posted by anyone are not in the log, and change nothing", (w) => { basic(w); w.lists.push(signedBy(after(FIRST, dec(5), swap), [THIEF[0]!, THIEF[1]!]), "garbage" as never, null as never); return { now: dec(9), answer: "yes above", fixed: FIXED }; }),
  pay("yes: nor does a good list that the log does not hold", (w) => { basic(w); w.lists.push(signedBy(after(FIRST, dec(5), swap), [11, 12])); return { now: dec(9), answer: "yes above", fixed: FIXED }; }),
  pay("yes: a list with one good signature in the log changes nothing", (w) => { basic(w); w.log(signedBy(after(FIRST, dec(5), swap), [11, THIEF[1]!]), dec(5, 18)); return { now: dec(9), answer: "yes above", fixed: FIXED }; }),
  pay("yes: a list dated a day after the log held it is never followed", (w) => { basic(w); w.log(signedBy(after(FIRST, dec(7), swap), [11, 12]), dec(6)); return { now: dec(9), answer: "yes above", fixed: FIXED }; }),
  pay("yes: two good lists that come after the three days change nothing", (w) => { basic(w); const rival = signedBy(after(FIRST, dec(7)), [12, 13]); close(w, dec(8, 18), "exposed", null); w.log(rival, dec(8, 19)); return { now: dec(9), answer: "yes above", fixed: FIXED }; }),
  pay("stops: two good lists while the number waits", (w) => { basic(w); const rival = signedBy(after(FIRST, dec(5)), [12, 13]); close(w, dec(6), "lost", null); w.log(rival, dec(6, 1)); return { now: dec(9), answer: "stops two_lists" }; }),
  pay("yes: an old list still pays what was fixed before it expired", (w) => short(w, FIXED, { now: dec(28), answer: "yes above", fixed: FIXED })),
  pay("stops: a list that expired while the number waited", (w) => short(w, FIXED - 1, { now: dec(28), answer: "stops key_list_expired" })),
  pay("stops: a list that had expired before it came", (w) => { const gives = short(w, FIXED - 1, { now: dec(28), answer: "stops key_list_expired" }); w.log(signedBy(after(w.last, dec(6), { expires_at: iso(dec(7)) }), [11, 12]), dec(9)); return gives; }),
  pay("stops: nor does such a list decide what was fixed before it expired", (w) => { const gives = short(w, FIXED - 1, { now: dec(28), answer: "stops key_list_expired" }); w.log(signedBy(after(w.last, dec(6), { expires_at: iso(FIXED + 3600) }), [11, 12]), dec(9)); return gives; }),
  pay("void: the deadline passed under an expired list, so it is void from the moment the next one came", (w) => { const gives = short(w, dec(5), { now: dec(28), answer: "void came_late", fixed: dec(22), keyset: 2, q: { deadline: iso(dec(5, 10)) } }); w.log(signedBy(after(w.last, dec(22)), [11, 12]), dec(22)); return gives; }),
  pay("stops: an open question, with places asked three days ago", (w) => { w.provisional("TEST", 4); return { now: dec(9), answer: "stops not_fresh", evidence: (e) => asked(e, dec(7)) }; }),
  pay("stops: the file of the log a list names is not there", (w) => { basic(w); close(w, dec(6), "exposed", "ab".repeat(32)); return { now: dec(9), answer: "stops log_missing" }; }),
  pay("stops: the log names a list the reader does not have", (w) => { basic(w); close(w, dec(6), "exposed", null); return { now: dec(9), answer: "stops list_missing", evidence: (e) => ({ ...e, lists: e.lists.slice(0, 1) }) }; }),
  pay("stops: a log older than the one two places show", (w) => { basic(w); close(w, dec(6), "exposed", null); return { now: dec(9), answer: "stops not_fresh", evidence: (e) => ({ ...e, logs: e.logs.slice(0, -1) }) }; }),
  pay("stops: a log with one more file than two places show", (w) => (basic(w), { now: dec(9), answer: "stops not_fresh", evidence: (e) => ({ ...e, places: e.places.map((p) => ({ ...p, log: w.head(dec(4, 17)) })) }) })),
  pay("stops: one place asked twice", (w) => (basic(w), { now: dec(9), answer: "stops not_fresh", evidence: (e) => ({ ...e, places: [e.places[0]!, e.places[0]!] }) })),
];
/** The number under a list 1 that expires at `t`. */
function short<T>(w: World, t: number, gives: T): T {
  const k: Keyset = { ...FIRST, expires_at: iso(t) };
  Object.assign(w, { made: [], lists: [], last: k, pin: keysetHash(k) });
  w.log(signedBy(k, [11, 12]), dec(1));
  basic(w);
  return gives;
}

export const file = {
  about: "What key lists lead to, for a program in any language. KEYS.md says the rules. `lists`: where a reader who starts at `pin` at `now` ends, whatever order the lists are given in. `leaves` is why each list left out was left out. `stops` means there is no answer. `pays`: what a question pays at `now`, from key lists, signed reports and the files of the signature log, each with the times of the Bitcoin blocks that hold it (UTC seconds). Nothing says when a reader got a list or a report, because it changes nothing. `missing` is how many reports the log names that are not given and could still matter. Every key is a test key that anyone can make. No real key list exists yet.",
  lists, pays,
};
const rows = (a: unknown[]) => `[\n${a.map((x) => JSON.stringify(x)).join(",\n")}\n]`;
export const text = `{"about": ${JSON.stringify(file.about)},\n"lists": ${rows(lists)},\n"pays": ${rows(pays)}}\n`;
if (process.argv[1]?.endsWith("keyset-make.ts")) writeFileSync(new URL("fixtures/keyset-cases.json", import.meta.url), text);
