/**
 * A recount key of your own beside Tickerz's: which key a command means, and that key's signatures on file. The folder is
 * the one npm run own-recount writes (../own-recount/README.md): DIR/KEY/finals/REPORT_HASH.json, one folder a key.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ed25519 } from "@noble/curves/ed25519.js";
import { base58, signs, type Signature } from "./carry";

/** The key of Tickerz's own public recount (../SECURITY.md). */
export const TICKERZ = "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3";
export const COSIGN = "tickerz-cosign-v1:";

/** The key --recount names. What was typed is never repeated: it can be a secret pasted in the wrong place. */
export function recountKey(name: string): string {
  if (name === "tickerz") return TICKERZ;
  try {
    // Some 32 bytes are no key at all, and for a few anyone can sign.
    if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(name)) {
      const point = ed25519.Point.fromBytes(base58(name, 32));
      if (point.isTorsionFree() && !point.is0()) return name;
    }
  } catch { /* not a key: said below */ }
  throw new Error("--recount takes tickerz, or a public key in base58");
}

/** `at`: UTC seconds, the time the file gives. It is the word of whoever wrote the file. */
export type OnFile = { signature: Signature; at: number };

/** This key's signature on the report with this hash, or null when there is no file. Nothing else the file says is believed. */
export function onFile(dir: string, key: string, kind: "cosigns" | "finals", hash: string): OnFile | null {
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  const file = path.join(dir, key, kind, `${hash}.json`);
  if (!existsSync(file)) return null;
  try {
    const f = JSON.parse(readFileSync(file, "utf8")) as { signature: string; at: string }, ms = Date.parse(f.at), signature = { by: key, signature: f.signature };
    if (ms >= 0 && new Date(ms).toISOString() === f.at && signs(key, COSIGN, hash, signature)) return { signature, at: Math.floor(ms / 1000) };
  } catch { /* said below */ }
  throw new Error(`${file}: not that key's signature on this report`);
}
