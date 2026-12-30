/**
 * npm run keys -- drill
 *
 * Loses and steals every key once, and checks what the key list (KEYS.md) saves and what it does not. The keys are made
 * from public words (evm/test/signing.ts), so anyone can make them and they are worth nothing. No network.
 */
import assert from "node:assert/strict";
import { base58, type Envelope, type Signature } from "../evm/carry";
import type { Question, Settled } from "../evm/settle";
import * as made from "../evm/test/signing";
import type { ReportEnvelope } from "../oracle/src/lib/oracle/report";
import { base58Encode } from "../oracle/src/lib/solanaTx";
import { checkReportUnder, keysetHash, KEYSET_PREFIX, loggedKeysets, readKeysets, readLogs, type Closing, type Keyset, type Place, type SeenLog, type SignedKeyset } from "../src/keyset";
import { settleUnder, type Evidence, type Paid } from "../src/keysetSettle";
import { next, sha256, type Line } from "../src/signature-log";

const { address, finalOf, report, RULE } = made;
/** signing.ts drops a zero byte in front when it writes a signature. The log takes only the full 64 bytes. */
const whole = (s: Signature): Signature => ({ ...s, signature: base58Encode(base58(s.signature, 64)) });
export const sign = (i: number, prefix: string, hash: string) => whole(made.sign(i, prefix, hash));
export const seal = (r: made.Fields, i = 1): Envelope => { const e = made.seal(r, i); return { ...e, signature: whole(e.signature), cosignatures: e.cosignatures.map(whole) }; };

/** Test keys by number. 1 and 2 are what evm/test/signing.ts signs with unless told otherwise. */
export const PUB = 1, REC = 2, PUB2 = 3, REC2 = 4, RECOVERY = [11, 12, 13], RECOVERY2 = [14, 15, 16], THIEF = [21, 22, 23, 24, 25];
export const T = (s: string) => Date.parse(s) / 1000;
/** Day n of December 2026 at an hour. Numbers are signed at 15 and the log is written at 17. */
export const dec = (n: number, hour = 0) => T("2026-12-01T00:00:00Z") + (n - 1) * 86_400 + hour * 3600;
export const iso = (t: number) => new Date(t * 1000).toISOString().replace(".000Z", "Z");
export const ask = (ticker = "TEST", o: Partial<Question> = {}): Question => ({ ticker, rule: RULE, period_start: "2026-11-01T00:00:00Z", period_end: "2026-12-01T00:00:00Z", above: "4", decimals: 0, deadline: "2026-12-20T00:00:00Z", ...o });

export const FIRST: Keyset = {
  schema: "tickerz-keyset/1", version: 1, previous: null, issued_at: "2026-12-01T00:00:00Z", expires_at: "2027-12-01T00:00:00Z",
  recovery: RECOVERY.map(address), publisher: { key: address(PUB), from: "2026-12-01T00:00:00Z" }, recount: { key: address(REC) }, closes: [],
};
export const after = (k: Keyset, issued: number, o: Partial<Keyset> = {}): Keyset => ({ ...k, version: k.version + 1, previous: keysetHash(k), issued_at: iso(issued), expires_at: iso(issued + 365 * 86_400), closes: [], ...o });
export const signedBy = (keyset: Keyset, keys: readonly number[]): SignedKeyset => ({ keyset, signatures: keys.map((i) => sign(i, KEYSET_PREFIX, keysetHash(keyset))) });
export const closing = (role: Closing["role"], i: number, reason: Closing["reason"], last_good_log: string | null): Closing => ({ role, key: address(i), reason, last_good_log });

/** The time a file of the log gives. */
export const timeOf = (f: { text: string }) => T(/^at (.*)$/m.exec(f.text)![1]!);

/** Everything a reader could have, and what a question pays with it. */
export class World {
  made: { at: number; line: Line }[] = [];
  seen: { report: Envelope }[] = [];
  lists: SignedKeyset[] = [];
  last = FIRST;
  constructor() { this.log(signedBy(FIRST, [11, 12]), dec(1)); }
  pin = keysetHash(FIRST);
  /** The log: one file for each moment something was logged. */
  logs(until = Infinity): SeenLog[] {
    if (this.kept.of !== this.made || this.kept.n !== this.made.length) {
      const files: SeenLog[] = [], by = (kind: Line["kind"]) => this.made.filter((m) => m.line.kind === kind).map((m) => m.line.by);
      for (const at of [...new Set(this.made.map((m) => m.at))].sort((a, b) => a - b)) {
        // Nothing new makes no file, as in the job.
        const f = next(files, this.made.filter((m) => m.at === at).map((m) => m.line), { publisher: by("publisher"), recount: by("recount"), keyset: by("keyset") }, new Date(at * 1000));
        if (f) files.push({ ...f, blocks: [at + 3600] });
      }
      this.kept = { of: this.made, n: this.made.length, files };
    }
    return this.kept.files.filter((f) => timeOf(f) <= until);
  }
  private kept = { of: this.made, n: 0, files: [] as SeenLog[] };
  head = (until = Infinity) => sha256(this.logs(until).at(-1)!.text);
  /** Publishes a list, with its signatures in the log. */
  log(l: SignedKeyset, at: number) {
    this.lists.push(l);
    for (const s of new Map(l.signatures.map((x) => [x.by, x])).values()) this.made.push({ at, line: { kind: "keyset", hash: keysetHash(l.keyset), ...s } });
  }
  /** Publishes a report, with the publisher's signature in the log. */
  put(e: Envelope, at: number): Envelope {
    this.made.push({ at, line: { kind: "publisher", hash: e.hash, ...e.signature } });
    this.seen.push({ report: e });
    return e;
  }
  recount(e: Envelope, i: number, at: number) { this.made.push({ at, line: { kind: "recount", hash: e.hash, ...sign(i, "tickerz-cosign-v1:", e.hash) } }); }
  provisional(ticker: string, day: number, { by = PUB, recount = REC as number | null, value = "5" } = {}): Envelope {
    const p = this.put(seal(report({ ticker, value, publisher: address(by), published_at: `${iso(dec(day, 15)).slice(0, -1)}.000Z` }), by), dec(day, 17));
    if (recount) this.recount(p, recount, dec(day, 17));
    return p;
  }
  final(p: Envelope, day: number, { by = PUB, recount = REC as number | null, ...o }: { by?: number; recount?: number | null; value?: string; published_at?: string; publisher?: string } = {}): Envelope {
    const f = this.put(seal(finalOf(p, { published_at: `${iso(dec(day, 15)).slice(0, -1)}.000Z`, ...o }).report, by), dec(day, 17));
    if (recount) this.recount(f, recount, dec(day, 17));
    return f;
  }
  /** The next list, signed an hour before the log holds it. */
  list(at: number, o: Partial<Keyset>, keys: readonly number[] = [11, 12]): Keyset {
    this.last = after(this.last, at - 3600, o);
    this.log(signedBy(this.last, keys), at);
    return this.last;
  }
  places = (now: number): Place[] => ["tickerz.com", "github.com"].map((name) => ({ name, log: this.head(), at: now }));
  evidence = (now: number): Evidence => ({ pin: this.pin, lists: this.lists, logs: this.logs(), places: this.places(now) });
  pays = (q: Question, now: number): Paid => settleUnder(q, this.seen, this.evidence(now), now);
  check(e: Envelope, now: number) { const log = readLogs(this.logs()); return checkReportUnder(loggedKeysets(this.lists, this.pin, log).at(now), e as unknown as ReportEnvelope, log, this.places(now), now); }
}
export const says = (s: Settled) => `${s.answer} ${s.why}`;

/** The rehearsal. Throws at the first thing that does not go as KEYS.md says. Returns how many things it checked. */
export function drill(say: (line: string) => void): number {
  let checks = 0;
  const is = (what: string, got: unknown, want: unknown) => { assert.deepEqual(got, want, what); checks++; say(`   ${what}: ${String(got)}`); };
  const LATER = dec(28);

  say("1. The publisher's key is stolen on December 6, and closed on December 9.");
  {
    const w = new World();
    const p = w.provisional("TEST", 4), f = w.final(p, 5), waits = w.provisional("NEXT", 5);
    const paid = w.pays(ask(), dec(8, 20));
    is("a market pays before the key is closed", says(paid), "yes above");
    const good = w.head(dec(5, 17)), real = w.final(waits, 7);
    // The thief: a false number, a real recount borrowed from another number, and a report with an old date on it.
    const no = w.provisional("NEXT", 6, { recount: null, value: "1" }), falseFinal = w.final(no, 7, { recount: null }), borrowed = w.final(p, 7, { recount: null, value: "1" });
    const old = w.put(seal(report({ value: "1", published_at: "2026-12-02T15:10:12.000Z" })), dec(7, 18));
    w.list(dec(9, 9), { publisher: { key: address(PUB2), from: iso(dec(9)) }, closes: [closing("publisher", PUB, "exposed", good)] });
    is("list 2 closes the key at the log of December 5. The number signed that day", w.check(f, LATER).verdict, "good");
    for (const [name, e] of [["the false number", falseFinal], ["the borrowed recount", borrowed], ["the old date", old], ["the real number signed after that log", real]] as const) is(name, w.check(e, LATER).reason, "after_the_last_good_log");
    is("the market that was still waiting", says(w.pays(ask("NEXT"), dec(9, 10))), "open waiting_for_the_number");
    w.final(w.provisional("NEXT", 10, { by: PUB2 }), 11, { by: PUB2 });
    is("the new key signs that number again, and it pays", says(w.pays(ask("NEXT"), LATER)), "yes above");
    is("the market that had paid says the same", [says(w.pays(ask(), LATER)), w.pays(ask(), LATER).fixed_at], [says(paid), paid.fixed_at]);
  }

  say("   A true correction, signed with the stolen key after that log, goes with the false ones.");
  {
    const w = new World(), f = w.final(w.provisional("TEST", 4), 5), fix = (by: number, day: number) => w.put(seal({ ...f.report, publisher: address(by), status: "corrected", finalizes: null, corrects: f.hash, value: "1", published_at: `${iso(dec(day, 12)).slice(0, -1)}.000Z` }, by), dec(day, 17));
    fix(PUB, 6);
    w.list(dec(8, 9), { publisher: { key: address(PUB2), from: iso(dec(8)) }, closes: [closing("publisher", PUB, "exposed", w.head(dec(5, 17)))] });
    is("the number waits three days again", [says(w.pays(ask(), dec(8, 10))), iso(w.pays(ask(), dec(8, 10)).fixed_at!)], ["open waiting_for_corrections", "2026-12-11T09:00:00Z"]);
    fix(PUB2, 9);
    is("the new key signs the correction again, and the wrong number is never paid", says(w.pays(ask(), LATER)), "void corrected_in_time");
  }

  say("2. The publisher's key is lost. Nobody else has it.");
  {
    const w = new World();
    w.final(w.provisional("TEST", 4), 5);
    w.list(dec(6, 9), { publisher: { key: address(PUB2), from: iso(dec(6)) }, closes: [closing("publisher", PUB, "lost", w.head(dec(4, 17)))] });
    is("a number that was still waiting waits three days again, and pays", says(w.pays(ask(), LATER)), "yes above");
  }

  say("3. The recount's key is lost, then stolen.");
  for (const reason of ["lost", "exposed"] as const) {
    const w = new World(), f = w.final(w.provisional("TEST", 4, { recount: null }), 5, { recount: null });
    is(`${reason}: without a recount nothing is decided`, says(w.pays(ask(), dec(9))), "open waiting_for_the_number");
    // A thief with this key alone signs a number the publisher never signed.
    w.recount(seal(report({ value: "1" })), REC, dec(6, 17));
    w.list(dec(9, 9), { recount: { key: address(REC2) }, closes: [closing("recount", REC, reason, w.head(dec(5, 17)))] });
    w.recount(f, REC2, dec(9, 17));
    is(`${reason}: the new recount key signs that final report, and it pays`, says(w.pays(ask(), LATER)), "yes above");
  }

  say("4. Both keys that sign numbers are stolen, and the false number gets into the log.");
  for (const [when, at, want] of [["within the three days it waits", dec(6, 9), "open waiting_for_the_number"], ["an hour after them", dec(8, 18), "no not_above"]] as const) {
    const w = new World(), good = w.provisional("OTHER", 2);
    w.final(w.provisional("TEST", 4, { value: "1" }), 5);
    w.list(at, { publisher: { key: address(PUB2), from: iso(dec(6)) }, recount: { key: address(REC2) }, closes: [closing("publisher", PUB, "exposed", w.head(dec(2, 17))), closing("recount", REC, "exposed", w.head(dec(2, 17)))] });
    is(`list 2 comes ${when}`, says(w.pays(ask(), dec(9))), want);
    assert.equal(w.check(good, LATER).verdict, "good");
  }
  say("   NOT PROTECTED: a false number that waited out its three days before anyone acted is paid, and stays paid.");

  say("5. One recovery key is lost or stolen.");
  {
    const w = new World();
    w.final(w.provisional("TEST", 4), 5);
    const mine = after(w.last, dec(5), { publisher: { key: address(THIEF[0]!), from: iso(dec(5)) }, closes: [closing("publisher", PUB, "exposed", null)] });
    w.log(signedBy(mine, [13, 13]), dec(5));
    w.list(dec(6), { recovery: [11, 12, 14].map(address) });
    is("a list signed by that one key, twice, is left out", readKeysets(w.lists, w.pin, LATER).ignored.map((x) => x.why), ["under_signed"]);
    is("the other two replace it, and numbers go on", says(w.pays(ask(), LATER)), "yes above");
  }

  say("6. Two recovery keys are stolen.");
  {
    const w = new World();
    w.final(w.provisional("TEST", 4), 5);
    w.list(dec(6), { recovery: THIEF.slice(2).map(address), publisher: { key: address(THIEF[0]!), from: iso(dec(6)) }, recount: { key: address(THIEF[1]!) }, closes: [closing("publisher", PUB, "exposed", null), closing("recount", REC, "exposed", null)] }, [11, 12, THIEF[2]!, THIEF[3]!]);
    w.final(w.provisional("TEST", 7, { by: THIEF[0]!, recount: THIEF[1]!, value: "1" }), 8, { by: THIEF[0]!, recount: THIEF[1]! });
    is("the thief's false number settles the market", says(w.pays(ask(), LATER)), "no not_above");
    say("   THE THIEF SUCCEEDS. Nothing here stops two stolen recovery keys. Tickerz has to publish a new pin by hand.");
    w.log(signedBy(after(FIRST, dec(6)), [12, 13]), dec(6, 12));
    let stop = "";
    try { w.pays(ask(), LATER); } catch (e) { stop = (e as Error).message; }
    is("if the holders sign their own list 2 as well, open questions stop", stop, "two_lists");
  }
  return checks;
}
