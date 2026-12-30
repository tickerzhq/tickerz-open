/**
 * Holds a receipt to one recount key you name: did that key sign this very number? Your own key, or one you agreed on
 * with someone (own-recount/README.md). Naming a key is a demand, so the answer is pass or fail and never skip.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { onFile } from "../evm/recounts";
import { FIRST_PUBLISHER, reportHash, type Signed } from "../oracle/src/lib/oracle/report";
import type { Check, Receipt } from "./receipt";
import { refused } from "./signature-log";

const WHOLE = /^-?\d{1,19}$/;
type File = Record<"ticker" | "period" | "publisher" | "signed" | "recounted", string | undefined>;

export function recountCheck(receipt: Receipt, key: string, dir: string): Check {
  const say = (status: "pass" | "fail", detail: string): Check => ({ id: "recount_key", status, detail });
  const no = (detail: string) => say("fail", detail);
  const by = (hash: string, s: Signed | undefined) => s?.by === key && refused({ kind: "recount", hash, by: key, signature: s.signature }, { publisher: [], recount: [key] }) === null;
  const read = (kind: string, hash: string): File | null => {
    const file = path.join(dir, key, kind, `${hash}.json`);
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as File) : null;
  };
  try {
    if (receipt.kind !== "print") return no("no recount signs a forecast or a dataset count");
    const env = receipt.proof.envelope, r = env.report, hash = reportHash(r);
    if (hash !== env.hash) return no("the report does not hash to its stated SHA-256");
    if (r.status === "corrected") return no("no recount signs a correction");
    // Only a final report stands for another one. Any other that names one in finalizes would borrow its signature.
    const final = r.status === "final", counted = final ? r.finalizes ?? hash : hash;
    if (final && (by(hash, env.final_cosignature) || onFile(dir, key, "finals", hash))) return say("pass", `${key} signed this final report`);
    const first = env.cosignatures.some((c) => by(counted, c)) || !!onFile(dir, key, "cosigns", counted);
    if (!final && first) return say("pass", `${key} signed this provisional report. It is not final`);
    const other = read("disputes", counted) ?? read("late", counted);
    if (other && WHOLE.test(other.recounted ?? "") && WHOLE.test(other.signed ?? "")) {
      const show = (v: string | undefined) => (Number(v) / 10 ** r.decimals).toLocaleString("en-US", { maximumFractionDigits: r.decimals });
      return no(`${key} counted ${show(other.recounted)}, and Tickerz signed ${show(other.signed)}`);
    }
    const finals = path.join(dir, key, "finals"), names = final && existsSync(finals) ? readdirSync(finals).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)) : [];
    const twin = names.find((h) => {
      const f = read("finals", h);
      return f?.ticker === r.ticker && f.period === r.period && (f.publisher ?? FIRST_PUBLISHER) === r.publisher && onFile(dir, key, "finals", h);
    });
    if (twin) return no(`${key} signed another final report for this period: ${twin}`);
    return no(first ? `${key} signed only the provisional report, not this final one` : `no signature by ${key} on this report`);
  } catch (e) {
    return no(e instanceof Error ? e.message : "the receipt or the recount files cannot be read");
  }
}
