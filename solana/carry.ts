/**
 * Turns a Tickerz signed report into the instructions that keep its number on Solana. No key and no network: put the
 * instructions in a transaction with any library, in the order given and first in it.
 */
import { createHash } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";

export type Signature = { by: string; signature: string };
export type Report = {
  agreement: string; cadence: string; corrects: string | null; decimals: number; finalizes: string | null; kind: string; period: string;
  period_start: number; published_at: string; publisher: string; rule: { hash: string; version: number }; schema: string; settleable: boolean;
  sources: unknown[]; status: string; ticker: string; unit: string; value: string;
};
export type Envelope = { report: Report; hash: string; signature: Signature; cosignatures: Signature[] };
export type Account = { address: string; writable: boolean; signer: boolean };
export type Ix = { program: string; accounts: Account[]; data: Uint8Array };

/** The program's address. It is not on mainnet yet: this one is for tests. */
export const PROGRAM = "HuoQcPiqEjRaAUKMrWufGKV8oCtNPzZJ51tvEAU9nWsA";
export const PUBLISHER = "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE";
export const RECOUNT = "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3";
export const VAULT = "VLTX1ishMBbcX3rdBWGssxawAo1Q2X2qxYFYqiGodVg";
const VAULT_EVENTS = "63vUM8JABqSBRiyxzaKF2mwe1m63DuYKB8EUsbukf3Vg";
const ED25519 = "Ed25519SigVerify111111111111111111111111111";
const INSTRUCTIONS = "Sysvar1nstructions1111111111111111111111111";
const SYSTEM = "11111111111111111111111111111111";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58Decode(text: string, length: number): Uint8Array {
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
const int = (n: number | bigint, bytes: number): Uint8Array => {
  const v = BigInt.asUintN(bytes * 8, BigInt(n));
  return Uint8Array.from({ length: bytes }, (_, i) => Number((v >> BigInt(8 * i)) & 255n));
};
const sized = (b: Uint8Array) => Uint8Array.from([...int(b.length, 4), ...b]);
const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
const hash32 = (hex: string | null) => (hex ? new Uint8Array(Buffer.from(hex, "hex")) : new Uint8Array(32));

/** Keys sorted at every depth, no whitespace: the text whose sha256 is signed. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

/** The address a program derives from seeds, and the last seed that takes it off the curve. */
export function derive(seeds: Uint8Array[], program: string): string {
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
  return join(
    sized(utf8(r.ticker)), hash32(r.rule.hash), int(r.rule.version, 4), int(r.period_start, 8), sized(utf8(r.period)), int(BigInt(r.value), 8), int(r.decimals, 1),
    sized(utf8(r.unit)), int(STATUS.indexOf(r.status), 1), hash32(r.corrects ?? r.finalizes), int(CADENCE.indexOf(r.cadence), 1), int(r.settleable ? 1 : 0, 1),
    int(Date.parse(r.published_at), 8), sized(utf8(r.agreement)), sized(utf8(r.sources.map(canonical).join(","))),
  );
}

const named = (name: string) => sha256(utf8(`global:${name}`)).slice(0, 8);
/** An instruction to the Ed25519 program: check one signature on a report's hash. Each key signs its own label first. */
export function signatureIx(s: Signature, hash: string, label = s.by === RECOUNT ? "tickerz-cosign-v1:" : "tickerz-report-v1:"): Ix {
  const header = [1, 0, ...int(48, 2), 255, 255, ...int(16, 2), 255, 255, ...int(112, 2), ...int(50, 2), 255, 255];
  return { program: ED25519, accounts: [], data: join(Uint8Array.from(header), base58Decode(s.by, 32), base58Decode(s.signature, 64), utf8(label), hash32(hash)) };
}
const at = (address: string, writable = false, signer = false): Account => ({ address, writable, signer });
const keyOf = (r: Report) => ({ ticker: r.ticker, ruleHash: r.rule.hash, periodStart: r.period_start });
const check = (e: Envelope) => {
  if (Buffer.from(sha256(utf8(canonical(e.report)))).toString("hex") !== e.hash) throw new Error("hash_mismatch");
};

/** Keep a signed number. `payer` pays the rent. @param first the place of the first of these in the transaction */
export function carry(e: Envelope, payer: string, first = 0): Ix[] {
  check(e);
  return [signatureIx(e.signature, e.hash), {
    program: PROGRAM,
    accounts: [at(payer, true, true), at(periodAddress(keyOf(e.report)), true), at(newestAddress(keyOf(e.report)), true), at(INSTRUCTIONS), at(SYSTEM)],
    data: join(named("carry"), fields(e.report), int(first, 1)),
  }];
}

/** Show the recount's signature for a final number already kept. @param provisional the report the recount signed */
export function recount(provisional: Envelope, first = 0): Ix[] {
  check(provisional);
  const by = provisional.cosignatures.find((c) => c.by === RECOUNT);
  if (!by) throw new Error("no_recount");
  return [signatureIx(by, provisional.hash), {
    program: PROGRAM,
    accounts: [at(periodAddress(keyOf(provisional.report)), true), at(newestAddress(keyOf(provisional.report)), true), at(INSTRUCTIONS)],
    data: join(named("recount"), fields(provisional.report), int(first, 1)),
  }];
}

/** Yes when the number is above `above` / 10^decimals. Times are UTC seconds. */
export type Question = Key & { periodStart: number; periodEnd: number; above: bigint; decimals: number; deadline: number };
const questionFields = (q: Question) =>
  join(sized(utf8(q.ticker)), hash32(q.ruleHash), int(q.periodStart, 8), int(q.periodEnd, 8), int(q.above, 8), int(q.decimals, 1), int(q.deadline, 8));
export const questionId = (q: Question): Uint8Array => sha256(utf8("tickerz-question/1"), questionFields(q));
/** The market's own address on the vault. */
export const marketAddress = (q: Question): string => derive([utf8("question"), questionId(q), base58Decode(RESOLVER, 32), int(2, 1)], VAULT);

/** Open the question on MetaDAO's conditional vault: outcome 0 is yes, 1 is no. Anyone can. */
export function openMarket(q: Question, payer: string): Ix {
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
