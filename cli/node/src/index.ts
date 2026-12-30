/**
 * The Tickerz client for TypeScript and JavaScript. Every route in https://tickerz.com/openapi.json is a method,
 * named by its operationId (client.ts is generated from the spec). Public reads need no key. Paid reads answer
 * 402 with their price until a payment is attached.
 *
 *   import { Tickerz } from "tickerz";
 *   const tz = new Tickerz();
 *   const mints = await tz.getIndex("MINTS");
 *   const answer = await tz.getNumber({ q: "how many memecoins launched yesterday" });
 */
import { OPERATIONS, Operations, type OperationId, type Problem, type Transport } from "./client.js";
import { VERSION } from "./core.js";
import { validateResponse } from "./response.js";
import { ANSWER_HEADERS, ANSWER_KEYS_URL, AnswerCheckError, checkAnswer, type AnswerKey, type SavedAnswer } from "./answer.js";
export { ResponseValidationError } from "./response.js";

export * from "./client.js";
export * from "./answer.js";
export { VERSION } from "./core.js";

export const DEFAULT_BASE_URL = "https://tickerz.com/api/v1";

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  arrayBuffer?(): Promise<ArrayBuffer>;
}>;

export interface TickerzOptions {
  /** Defaults to https://tickerz.com/api/v1, or TICKERZ_BASE_URL when set. */
  baseUrl?: string;
  /** Sent as Authorization: Bearer. Not needed today: every free route takes no key. Reads TICKERZ_API_KEY when set. */
  apiKey?: string;
  /** Extra headers on every request, for example a PAYMENT-SIGNATURE from an x402 client for a paid route. */
  headers?: Record<string, string>;
  /** A fetch to use in place of the global one (tests, proxies, an x402-wrapped fetch). */
  fetch?: FetchLike;
  /** Milliseconds before a request is given up. Default 30000. */
  timeoutMs?: number;
  /** Retries on 429 and 5xx, honouring Retry-After. Default 2. */
  maxRetries?: number;
}

/** Any answer that is not a success. problem is the RFC 9457 body the API sends on every 4xx and 5xx. */
export class TickerzError extends Error {
  readonly status: number;
  readonly problem: Problem | null;
  readonly body: string;
  constructor(status: number, problem: Problem | null, body: string, op: string) {
    super(`${op}: ${problem?.detail ?? problem?.title ?? `HTTP ${status}`}`);
    this.name = "TickerzError";
    this.status = status;
    this.problem = problem;
    this.body = body;
  }
}

/** A paid route called without payment. price is the dollar amount from openapi.json; challenge is the 402 body. */
export class PaymentRequiredError extends TickerzError {
  readonly price: string | null;
  readonly challenge: unknown;
  readonly wwwAuthenticate: string | null;
  constructor(body: string, op: string, price: string | null, wwwAuthenticate: string | null) {
    let challenge: unknown = null;
    try { challenge = JSON.parse(body); } catch { challenge = body; }
    super(402, null, body, op);
    this.name = "PaymentRequiredError";
    this.message = `${op}: payment required${price ? ` ($${price} a call over x402 or MPP, terms at https://tickerz.com/.well-known/x402)` : ""}`;
    this.price = price;
    this.challenge = challenge;
    this.wwwAuthenticate = wwwAuthenticate;
  }
}

type RequestArgs = { path?: Record<string, string>; query?: Record<string, unknown>; body?: unknown; text?: boolean; binary?: boolean };
/** mixed: text or JSON, as the answer's own content type says. */
type Kind = "json" | "text" | "binary" | "mixed";
type Raw = { url: string; kind: Kind; bytes: Uint8Array; header(name: string): string | null };

/** An answer that passed its check. Keep saved, and the key apart from it, to check the copy again with checkAnswer. */
export type SignedAnswer<T> = { data: T; saved: SavedAnswer; key: AnswerKey; address: string; signedAt: string };

const env = (k: string): string | undefined => (typeof process !== "undefined" ? process.env?.[k] : undefined) || undefined;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function responseKind(op: OperationId, format: unknown): Kind {
  const spec = OPERATIONS[op];
  if ("formatResponses" in spec) {
    const response = Object.entries(spec.formatResponses).find(([name]) => name === format);
    if (response) return response[1];
  }
  return spec.response;
}

export class Tickerz extends Operations {
  readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly headers: Record<string, string>;
  private readonly fetcher: FetchLike;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private keys?: AnswerKey[];
  protected readonly transport: Transport;

  constructor(opts: TickerzOptions = {}) {
    super();
    this.baseUrl = (opts.baseUrl ?? env("TICKERZ_BASE_URL") ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.apiKey = opts.apiKey ?? env("TICKERZ_API_KEY");
    this.headers = opts.headers ?? {};
    const f = opts.fetch ?? (globalThis.fetch as unknown as FetchLike | undefined);
    if (!f) throw new Error("tickerz: no fetch available; pass one in the options (Node 18 or later has it built in)");
    this.fetcher = f;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.maxRetries = opts.maxRetries ?? 2;
    this.transport = { request: (op, args) => this.request(op, args) };
  }

  /** The URL an operation would call, with path and query filled in. */
  url(op: OperationId, args: { path?: Record<string, string>; query?: Record<string, unknown> } = {}): string {
    const spec = OPERATIONS[op];
    let p: string = spec.path;
    for (const name of spec.pathParams) {
      const v = args.path?.[name];
      if (v == null || v === "") throw new TypeError(`${op}: ${name} is required`);
      p = p.replace(`{${name}}`, encodeURIComponent(String(v).replace(/^\$/, "")));
    }
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(args.query ?? {})) if (v !== undefined && v !== null) qs.set(k, String(v));
    const q = qs.toString();
    return `${this.baseUrl}${p}${q ? `?${q}` : ""}`;
  }

  /** Calls one operation by its operationId. The typed methods all come through here. */
  async request<T>(op: OperationId, args: RequestArgs = {}): Promise<T> {
    return this.parse<T>(op, args, await this.send(op, args));
  }

  /**
   * Calls one GET operation and checks Tickerz's signature on the answer before giving it back. Throws
   * AnswerCheckError when the answer is not signed or does not pass. The signature proves Tickerz sent this answer at
   * this address, not that a number is right.
   *
   *   const { data, saved, key } = await tz.requestSigned("getNumber", { query: { q: "initial jobless claims" } });
   */
  async requestSigned<T = unknown>(op: OperationId, args: Pick<RequestArgs, "path" | "query"> = {}): Promise<SignedAnswer<T>> {
    if (OPERATIONS[op] && OPERATIONS[op].method !== "GET") throw new TypeError(`${op}: only an answer to a GET is signed`);
    const raw = await this.send(op, args);
    const headers: Record<string, string> = {};
    for (const name of ANSWER_HEADERS) { const v = raw.header(name); if (v !== null) headers[name] = v; }
    const saved: SavedAnswer = { url: raw.url, body: new TextDecoder("utf-8", { ignoreBOM: true }).decode(raw.bytes), headers };
    const known = this.keys !== undefined;
    let check = await checkAnswer(saved, this.keys ?? (await this.answerKeys()));
    // The key can have changed since this client read it.
    if (!check.ok && check.reason === "unknown_key" && known) check = await checkAnswer(saved, await this.answerKeys());
    if (!check.ok) throw new AnswerCheckError(op, check.reason);
    return { data: this.parse<T>(op, args, raw), saved, key: check.key, address: check.address, signedAt: check.signedAt };
  }

  /** The public keys Tickerz signs answers with, read from tickerz.com now. Your key and headers are not sent. */
  async answerKeys(): Promise<AnswerKey[]> {
    const r = await this.fetchOnce(ANSWER_KEYS_URL, { method: "GET", headers: { "User-Agent": `tickerz-js/${VERSION}` } });
    const text = new TextDecoder().decode(r.bytes);
    if (!r.ok) throw new TickerzError(r.status, null, text, "answerKeys");
    const list = (JSON.parse(text) as { keys?: { kid?: unknown; x?: unknown }[] }).keys ?? [];
    this.keys = list.flatMap((k) => (typeof k.kid === "string" && typeof k.x === "string" ? [{ kid: k.kid, x: k.x }] : []));
    return this.keys;
  }

  private async fetchOnce(url: string, init: { method: string; headers: Record<string, string>; body?: string }) {
    const ctl = typeof AbortController !== "undefined" ? new AbortController() : undefined;
    // The answer may start within the timeout and arrive whole within ten. Without an end, one byte at a time holds a caller forever.
    let timer = ctl && setTimeout(() => ctl.abort(), this.timeoutMs);
    const fetcher = this.fetcher; // called on its own: a browser's fetch refuses to run as another object's method
    try {
      const r = await fetcher(url, { ...init, signal: ctl?.signal });
      if (timer) clearTimeout(timer);
      timer = ctl && setTimeout(() => ctl.abort(), this.timeoutMs * 10);
      // A custom fetch may only offer text(); real Responses give bytes, which keeps binary answers intact.
      const bytes = r.arrayBuffer ? new Uint8Array(await r.arrayBuffer()) : new TextEncoder().encode(await r.text());
      return { ok: r.ok, status: r.status, bytes, header: (name: string) => r.headers.get(name) };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private parse<T>(op: OperationId, args: RequestArgs, raw: Raw): T {
    if (raw.kind === "binary") return raw.bytes as T;
    const text = new TextDecoder().decode(raw.bytes);
    if (raw.kind === "text" || (raw.kind === "mixed" && /^text\//i.test(raw.header("content-type") ?? ""))) return text as T;
    if (op === "getIndex" || op === "getIndexReceipt") {
      const result: unknown = text ? JSON.parse(text) : null;
      validateResponse(op, result, args.path?.ticker ?? "", args.query?.period);
      return result as T;
    }
    if (/ndjson|jsonl/i.test(raw.header("content-type") ?? "")) {
      return text.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) as T;
    }
    return (text ? JSON.parse(text) : null) as T;
  }

  private async send(op: OperationId, args: RequestArgs): Promise<Raw> {
    const spec = OPERATIONS[op];
    if (!spec) throw new TypeError(`tickerz: no operation ${op}`);
    const url = this.url(op, args);
    const kind = args.binary ? "binary" : args.text ? "text" : responseKind(op, args.query?.format);
    const headers: Record<string, string> = {
      Accept: kind === "text" ? "text/csv, text/plain, */*" : kind === "binary" ? "application/octet-stream, application/vnd.opentimestamps.ots, */*" : kind === "mixed" ? "application/json, text/*" : "application/json, application/x-ndjson",
      "User-Agent": `tickerz-js/${VERSION}`,
      ...this.headers,
    };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    let body: string | undefined;
    if (args.body !== undefined) { body = JSON.stringify(args.body); headers["Content-Type"] = "application/json"; }
    for (let attempt = 0; ; attempt++) {
      const r = await this.fetchOnce(url, { method: spec.method, headers, body });
      if (r.ok) return { url, kind, bytes: r.bytes, header: r.header };
      const text = new TextDecoder().decode(r.bytes);
      if (r.status === 402) throw new PaymentRequiredError(text, op, spec.paid, r.header("www-authenticate"));
      if ((r.status === 429 || r.status >= 500) && attempt < this.maxRetries) {
        const ra = Number(r.header("retry-after"));
        await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 30) * 1000 : 500 * 2 ** attempt);
        continue;
      }
      let problem: Problem | null = null;
      try { problem = JSON.parse(text) as Problem; } catch { problem = null; }
      throw new TickerzError(r.status, problem, text, op);
    }
  }
}

export default Tickerz;
