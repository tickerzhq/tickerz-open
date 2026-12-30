/** The contracts to test against, and reports of any shape (signing.ts makes and signs them). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { type Hex } from "viem";
import { chain } from "./chain";
import { keyPoint, type Envelope } from "../carry";
import { address, report, sha, type Fields } from "./signing";
export * from "./signing";

export const PUBLISHER = "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE", RECOUNT = "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3";
export const read = (f: string) => JSON.parse(readFileSync(new URL(`fixtures/${f}`, import.meta.url), "utf8"));
export const jobs = read("jobs-2026-11-01.json") as { final: Envelope; provisional: Envelope };
export const L = 2n ** 252n + 27742317777372353535851937790883648493n;

export async function contracts(publisher: string, recount: string) {
  const c = await chain(), a = keyPoint(publisher), b = keyPoint(recount);
  const keys = await c.deploy("TickerzKeys", [a.key, a.x, b.key, b.x]);
  const numbers = await c.deploy("TickerzNumbers", [keys.address, publisher]);
  return { ...c, keys, numbers };
}
export const testing = () => contracts(address(1), address(2));
export const fails = (p: Promise<unknown>, name: string) => assert.rejects(p, (e: Error) => { assert.equal(e.message, name); return true; });

export function random(r: () => number): Fields {
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!, h = () => sha(Buffer.from(String(r()))).toString("hex");
  const status = pick(["provisional", "final", "corrected"] as const);
  // Inside the sources any text can stand. Outside them, none that JSON has to escape.
  const words = ["jobs", "percent", "a \"quoted\" unit", "back\\slash", "],\"status\":\"final", "~ {}", "", "x\n"], units = ["jobs", "percent", "],'status':'final", "~ {}", ""];
  return report({
    agreement: pick(["official", "record", "two_providers"]), cadence: pick(["hour", "day", "week", "month"]), decimals: Math.floor(r() * 13), status,
    corrects: status === "corrected" ? h() : null, finalizes: status === "final" ? h() : null, period: pick(["2026-11-01", "2026-11-01T05"]), period_start: Math.floor(r() * 4e9),
    published_at: new Date(Math.floor(r() * 4e12)).toISOString(), rule: { hash: h(), version: Math.floor(r() * 1e6) }, settleable: r() < 0.5, ticker: pick(["AB", "A.B9", "ABCDEFGHIJKLMNOPQRST"]), unit: pick(units),
    value: pick(["0", "1", "-1", "9223372036854775807", "-9223372036854775808", String(Math.floor((r() - 0.5) * 1e15))]).replace(/^-0$/, "0"),
    sources: Array.from({ length: 1 + Math.floor(r() * 3) }, () => ({ provider: pick(words), value: "1", fetched_at: "", snapshot_sha256: h(), ...(r() < 0.3 ? { parts: { rows: [["status", pick(words)], [["a"]]], sha256: h() } } : {}) })),
  });
}
