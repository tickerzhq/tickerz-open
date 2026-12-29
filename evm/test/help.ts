/** Test keys, and reports of any shape signed with them. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { ed25519 } from "@noble/curves/ed25519.js";
import { type Hex } from "viem";
import { chain } from "./chain";
import { canonical, hex, keyPoint, type Envelope, type Signature } from "../carry";

export const PUBLISHER = "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE", RECOUNT = "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3";
export const read = (f: string) => JSON.parse(readFileSync(new URL(`fixtures/${f}`, import.meta.url), "utf8"));
export const jobs = read("jobs-2026-11-01.json") as { final: Envelope; provisional: Envelope };
export const L = 2n ** 252n + 27742317777372353535851937790883648493n;

// --- test keys and reports, made here so every shape can be signed ---
export const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export const to58 = (b: Uint8Array) => { let n = BigInt(hex(b)), s = ""; while (n) { s = ALPHABET[Number(n % 58n)] + s; n /= 58n; } return s; };
export const secret = (i: number) => createHash("sha256").update(`tickerz evm test key ${i}`).digest();
export const address = (i: number) => to58(ed25519.getPublicKey(secret(i)));
export const sha = (b: Uint8Array) => createHash("sha256").update(b).digest();
export const sign = (i: number, prefix: string, hash: string): Signature => ({ by: address(i), signature: to58(ed25519.sign(Buffer.concat([Buffer.from(prefix), Buffer.from(hash, "hex")]), secret(i))) });
export const RULE = "ab".repeat(32);
export type Fields = Record<string, unknown>;
export const report = (o: Fields = {}): Fields => ({
  agreement: "official", cadence: "month", corrects: null, decimals: 0, finalizes: null, kind: "index", period: "2026-11-01", period_start: 1793491200,
  published_at: "2026-12-04T15:10:12.246Z", publisher: address(1), rule: { hash: RULE, version: 1 }, schema: "tickerz-report/1", settleable: true,
  sources: [{ fetched_at: "2026-12-04T15:10:12.246Z", provider: "x", snapshot_sha256: "cd".repeat(32), value: "5" }], status: "provisional", ticker: "TEST", unit: "things", value: "5", ...o,
});
export const seal = (r: Fields, key = 1): Envelope => {
  const hash = sha(Buffer.from(canonical(r))).toString("hex");
  return { report: r, hash, signature: sign(key, "tickerz-report-v1:", hash), cosignatures: [sign(2, "tickerz-cosign-v1:", hash)] };
};
export const finalOf = (p: Envelope, o: Fields = {}): Envelope => ({ ...seal({ ...p.report, status: "final", finalizes: p.hash, published_at: "2026-12-05T15:10:12.000Z", ...o }), cosignatures: p.cosignatures });

export async function contracts(publisher: string, recount: string) {
  const c = await chain(), a = keyPoint(publisher), b = keyPoint(recount);
  const keys = await c.deploy("TickerzKeys", [a.key, a.x, b.key, b.x]);
  const numbers = await c.deploy("TickerzNumbers", [keys.address, publisher]);
  return { ...c, keys, numbers };
}
export const testing = () => contracts(address(1), address(2));
export const fails = (p: Promise<unknown>, name: string) => assert.rejects(p, (e: Error) => { assert.equal(e.message, name); return true; });

// A small seeded generator, so a failure repeats.
export const rng = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
export function random(r: () => number): Fields {
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!, h = () => sha(Buffer.from(String(r()))).toString("hex");
  const status = pick(["provisional", "final", "corrected"] as const);
  const words = ["jobs", "percent", "a \"quoted\" unit", "back\\slash", "],\"status\":\"final", "é 日本", "", "x\n"];
  return report({
    agreement: pick(["official", "record", "two_providers"]), cadence: pick(["hour", "day", "week", "month"]), decimals: Math.floor(r() * 13), status,
    corrects: status === "corrected" ? h() : null, finalizes: status === "final" ? h() : null, period: pick(["2026-11-01", "2026-11-01T05"]), period_start: Math.floor(r() * 4e9),
    published_at: new Date(Math.floor(r() * 4e12)).toISOString(), rule: { hash: h(), version: Math.floor(r() * 1e6) }, settleable: r() < 0.5, ticker: pick(["AB", "A.B9", "ABCDEFGHIJKLMNOPQRST"]), unit: pick(words),
    value: pick(["0", "1", "-1", "9223372036854775807", "-9223372036854775808", String(Math.floor((r() - 0.5) * 1e15))]).replace(/^-0$/, "0"),
    sources: Array.from({ length: 1 + Math.floor(r() * 3) }, () => ({ provider: pick(words), value: "1", fetched_at: "", snapshot_sha256: h(), ...(r() < 0.3 ? { parts: { rows: [["status", pick(words)], [["a"]]], sha256: h() } } : {}) })),
  });
}
