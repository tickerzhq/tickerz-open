/**
 * Checks one factory reading end to end, trusting nothing Tickerz says about it. Deliberately self-contained: it
 * imports only the standard Web Crypto SHA-256 and a public FIPS 204 library (@noble/post-quantum), and re-implements the canonical JSON,
 * the Merkle fold, the extraction rule and the OpenTimestamps header here, so it does not share code with the writer
 * it checks. scripts/verify-factory-reading.mts runs it against the public API; factoryReadingProof.test.ts pins it.
 *
 * Links, in the order the value travels:
 *   source_bytes  the publisher's response hashes to the sha256 the signed leaf names
 *   source_url    that response came from the dataset the leaf names (host and resource)
 *   extract       the extraction rule reads the leaf's value for the leaf's day out of those bytes
 *   rule          the rule sentence hashes to the signed rule_sha256
 *   leaf_in_close the leaf is the one inside the signed bytes, and the root served is the root signed
 *   leaf_in_root  the leaf folds into that root by its inclusion proof
 *   digest        the signed bytes hash to the digest that was stamped
 *   signature     ML-DSA-65 over the signed bytes, factory close context, by the pinned company key
 *   stamp         the OpenTimestamps proof commits to that digest
 *   bitcoin       never checked here (pending or skip): the block anchor needs an OpenTimestamps client and block headers
 */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

/** sha256 of the company ML-DSA-65 public key, as published on /signed and /methodology. Pass another with --key. */
export const PINNED_COMPANY_KEY = "c215a5f13466db6c07e299bad094ddff023ec57f63da21133fc8965deeae920a";
const CONTEXT = "tickerz-factory-close-v1";
const EXTRACT = "socrata-daily-count/1";
const EXTRACT_LAYER = "arcgis-daily-count/1";
const OTS_MAGIC = "004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294";

export type Status = "pass" | "fail" | "skip" | "pending";
export type Check = { link: string; status: Status; detail: string };

type Sig = { alg: string; context: string; message_sha256: string; public_key: string; public_key_sha256: string; signature: string };
type Leaf = {
  id: string; code: string | null; domain: string; resource: string; period: string; value: number; rule_sha256: string;
  rule?: string; recount: string; no_calls: boolean; rights: string | null;
  source?: { url: string; fetched_at: string; sha256: string; extract: string } | null;
};
/** What /api/crawler/close?series= serves (the fields this check reads). */
export type ServedProof = {
  schema: string; day: string; series_root: string; digest_sha256: string; canonical: string; pq: Sig | null;
  opentimestamps: string | null; bitcoin_height: number | null; leaf: Leaf; proof: { sibling: string; side: "left" | "right" }[];
};

// Web Crypto and plain byte helpers, so the same check runs in Node (the script) and in a browser (/crawler/{key}/check).
const enc = new TextEncoder();
const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const fromHex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
const sha256 = async (b: string | Uint8Array) =>
  toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", typeof b === "string" ? enc.encode(b) : new Uint8Array(b))));
/** Bytes as UTF-8 text exactly (a leading byte order mark is kept, as the writer keeps it). */
const utf8 = (b: Uint8Array) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(b);

function canonical(v: unknown): string {
  if (v === null) return "null";
  if (typeof v === "string" || typeof v === "boolean") return JSON.stringify(v);
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v)) throw new Error("not an integer");
    return String(v);
  }
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  throw new Error("not JSON");
}

/** The extraction rule socrata-daily-count/1, written again from its sentence. */
export function extractCount(body: string, day: string): number | null {
  let rows: unknown;
  try {
    rows = JSON.parse(body);
  } catch {
    return null;
  }
  if (!Array.isArray(rows)) return null;
  const hit = rows.filter((r) => typeof r?.d === "string" && r.d.slice(0, 10) === day);
  if (hit.length !== 1) return null;
  const n = hit[0].n;
  const v = typeof n === "string" && /^\d+$/.test(n) ? Number(n) : n;
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
}

/** The extraction rule arcgis-daily-count/1, written again from its sentence. */
export function extractLayerCount(body: string, day: string): number | null {
  let features: unknown;
  try {
    features = JSON.parse(body)?.features;
  } catch {
    return null;
  }
  if (!Array.isArray(features)) return null;
  const hits = features.flatMap((f) => {
    const a: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(f?.attributes ?? {})) a[k.toLowerCase().replace(/_/g, "")] = v;
    const date = [a.expr1, a.expr2, a.expr3].map((x, i) => String(x).padStart(i ? 2 : 4, "0")).join("-");
    return date === day ? [a.n] : [];
  });
  const n = hits.length === 1 ? hits[0] : null;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** The file digest an OpenTimestamps proof commits to: magic, version 1, sha256 op, 32 bytes. */
export function otsDigest(b64: string): string | null {
  let b: Uint8Array;
  try {
    b = fromB64(b64);
  } catch {
    return null;
  }
  const m = fromHex(OTS_MAGIC);
  if (b.length < m.length + 34 || m.some((x, i) => b[i] !== x) || b[m.length] !== 1 || b[m.length + 1] !== 0x08) return null;
  return toHex(b.subarray(m.length + 2, m.length + 34));
}

/**
 * Every link for one served proof and the source bytes it names (null when they could not be fetched). `ok` is true
 * when no link fails; `complete` when every link except the Bitcoin anchor passed (that one is checked with an
 * OpenTimestamps client, not here).
 */
export async function verifyReading(p: ServedProof, sourceBytes: Uint8Array | null, opts: { pinnedKey?: string } = {}) {
  const checks: Check[] = [];
  const add = (link: string, ok: boolean | Status, pass: string, fail: string) => {
    const status: Status = typeof ok === "string" ? ok : ok ? "pass" : "fail";
    checks.push({ link, status, detail: status === "pass" ? pass : fail });
  };
  const leaf = p.leaf;
  const src = leaf.source ?? null;

  if (!src) {
    const why = leaf.source === undefined ? "this close is version 1: its leaves name no source bytes" : "the signed leaf names no source bytes for this day";
    for (const link of ["source_bytes", "source_url", "extract"]) add(link, "skip", "", why);
  } else {
    const got = sourceBytes ? await sha256(sourceBytes) : null;
    add("source_bytes", got === src.sha256, `hashes to ${src.sha256}`, got ? `the bytes hash to ${got}, not the signed ${src.sha256}` : "the source bytes could not be fetched");
    let u: URL | null = null;
    try {
      u = new URL(src.url);
    } catch {
      u = null;
    }
    // The GET counts the same column the signed recount query counts by.
    const field = /[?&]\$?where=([a-z_][a-z0-9_]*) >= /i.exec(leaf.recount)?.[1];
    // An ArcGIS layer's id is its address, so its counts and its recount must both be read there. A Socrata id is domain/dataset.
    const layer = /\/(?:FeatureServer|MapServer)\/\d+$/i.test(leaf.id);
    const from = layer
      ? !!u && `${u.hostname}${u.pathname}` === `${leaf.id}/query` && leaf.recount.startsWith(`GET https://${leaf.id}/query?`) &&
        u.searchParams.get("groupByFieldsForStatistics") === `EXTRACT(YEAR FROM ${field}),EXTRACT(MONTH FROM ${field}),EXTRACT(DAY FROM ${field})`
      : !!u && u.hostname === leaf.domain && u.pathname === `/resource/${leaf.resource}.json` &&
        u.searchParams.get("$select") === `date_trunc_ymd(${field}) as d, count(*) as n`;
    add("source_url", from && !!field && u?.protocol === "https:",
      `read from ${layer ? leaf.id : `${leaf.domain}, dataset ${leaf.resource}`}, counted by ${field}, at ${src.fetched_at}`, "the source address is not the leaf's dataset and column");
    const extract = layer ? EXTRACT_LAYER : EXTRACT;
    const value = got === src.sha256 && src.extract === extract ? (layer ? extractLayerCount : extractCount)(utf8(sourceBytes!), leaf.period) : null;
    add("extract", value === leaf.value, `${extract} reads ${leaf.value} for ${leaf.period} out of the bytes`,
      src.extract !== extract ? `unknown extraction rule ${src.extract}` : `the bytes give ${value ?? "no count"} for ${leaf.period}, not ${leaf.value}`);
  }

  add("rule", leaf.rule === undefined ? "skip" : (await sha256(leaf.rule)) === leaf.rule_sha256, "the rule sentence hashes to the signed rule_sha256",
    leaf.rule === undefined ? "this close is version 1: the leaf carries only the rule's hash" : "the rule sentence does not hash to rule_sha256");

  let doc: { series?: Leaf[]; series_root?: string } = {};
  try {
    doc = JSON.parse(p.canonical);
  } catch {
    doc = {};
  }
  const inside = Array.isArray(doc.series) ? doc.series.find((l) => l?.id === leaf.id) : undefined;
  let same = false;
  try {
    same = !!inside && canonical(inside) === canonical(leaf) && doc.series_root === p.series_root;
  } catch {
    same = false;
  }
  add("leaf_in_close", same, "the reading and root are the ones inside the signed bytes", "the leaf or root served differs from the signed bytes");

  let h: string;
  try {
    h = await sha256(canonical(leaf));
    for (const s of p.proof) h = s.side === "right" ? await sha256(h + s.sibling) : await sha256(s.sibling + h);
  } catch {
    h = "";
  }
  add("leaf_in_root", h === p.series_root, `the reading folds into ${p.series_root} in ${p.proof.length} steps`, "the inclusion proof does not reach the root");

  const digest = await sha256(p.canonical);
  add("digest", digest === p.digest_sha256, `the signed bytes hash to ${digest}`, "the signed bytes do not hash to the digest served");

  const pin = (opts.pinnedKey ?? PINNED_COMPANY_KEY).toLowerCase();
  let sigOk = false;
  const s = p.pq;
  if (s && /^[0-9a-f]{64}$/.test(pin)) {
    try {
      const pub = fromB64(s.public_key);
      const msg = enc.encode(p.canonical);
      sigOk = s.alg === "ML-DSA-65" && s.context === CONTEXT && (await sha256(pub)) === pin && (await sha256(msg)) === digest &&
        ml_dsa65.verify(fromB64(s.signature), msg, pub, { context: enc.encode(CONTEXT) });
    } catch {
      sigOk = false;
    }
  }
  add("signature", sigOk, `ML-DSA-65 by key ${pin.slice(0, 12)}, context ${CONTEXT}`, s ? "the signature does not check by the pinned key" : "the close carries no signature");

  const committed = p.opentimestamps ? otsDigest(p.opentimestamps) : null;
  if (!p.opentimestamps) add("stamp", "pending", "", "not stamped yet");
  else add("stamp", committed === digest, "the OpenTimestamps proof commits to the digest", "the OpenTimestamps proof commits to another digest");
  // This check reads the proof's header only, not its path to a block: the Bitcoin anchor is never reported as checked here.
  add("bitcoin", p.bitcoin_height == null ? "pending" : "skip", "",
    p.bitcoin_height == null ? "no Bitcoin block confirms the stamp yet" : `Tickerz reports Bitcoin block ${p.bitcoin_height}; not checked here: run an OpenTimestamps client (ots verify) on the proof`);

  return { ok: checks.every((c) => c.status !== "fail"), complete: checks.every((c) => c.status === "pass" || c.link === "bitcoin"), checks };
}
