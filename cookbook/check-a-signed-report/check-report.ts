/*
 * Check one signed Tickerz report with nothing but node:crypto: rebuild its canonical JSON, hash it, and verify the
 * publisher's Ed25519 signature and the public recount's co-signature against the keys Tickerz lists in
 * https://tickerz.com/.well-known/tickerz-signer.json. Two requests, no key.
 *
 *   npx tsx cookbook/check-a-signed-report/check-report.ts LAYOFFS
 *   npx tsx cookbook/check-a-signed-report/check-report.ts JOBS 2026-10-01
 *
 * This checks the signatures only. To also count the period again from its source, run `npm run recount -- LAYOFFS`.
 */
import { createHash, createPublicKey, verify } from "node:crypto";

const SITE = "https://tickerz.com";
const UA = { "user-agent": "tickerz-open-cookbook/check-report" };

type Signed = { by: string; signature: string };
type Report = { ticker: string; period: string; value: string; decimals: number; unit: string; status: string; finalizes: string | null; published_at: string; publisher: string };
type Envelope = { report: Report; hash: string; signature: Signed; cosignatures: Signed[]; provisional_at?: string };
type SignerFile = { publisher: { address: string }; cosigners: { addresses: string[] } };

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
  const zeros = text.length - text.replace(/^1+/, "").length;
  return Uint8Array.from([...new Array<number>(zeros).fill(0), ...body]);
}

/** Ed25519 over ascii(prefix) followed by the 32 hash bytes, by a Solana address (the raw public key, base58). */
export function signatureValid(prefix: string, hashHex: string, sig: Signed): boolean {
  try {
    const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(base58Decode(sig.by))]);
    const key = createPublicKey({ key: spki, format: "der", type: "spki" });
    const message = Buffer.concat([Buffer.from(prefix, "ascii"), Buffer.from(hashHex, "hex")]);
    return verify(null, message, key, Buffer.from(base58Decode(sig.signature)));
  } catch {
    return false;
  }
}

/**
 * Whether the co-signatures are of this number. The recount signs the provisional report, and a final report only names
 * that one's hash. A final report is its provisional one with three fields changed, so write it again and compare.
 */
export function recountIsOf({ report: r, provisional_at }: Pick<Envelope, "report" | "provisional_at">): boolean {
  if (r.finalizes == null) return true;
  if (typeof provisional_at !== "string") return false;
  return createHash("sha256").update(canonicalJson({ ...r, status: "provisional", finalizes: null, published_at: provisional_at }), "utf8").digest("hex") === r.finalizes;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return (await res.json()) as T;
}

async function main() {
  const [tickerArg = "LAYOFFS", period] = process.argv.slice(2);
  const ticker = tickerArg.replace(/^\$/, "").toLowerCase();
  const signer = await getJson<SignerFile>(`${SITE}/.well-known/tickerz-signer.json`);
  const env = await getJson<Envelope>(`${SITE}/api/v1/indices/${ticker}/report${period ? `?period=${period}` : ""}`);
  const r = env.report;

  const hash = createHash("sha256").update(canonicalJson(r), "utf8").digest("hex");
  const hashOk = hash === env.hash;
  const byPublisher = env.signature.by === signer.publisher.address && r.publisher === signer.publisher.address;
  const signedOk = byPublisher && signatureValid("tickerz-report-v1:", env.hash, env.signature);
  // A co-signature is over the provisional report's hash, which a final report names in `finalizes`.
  const target = r.finalizes ?? env.hash;
  const cosigned = !recountIsOf(env) ? [] : env.cosignatures.filter((c) => signer.cosigners.addresses.includes(c.by) && signatureValid("tickerz-cosign-v1:", target, c));

  const shown = (Number(r.value) / 10 ** r.decimals).toLocaleString("en-US", { maximumFractionDigits: r.decimals });
  console.log(`$${r.ticker} ${r.period}, ${r.status}: ${shown} ${r.unit}`);
  console.log(`  hash       ${hashOk ? "matches" : "DOES NOT match"} sha256 of the canonical JSON (${hash.slice(0, 16)}...)`);
  console.log(`  publisher  ${signedOk ? "signature valid" : "signature NOT valid"} (${env.signature.by})`);
  console.log(`  recount    ${cosigned.length ? `co-signed by ${cosigned.map((c) => c.by).join(", ")}` : env.cosignatures.length && !recountIsOf(env) ? "the co-signature does not match this number, or the copy has no provisional_at to check it by" : "no valid co-signature yet"}`);
  process.exit(hashOk && signedOk ? 0 : 1);
}

if (process.argv[1]?.endsWith("check-report.ts")) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
