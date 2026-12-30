/**
 * Turns a Tickerz signed report into the instructions that keep its number on Solana. No key and no network: put the
 * instructions in a transaction with any library, in the order given and first in it.
 *
 * Most reports fit an ordinary transaction of 1,232 bytes. One that signs the parts of its total does not: $LAYOFFS has
 * 53, one per state and territory counted. Send those in a version 1 transaction (4,096 bytes) with `LIMITS` set.
 */
import { createHash } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";

export type Signature = { by: string; signature: string };
export type Report = {
  agreement: string; cadence: string; corrects: string | null; decimals: number; finalizes: string | null; kind: string; period: string;
  period_start: number; published_at: string; publisher: string; rule: { hash: string; version: number }; schema: string; settleable: boolean;
  sources: unknown[]; status: string; ticker: string; unit: string; value: string;
};
/** `final_cosignature` is the recount's signature on this final report itself. `cosignatures` are over the provisional report, and the program takes none of those. */
export type Envelope = { report: Report; hash: string; signature: Signature; cosignatures: Signature[]; final_cosignature?: Signature };
export type Account = { address: string; writable: boolean; signer: boolean };
export type Ix = { program: string; accounts: Account[]; data: Uint8Array };

/** The program's address. It is not on mainnet yet: this one is for tests. */
export const PROGRAM = "HuoQcPiqEjRaAUKMrWufGKV8oCtNPzZJ51tvEAU9nWsA";
export const PUBLISHER = "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE";
export const RECOUNT = "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3";
export const VAULT = "VLTX1ishMBbcX3rdBWGssxawAo1Q2X2qxYFYqiGodVg";
/** What a version 1 transaction has to say it may use. */
export const LIMITS = { computeUnits: 200_000, loadedAccountsBytes: 1_000_000 };
const VAULT_EVENTS = "63vUM8JABqSBRiyxzaKF2mwe1m63DuYKB8EUsbukf3Vg";
const ED25519 = "Ed25519SigVerify111111111111111111111111111";
const INSTRUCTIONS = "Sysvar1nstructions1111111111111111111111111";
const SYSTEM = "11111111111111111111111111111111";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58Decode(text: string, length: number): Uint8Array {
  if (!text) throw new Error("not_base58");
  let n = 0n;
  for (const c of text) {
    const d = ALPHABET.indexOf(c);
    if (d < 0) throw new Error("not_base58");
    n = n * 58n + BigInt(d);
  }
  const hex = n.toString(16).padStart(length * 2, "0");
  if (hex.length !== length * 2) throw new Error("wrong_length");
  return new Uint8Array(Buffer.from(hex, "hex"));
}
export function base58(bytes: Uint8Array): string {
  let n = BigInt(`0x${Buffer.from(bytes).toString("hex") || "0"}`);
  let out = "";
  for (; n > 0n; n /= 58n) out = ALPHABET[Number(n % 58n)] + out;
  for (const b of bytes) { if (b) break; out = `1${out}`; }
  return out;
}

export const sha256 = (...parts: Uint8Array[]): Uint8Array => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
};
const utf8 = (s: string) => new Uint8Array(Buffer.from(s, "utf8"));
/** Little endian. A number that does not fit is an error, never another number. */
const int = (n: number | bigint, bytes: number, signed = false): Uint8Array => {
  const v = BigInt.asUintN(bytes * 8, BigInt(n));
  if ((signed ? BigInt.asIntN(bytes * 8, v) : v) !== BigInt(n)) throw new Error(`does_not_fit: ${n}`);
  return Uint8Array.from({ length: bytes }, (_, i) => Number((v >> BigInt(8 * i)) & 255n));
};
const sized = (b: Uint8Array) => Uint8Array.from([...int(b.length, 4), ...b]);
const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
const hash32 = (hex: string): Uint8Array => {
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error(`not_a_hash: ${hex}`);
  return new Uint8Array(Buffer.from(hex, "hex"));
};

/** Keys sorted at every depth, no whitespace: the text whose sha256 is signed. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

/** The address a program derives from seeds, and the last seed that takes it off the curve. */
export function derive(seeds: Uint8Array[], program: string): string {
  if (seeds.some((s) => s.length > 32)) throw new Error("seed_too_long");
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(...seeds, int(bump, 1), base58Decode(program, 32), utf8("ProgramDerivedAddress"));
    try { ed25519.Point.fromBytes(h); } catch { return base58(h); }
  }
  throw new Error("no_address");
}

type Key = { ticker: string; ruleHash: string };
const key = ({ ticker, ruleHash }: Key) => [utf8(ticker), hash32(ruleHash)];
/** Where a period's numbers are kept. */
export const periodAddress = (k: Key & { periodStart: number }): string => derive([utf8("period"), ...key(k), int(k.periodStart, 8)], PROGRAM);
/** Where a ticker's newest numbers are kept. */
export const newestAddress = (k: Key): string => derive([utf8("newest"), ...key(k)], PROGRAM);
/** The oracle a market on MetaDAO's conditional vault names. */
export const RESOLVER = derive([utf8("resolver")], PROGRAM);

const STATUS = ["provisional", "final", "corrected"];
const CADENCE = ["hour", "day", "week", "month"];
/** The report's fields as the program takes them. It writes the signed text again from these. */
export function fields(r: Report): Uint8Array {
  // The program writes "index" itself. Tickerz has signed no other kind, and one that is not an index must not be filed as one.
  if (r.kind !== "index") throw new Error(`not_an_index: ${r.kind}`);
  return join(
    sized(utf8(r.ticker)), hash32(r.rule.hash), int(r.rule.version, 4), int(r.period_start, 8), sized(utf8(r.period)), int(BigInt(r.value), 8, true), int(r.decimals, 1),
    sized(utf8(r.unit)), int(STATUS.indexOf(r.status), 1), hash32(r.corrects ?? r.finalizes ?? "0".repeat(64)), int(CADENCE.indexOf(r.cadence), 1), int(r.settleable ? 1 : 0, 1),
    int(Date.parse(r.published_at), 8), sized(utf8(r.agreement)), sized(utf8(r.sources.map(canonical).join(","))),
  );
}

export const COSIGN = "tickerz-cosign-v1:";
const named = (name: string) => sha256(utf8(`global:${name}`)).slice(0, 8);
/** An instruction to the Ed25519 program: check one signature on a report's hash. Each key signs its own label first. */
export function signatureIx(s: Signature, hash: string, label = "tickerz-report-v1:", by = s.by): Ix {
  const header = [1, 0, ...int(48, 2), 255, 255, ...int(16, 2), 255, 255, ...int(112, 2), ...int(50, 2), 255, 255];
  return { program: ED25519, accounts: [], data: join(Uint8Array.from(header), base58Decode(by, 32), base58Decode(s.signature, 64), utf8(label), hash32(hash)) };
}
const at = (address: string, writable = false, signer = false): Account => ({ address, writable, signer });
const keyOf = (r: Report) => ({ ticker: r.ticker, ruleHash: r.rule.hash, periodStart: r.period_start });
const check = (e: Envelope) => {
  if (Buffer.from(sha256(utf8(canonical(e.report)))).toString("hex") !== e.hash) throw new Error("hash_mismatch");
};

/**
 * Keep a signed number, with the recount's signature when the report carries one. `payer` pays the rent. Sent again once
 * the recount has signed, it marks the number kept here.
 * @param first the place of the first of these in the transaction
 * @param under for a correction signed under a new rule: the hash of the rule the number it corrects is filed under
 * @param keys the keys the program is built with. Who an envelope says signed it is not used
 */
export function carry(e: Envelope, payer: string, first = 0, under?: string, keys = { publisher: PUBLISHER, recount: RECOUNT }): Ix[] {
  check(e);
  const key = { ...keyOf(e.report), ruleHash: under ?? e.report.rule.hash };
  const by = e.final_cosignature;
  return [signatureIx(e.signature, e.hash, undefined, keys.publisher), ...(by ? [signatureIx(by, e.hash, COSIGN, keys.recount)] : []), {
    program: PROGRAM,
    accounts: [at(payer, true, true), at(periodAddress(key), true), at(newestAddress(key), true), at(INSTRUCTIONS), at(SYSTEM)],
    data: join(named("carry"), fields(e.report), int(first, 1), by ? join(int(1, 1), int(first + 1, 1)) : int(0, 1), under ? join(int(1, 1), hash32(under)) : int(0, 1)),
  }];
}

/**
 * The rule a report's number is filed under: its own, or for a correction the rule of the first number it corrects.
 * @param read gives the report with this hash
 */
export async function filedUnder(e: Envelope, read: (hash: string) => Promise<Envelope>): Promise<string> {
  let at = e;
  for (let i = 0; at.report.corrects; i++) {
    if (i === 50) throw new Error("too_many_corrections");
    const hash = at.report.corrects;
    at = await read(hash);
    check(at);
    if (at.hash !== hash || at.report.ticker !== e.report.ticker || at.report.period_start !== e.report.period_start) throw new Error(`not_the_one_it_corrects: ${hash}`);
  }
  return at.report.rule.hash;
}

/** Yes when the number is above `above` / 10^decimals. Times are UTC seconds. */
export type Question = Key & { periodStart: number; periodEnd: number; above: bigint; decimals: number; deadline: number };
/** The question as the program reads it. */
export const questionFields = (q: Question) =>
  join(sized(utf8(q.ticker)), hash32(q.ruleHash), int(q.periodStart, 8), int(q.periodEnd, 8, true), int(q.above, 8, true), int(q.decimals, 1), int(q.deadline, 8, true));
export const questionId = (q: Question): Uint8Array => sha256(utf8("tickerz-question/1"), questionFields(q));
/** The market's own address on the vault. */
export const marketAddress = (q: Question): string => derive([utf8("question"), questionId(q), base58Decode(RESOLVER, 32), int(2, 1)], VAULT);

/** Is this the key's signature on that report's hash? */
export const signedBy = (key: string, hash: string, s: Signature | undefined, label = "tickerz-report-v1:"): boolean => {
  try {
    return ed25519.verify(base58Decode(s!.signature, 64), join(utf8(label), hash32(hash)), base58Decode(key, 32), { zip215: false });
  } catch {
    return false;
  }
};

const HOUR = 3_600, DAY = 86_400;
/** When a period of this cadence that starts at `start` is over. UTC seconds. */
const endOf = (cadence: string, start: number): number => {
  const d = new Date(start * 1000);
  return cadence === "month" ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()) / 1000 : start + { hour: HOUR, day: DAY, week: 7 * DAY }[cadence]!;
};
/**
 * Does this question fit a number Tickerz signs? Throws the reason when it does not: such a market pays both sides half.
 * Anyone can open any question on the vault, so check one before you buy a side of it.
 *
 * It reads nothing on the chain. A number may be here already, and corrected already: the market still pays on the number
 * as first made final, or is void. Read the period's account first. Nor does it know a rule Tickerz changed after `like`.
 * @param like a number Tickerz signed for the same ticker and rule, for this period or one before it. Its signature is checked
 * @param now UTC seconds
 */
export function checkQuestion(q: Question, like: Envelope, now = Math.floor(Date.now() / 1000), publisher = PUBLISHER): void {
  check(like);
  if (!signedBy(publisher, like.hash, like.signature)) throw new Error("not_signed_by_tickerz");
  if (like.report.kind !== "index") throw new Error(`not_an_index: ${like.report.kind}`);
  const r = like.report, wrong = (why: string) => { throw new Error(`question_cannot_settle: ${why}`); };
  if (!r.settleable) wrong(`the rule of ${r.ticker} does not let a market settle on it`);
  if (q.ticker !== r.ticker) wrong(`the number is ${r.ticker}, not ${q.ticker}`);
  if (q.ruleHash !== r.rule.hash) wrong(`the rule is ${r.rule.hash}, not ${q.ruleHash}`);
  if (q.decimals !== r.decimals) wrong(`the number has ${r.decimals} decimals, not ${q.decimals}`);
  // A rule can be newer than the period asked about, and a period whose number was corrected is decided or void already.
  if (q.periodStart < r.period_start) wrong(`the report is for a later period, ${r.period}: hand in one for this period or before it`);
  if (r.corrects && q.periodStart === r.period_start) wrong(`the number for ${r.period} was corrected already`);
  const [a, b] = [new Date(q.periodStart * 1000), new Date(r.period_start * 1000)];
  const grid = r.cadence === "month" ? a.getUTCDate() === b.getUTCDate() && (q.periodStart - r.period_start) % DAY === 0 : (q.periodStart - r.period_start) % { hour: HOUR, day: DAY, week: 7 * DAY }[r.cadence]! === 0;
  if (!grid) wrong(`no ${r.cadence} of this number starts at ${q.periodStart}`);
  const end = endOf(r.cadence, q.periodStart);
  if (q.periodEnd <= q.periodStart || q.periodEnd > end) wrong(`that ${r.cadence} ends at ${end}, not ${q.periodEnd}`);
  // A final number is signed after the time for disputes, so none can be here sooner.
  const soonest = end + (r.cadence === "hour" ? 2 * HOUR : DAY);
  if (q.deadline <= soonest) wrong(`no final number can be signed before ${soonest}, and the deadline is ${q.deadline}`);
  if (![q.periodStart, q.periodEnd, q.deadline, now].every(Number.isSafeInteger)) wrong("a time is not a whole number of seconds");
  if (q.deadline <= now) wrong(`its deadline, ${q.deadline}, is over`);
  if (q.deadline > end + 400 * DAY) wrong(`the deadline ${q.deadline} is more than 400 days after the period`);
}

/** Open the question on MetaDAO's conditional vault: outcome 0 is yes, 1 is no. Anyone can. The rest is as in `checkQuestion`. */
export function openMarket(q: Question, payer: string, like: Envelope, now?: number, publisher?: string): Ix {
  checkQuestion(q, like, now, publisher);
  return {
    program: VAULT,
    accounts: [at(marketAddress(q), true), at(payer, true, true), at(SYSTEM), at(VAULT_EVENTS), at(VAULT)],
    data: join(named("initialize_question"), questionId(q), base58Decode(RESOLVER, 32), int(2, 1)),
  };
}
/** Settle it from the number kept here. Anyone can. */
export function resolve(q: Question): Ix {
  return {
    program: PROGRAM,
    accounts: [at(periodAddress(q)), at(RESOLVER), at(marketAddress(q), true), at(VAULT_EVENTS), at(VAULT)],
    data: join(named("resolve"), questionFields(q)),
  };
}
