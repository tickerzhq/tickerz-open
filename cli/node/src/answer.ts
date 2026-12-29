/**
 * Signed answers. tickerz.com signs most open JSON answers to a GET (RFC 9421, Ed25519) over two of the answer's own
 * headers: Content-Location, the address it is for, and Unencoded-Digest, the SHA-256 of its body. Whoever holds a copy
 * can check that Tickerz sent it and that nothing changed. It does not say that a number is right.
 *
 * Web Crypto only, no dependency: Node 18 or later and current browsers.
 */

/** Where the public key is. Fetch it from here, or keep the one you fetched: a key that came with a copy proves nothing. */
export const ANSWER_KEYS_URL = "https://tickerz.com/.well-known/http-message-signatures-directory";
export const ANSWER_HEADERS = ["content-location", "unencoded-digest", "signature-input", "signature"] as const;

export type AnswerKey = { kid: string; x: string };
/** A copy to keep: plain JSON, checked later with checkAnswer and a key you trust. */
export type SavedAnswer = { url: string; body: string; headers: Record<string, string> };
export type AnswerFault = "unsigned" | "other_address" | "altered" | "unknown_key" | "bad_signature";
export type AnswerCheck = { ok: true; address: string; signedAt: string; key: AnswerKey } | { ok: false; reason: AnswerFault };

const WORDS: Record<AnswerFault, string> = {
  unsigned: "the answer carries no Tickerz signature",
  other_address: "the signature is for another address",
  altered: "the body is not the one that was signed",
  unknown_key: "the signature names a key that is not in the list",
  bad_signature: "the signature does not match",
};

/** An answer that did not pass its check. reason says why. */
export class AnswerCheckError extends Error {
  constructor(readonly operation: string, readonly reason: AnswerFault) {
    super(`${operation}: ${WORDS[reason]}`);
    this.name = "AnswerCheckError";
  }
}

const INPUT = /(?:^|,\s*)tickerz=(\("content-location" "unencoded-digest"\);created=(\d{1,12});keyid="([\w-]+)";alg="ed25519";tag="tickerz-answer")(?=\s*(?:,|$))/;
const SIGNATURE = /(?:^|,\s*)tickerz=:([A-Za-z0-9+/]{86}==):(?=\s*(?:,|$))/;

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** The parts of an address that say which answer it is. A version alias and the spelling of an escape do not. */
function parts(address: string): string | null {
  try {
    const u = new URL(address);
    const path = u.pathname.replace(/^\/api\/v1(?=\/|$)/, "/api");
    if (!path.startsWith("/api/")) return null;
    return JSON.stringify([path.split("/").map((s) => decodeURIComponent(s)), [...u.searchParams]]);
  } catch {
    return null;
  }
}

/** Web Crypto: a global in browsers and in Node 20, only inside node:crypto in Node 18. Bundlers leave the import alone. */
async function webCrypto(): Promise<SubtleCrypto> {
  if (globalThis.crypto?.subtle) return globalThis.crypto.subtle;
  if (typeof process !== "undefined" && process.versions?.node) {
    const name = "node:crypto";
    const node = (await import(/* webpackIgnore: true */ /* @vite-ignore */ name)) as { webcrypto: { subtle: SubtleCrypto } };
    return node.webcrypto.subtle;
  }
  throw new Error("tickerz: checking an answer needs Web Crypto, which a browser has only on a page served over https");
}

/** Checks a copy against keys you trust. No request is made. */
export async function checkAnswer(saved: SavedAnswer, keys: readonly AnswerKey[]): Promise<AnswerCheck> {
  const subtle = await webCrypto();
  const h = new Map(Object.entries(saved.headers).map(([k, v]) => [k.toLowerCase(), v]));
  const address = h.get("content-location"), digest = h.get("unencoded-digest");
  const [, params, created, kid] = INPUT.exec(h.get("signature-input") ?? "") ?? [];
  const signature = SIGNATURE.exec(h.get("signature") ?? "")?.[1];
  if (!address || !digest || !params || !created || !signature) return { ok: false, reason: "unsigned" };

  const asked = parts(saved.url);
  if (!address.startsWith("https://tickerz.com/api/") || asked === null || asked !== parts(address)) return { ok: false, reason: "other_address" };

  const utf8 = new TextEncoder();
  const hash = new Uint8Array(await subtle.digest("SHA-256", utf8.encode(saved.body)));
  if (digest !== `sha-256=:${btoa(String.fromCharCode(...hash))}:`) return { ok: false, reason: "altered" };

  const key = keys.find((k) => k.kid === kid);
  if (!key) return { ok: false, reason: "unknown_key" };
  const base = `"content-location": ${address}\n"unencoded-digest": ${digest}\n"@signature-params": ${params}`;
  const pub = await subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", x: key.x }, { name: "Ed25519" }, false, ["verify"]);
  if (!(await subtle.verify({ name: "Ed25519" }, pub, bytes(signature), utf8.encode(base)))) return { ok: false, reason: "bad_signature" };
  return { ok: true, address, signedAt: new Date(Number(created) * 1000).toISOString(), key: { kid: key.kid, x: key.x } };
}
