/*
 * Check one Tickerz signed report (its Number Receipt) before a market uses it. Pure TypeScript with @noble/curves
 * and @noble/hashes, because a CRE workflow runs as WASM under QuickJS, where node:crypto does not exist.
 *
 * What it checks, in order:
 *   1. sha256(canonical JSON of report) equals `hash`.
 *   2. `signature` is the pinned publisher key's Ed25519 signature over ascii("tickerz-report-v1:") + 32 hash bytes.
 *   3. When required, a pinned recount key co-signed ascii("tickerz-cosign-v1:") + the provisional report's hash
 *      (`finalizes` on a final report, the report's own hash otherwise), and that report is this number: a final report is
 *      its provisional one with three fields changed, so it is written again with the envelope's `provisional_at`.
 *   4. The report is the one the market asked for: ticker, period, rule hash, status final, settleable true.
 *
 * The keys are pinned in the workflow config, not read from tickerz.com, so a changed server cannot change the
 * answer. The same rules are in https://tickerz.com/.well-known/tickerz-signer.json and cookbook/check-a-signed-report.
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

export type Signed = { by: string; signature: string };
export type Report = {
  ticker: string;
  period: string;
  value: string;
  decimals: number;
  unit: string;
  status: string;
  settleable?: boolean;
  finalizes: string | null;
  publisher: string;
  rule?: { hash: string; version: number };
  [k: string]: unknown;
};
export type Envelope = { report: Report; hash: string; signature: Signed; cosignatures?: Signed[]; provisional_at?: string };

/** What a market pins before it opens. */
export type Expect = {
  ticker: string;
  period: string;
  ruleHash: string;
  publisher: string;
  cosigners: string[];
  requireCosign: boolean;
};

/** What every node returns. Strings only, so consensus compares them byte for byte. */
export type Reading = {
  ticker: string;
  period: string;
  value: string;
  decimals: string;
  unit: string;
  ruleHash: string;
  reportHash: string;
  publisher: string;
  cosigner: string;
};

/** Keys sorted at every depth, no whitespace, integers only: the rule in tickerz-signer.json. */
export function canonicalJson(v: unknown): string {
  if (v === null) return "null";
  if (typeof v === "string" || typeof v === "boolean") return JSON.stringify(v);
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v)) throw new Error("not an integer");
    return String(v);
  }
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  throw new Error(`cannot write ${typeof v}`);
}

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58Decode(text: string): Uint8Array {
  let n = 0n;
  for (const c of text) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new Error("not base58");
    n = n * 58n + BigInt(i);
  }
  const body: number[] = [];
  for (; n > 0n; n >>= 8n) body.unshift(Number(n & 0xffn));
  let zeros = 0;
  while (zeros < text.length && text[zeros] === "1") zeros++;
  return Uint8Array.from([...new Array<number>(zeros).fill(0), ...body]);
}

/** Ed25519 over ascii(prefix) followed by the 32 hash bytes, by a Solana address (the raw public key, base58). */
export function signatureValid(prefix: string, hashHex: string, sig: Signed): boolean {
  try {
    if (!/^[0-9a-f]{64}$/.test(hashHex)) return false;
    const key = base58Decode(sig.by);
    const s = base58Decode(sig.signature);
    if (key.length !== 32 || s.length !== 64) return false;
    const prefixBytes = utf8ToBytes(prefix);
    const hashBytes = hexToBytes(hashHex);
    const message = new Uint8Array(prefixBytes.length + hashBytes.length);
    message.set(prefixBytes, 0);
    message.set(hashBytes, prefixBytes.length);
    return ed25519.verify(s, message, key);
  } catch {
    return false;
  }
}

/** Check an envelope against what the market pinned. Throws with the first reason it fails; returns the reading. */
export function checkReceipt(env: Envelope, want: Expect): Reading {
  const r = env.report;
  if (!r || typeof r !== "object") throw new Error("no report in the response");
  const hash = bytesToHex(sha256(utf8ToBytes(canonicalJson(r))));
  if (hash !== env.hash) throw new Error(`hash mismatch: computed ${hash}, envelope says ${env.hash}`);
  if (env.signature?.by !== want.publisher || r.publisher !== want.publisher) {
    throw new Error(`signed by ${env.signature?.by}, not the pinned publisher ${want.publisher}`);
  }
  if (!signatureValid("tickerz-report-v1:", env.hash, env.signature)) throw new Error("publisher signature not valid");

  const target = r.finalizes ?? env.hash;
  // The name in `finalizes` alone proves nothing: whoever holds the publisher's key could name a hash the recount signed for another number.
  const tied = r.finalizes == null || (typeof env.provisional_at === "string" && r.finalizes ===
    bytesToHex(sha256(utf8ToBytes(canonicalJson({ ...r, status: "provisional", finalizes: null, published_at: env.provisional_at })))));
  if (want.requireCosign && !tied) throw new Error("the co-signature is not shown to be of this number");
  const cosign = !tied ? undefined : (env.cosignatures ?? []).find((c) => want.cosigners.includes(c.by) && signatureValid("tickerz-cosign-v1:", target, c));
  if (want.requireCosign && !cosign) throw new Error("no valid co-signature by a pinned recount key");

  if (r.ticker !== want.ticker.replace(/^\$/, "").toUpperCase()) throw new Error(`ticker ${r.ticker}, market wants ${want.ticker}`);
  if (r.period !== want.period) throw new Error(`period ${r.period}, market wants ${want.period}`);
  if (r.rule?.hash !== want.ruleHash) throw new Error(`rule hash ${r.rule?.hash}, market pinned ${want.ruleHash}`);
  if (r.status !== "final") throw new Error(`status ${r.status}, not final`);
  if (r.settleable !== true) throw new Error("report is not settleable");
  if (!/^-?\d+$/.test(r.value)) throw new Error(`value ${r.value} is not a scaled integer`);

  return {
    ticker: r.ticker,
    period: r.period,
    value: r.value,
    decimals: String(r.decimals),
    unit: r.unit,
    ruleHash: r.rule.hash,
    reportHash: env.hash,
    publisher: env.signature.by,
    cosigner: cosign?.by ?? "",
  };
}
