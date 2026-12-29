/**
 * The source's own answers, kept. A signed report carries the hash of the bytes its number was read from
 * (SourceRead.snapshot_sha256). Until Dec 29 2026 the bytes were thrown away, so a past read could be checked only by
 * asking the source again, which may have changed its file (Gap 9, docs/governance/iosco-statement.md). Now the answers
 * are kept beside the report, and anyone can count the number again from them with no network.
 *
 *   record   a fetch that keeps every answer it passes on (`recorder`), wrapped around the read the Oracle signs from
 *   replay   the same reader run again on the kept answers (`replayFetch`); a request that was not kept fails it
 *   keep     a file is stored only after its own replay gave the signed value and the signed hash (`evidenceFile`)
 *
 * The file is one gzip: a line of JSON (EvidenceHead), then the answers' bytes one after another. Its address holds the
 * hash the report signed, so nothing new needs signing. The head's addresses and times are Tickerz's own account; what
 * the signature covers is the bytes, and replay is what ties them to the number.
 *
 * Which readers keep their answers, and why the others do not: evidencePolicy.ts. Where the files live: evidenceStore.ts.
 */
import { gunzipSync, gzipSync } from "node:zlib";
import type { IndexDef } from "../indices/registry";
import { blsValue, readBlsFlatFile, readBlsMany, readDolClaims, readPeriod, snapshotHash } from "./recount";
import { must } from "../must";
import { scaled } from "./canonical";
import type { Report } from "./report";

export type KeptCall = { method: string; url: string; body?: string; range?: string; status: number; type: string | null; bytes: number };
export type EvidenceHead = {
  schema: "tickerz-evidence/1";
  ticker: string;
  period: string;
  provider: string;
  /** The reader's number for the period, before the report scales it. */
  value: number;
  /** The clock the reader was given. */
  now: string;
  /** The hash the signed report carries for this read. */
  snapshot_sha256: string;
  /** The terms the bytes are copied under, and the credit they ask for. */
  source: { license: string; license_url: string; attribution: string };
  calls: KeptCall[];
};
export type Recorded = { call: KeptCall; body: Uint8Array };

/** The largest read kept, before compression. Every reader's answer was under 21 MB on Dec 29 2026. */
export const MAX_EVIDENCE_BYTES = 32_000_000;

/** A query parameter that holds a caller's key is never written down. The replay masks it the same way. */
const SECRET_PARAM = /([?&](?:api[_-]?key|key|token|app_token|\$\$app_token|access_token|registrationkey)=)[^&#]*/gi;
const MASKED = /[?&][^=&]+=KEY(?:&|$)/;
export const maskUrl = (url: string) => url.replace(SECRET_PARAM, "$1KEY");

type Ask = Parameters<typeof fetch>[0];
const asked = (input: Ask, init?: RequestInit) => {
  const url = maskUrl(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const range = new Headers(init?.headers).get("range") ?? undefined;
  return { method: (init?.method ?? "GET").toUpperCase(), url, ...(typeof init?.body === "string" ? { body: init.body } : {}), ...(range ? { range } : {}) };
};

const answer = (status: number, type: string | null, body: Uint8Array) =>
  new Response(status === 204 || status === 304 ? null : Buffer.from(body), { status, headers: type ? { "content-type": type } : {} });

/** A fetch that keeps each answer as it passes it on. Over `maxBytes` in all it keeps none of them. */
export function recorder(real: typeof fetch = fetch, maxBytes = MAX_EVIDENCE_BYTES): { fetch: typeof fetch; kept: () => Recorded[] | null } {
  let kept: Recorded[] | null = [];
  let total = 0;
  const wrapped = (async (input: Ask, init?: RequestInit) => {
    const r = await real(input, init);
    const body = new Uint8Array(await r.arrayBuffer());
    total += body.byteLength;
    if (total > maxBytes) kept = null;
    kept?.push({ call: { ...asked(input, init), status: r.status, type: r.headers.get("content-type"), bytes: body.byteLength }, body });
    return answer(r.status, r.headers.get("content-type"), body);
  }) as typeof fetch;
  return { fetch: wrapped, kept: () => kept };
}

/** How long a replay waits for a request the kept answers say came first before it gives the file up. */
const REPLAY_GAP_MS = 2_000;

/**
 * Answers only what was kept, each once, so a replay never reads the network. The answers are released in the order they
 * were kept: a reader that asks several things at once hashes them as they arrive, so the order is part of the hash.
 */
export function replayFetch(kept: readonly Recorded[], taken = new Set<number>()): typeof fetch {
  const waiting = new Map<number, { go: () => void; stop: (e: Error) => void }>();
  let next = 0;
  let gap: ReturnType<typeof setTimeout> | undefined;
  const release = () => {
    clearTimeout(gap);
    const w = waiting.get(next);
    if (w) {
      waiting.delete(next++);
      w.go();
      // The reader takes this answer in before the next one is let go.
      setImmediate(release);
    } else if (waiting.size) {
      gap = setTimeout(() => { for (const x of waiting.values()) x.stop(new Error("evidence_out_of_order")); waiting.clear(); }, REPLAY_GAP_MS);
    }
  };
  return (async (input: Ask, init?: RequestInit) => {
    const q = asked(input, init);
    const i = kept.findIndex(({ call: c }, j) => !taken.has(j) && c.method === q.method && c.url === q.url && c.body === q.body && c.range === q.range);
    if (i < 0) throw new Error("not_in_evidence");
    taken.add(i);
    await new Promise<void>((go, stop) => { waiting.set(i, { go, stop }); setImmediate(release); });
    const { call, body } = must(kept[i]);
    return answer(call.status, call.type, body);
  }) as typeof fetch;
}

/** Count one period again from kept answers: the number, and the hash of the bytes it came from. */
export async function recountFrom(def: IndexDef, p: Pick<EvidenceHead, "period" | "provider" | "now">, kept: readonly Recorded[]): Promise<{ value: number | null; sha256: string }> {
  const taken = new Set<number>();
  const got = await countAgain(def, p, kept, replayFetch(kept, taken));
  // Every answer in the file was used, so nothing else can ride along in it.
  if (taken.size !== kept.length) throw new Error("unused_answer");
  return got;
}
async function countAgain(def: IndexDef, p: Pick<EvidenceHead, "period" | "provider" | "now">, kept: readonly Recorded[], fetchImpl: typeof fetch): Promise<{ value: number | null; sha256: string }> {
  const now = Date.parse(p.now);
  if (def.fetch.kind === "bls") {
    const month = p.period.slice(0, 7), { series, transform } = def.fetch;
    if (p.provider === "bls-flat-file") {
      const r = await readBlsFlatFile(series, { fetchImpl, fromYear: new Date(now).getUTCFullYear() - 1 });
      return { value: r.error ? null : blsValue(r.levels, month, transform), sha256: snapshotHash(r.bytes) };
    }
    // One request to the Bureau's API carries every series Tickerz reads there. It is asked again word for word.
    const q = JSON.parse(kept[0]?.call.body ?? "{}") as { seriesid?: string[]; startyear?: string; endyear?: string };
    const r = await readBlsMany(q.seriesid ?? [], { fetchImpl, startyear: Number(q.startyear), endyear: Number(q.endyear) });
    return { value: r.error ? null : blsValue(r.bySeries[series] ?? {}, month, transform), sha256: snapshotHash(r.bytes) };
  }
  if (p.provider === "dol-ar539") {
    const r = await readDolClaims({ fetchImpl, since: new Date(now - 70 * 864e5).toISOString().slice(0, 10) });
    return { value: r.weeks.get(p.period) ?? null, sha256: snapshotHash(r.bytes) };
  }
  const r = await readPeriod(def, p.period, { now, fetchImpl });
  return { value: r.value, sha256: snapshotHash(r.bytes) };
}

/** Open a file: its head and its answers. Throws on one that is not whole. */
export function openEvidence(file: Uint8Array): { head: EvidenceHead; kept: Recorded[] } {
  const plain = gunzipSync(file, { maxOutputLength: MAX_EVIDENCE_BYTES + 4_000_000 });
  const nl = plain.indexOf(10);
  if (nl < 0) throw new Error("no_head");
  const head = JSON.parse(plain.subarray(0, nl).toString("utf8")) as EvidenceHead;
  if (head.schema !== "tickerz-evidence/1" || !Array.isArray(head.calls)) throw new Error("bad_schema");
  let at = nl + 1;
  const kept = head.calls.map((call) => {
    if (!Number.isSafeInteger(call.bytes) || call.bytes < 0 || at + call.bytes > plain.length) throw new Error("bad_length");
    const body = plain.subarray(at, at + call.bytes);
    at += call.bytes;
    return { call, body };
  });
  if (at !== plain.length) throw new Error("bad_length");
  return { head, kept };
}

export type EvidenceCheck = { ok: true; value: number; head: EvidenceHead } | { ok: false; why: "other_index" | "other_period" | "hash" | "value" };

/** Recount a file with no network, and compare with the signed read when one is given, or else with the file's own head. */
export async function checkEvidence(def: IndexDef, file: Uint8Array, signed?: Pick<EvidenceHead, "period" | "snapshot_sha256" | "value">): Promise<EvidenceCheck> {
  const { head, kept } = openEvidence(file);
  if (head.ticker !== def.ticker) return { ok: false, why: "other_index" };
  if (signed && head.period !== signed.period) return { ok: false, why: "other_period" };
  const got = await recountFrom(def, head, kept);
  const want = signed ?? head;
  if (got.sha256 !== want.snapshot_sha256) return { ok: false, why: "hash" };
  if (got.value == null || got.value !== want.value) return { ok: false, why: "value" };
  return { ok: true, value: got.value, head };
}

export type SourceReplay = { provider: string; snapshot_sha256: string } & ({ ok: true; head: EvidenceHead } | { ok: false; why: string } | { ok: null; why: string });
/**
 * Every read in a signed report, counted again from its kept file. The period, the number and the hash come from the
 * report, never from the file or the endpoint that named it. ok is null when no file was kept: nothing was checked.
 */
export async function replayReport(
  def: IndexDef, report: Pick<Report, "period" | "decimals" | "sources">, files: readonly { snapshot_sha256: string; file?: string; why?: string }[], open: (url: string) => Promise<Uint8Array>,
): Promise<SourceReplay[]> {
  const out: SourceReplay[] = [];
  for (const s of report.sources) {
    const one = { provider: s.provider, snapshot_sha256: s.snapshot_sha256 };
    const kept = files.find((f) => f.snapshot_sha256 === s.snapshot_sha256);
    if (!kept?.file) { out.push({ ...one, ok: null, why: kept?.why ?? "No file is listed for this read." }); continue; }
    const got = await checkEvidence(def, await open(kept.file)).catch((e: unknown) => ({ ok: false as const, why: e instanceof Error ? e.message : "failed" }));
    if (!got.ok) out.push({ ...one, ok: false, why: got.why });
    else if (got.head.period !== report.period) out.push({ ...one, ok: false, why: "other_period" });
    else if (got.head.snapshot_sha256 !== s.snapshot_sha256) out.push({ ...one, ok: false, why: "hash" });
    else if (scaled(got.value, report.decimals) !== s.value) out.push({ ...one, ok: false, why: "value" });
    else out.push({ ...one, ok: true, head: got.head });
  }
  return out;
}

/** Names of settings that hold a secret, as they are named in the environment. */
const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|SEED|DATABASE_URL|WEBHOOK/;

/**
 * The file for one read, or why there is none. It is packed only when replaying it gives the number and the hash the
 * report signed, and never when any answer or address holds one of this server's own secrets.
 */
export async function evidenceFile(
  def: IndexDef, head: Omit<EvidenceHead, "schema" | "ticker" | "calls">, kept: readonly Recorded[] | null, env: Record<string, string | undefined> = process.env,
): Promise<{ file: Uint8Array } | { why: string }> {
  if (!kept) return { why: "too_large" };
  if (!kept.length) return { why: "no_answers" };
  // An address that needs a caller's key cannot be asked, or replayed, by a reader without one.
  if (kept.some((k) => MASKED.test(k.call.url))) return { why: "needs_a_key" };
  const line = Buffer.from(JSON.stringify({ schema: "tickerz-evidence/1", ticker: def.ticker, ...head, calls: kept.map((k) => k.call) } satisfies EvidenceHead) + "\n", "utf8");
  const plain = Buffer.concat([line, ...kept.map((k) => k.body)]);
  for (const [name, value] of Object.entries(env)) if (value && value.length >= 12 && SECRET_NAME.test(name) && plain.includes(value)) return { why: "holds_a_secret" };
  const file = gzipSync(plain, { level: 6 });
  const got = await checkEvidence(def, file).catch((e: unknown) => ({ ok: false as const, why: e instanceof Error ? e.message.slice(0, 60) : "replay_failed" }));
  return got.ok ? { file } : { why: `replay:${got.why}` };
}
