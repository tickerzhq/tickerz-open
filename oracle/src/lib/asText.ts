// Text from a value whose type does not promise a string: a field read from a source's JSON or a database row (typed
// unknown), a fetch input, a request body. String() of an object gives "[object Object]", which reads as a value and
// matches nothing; these say what they do with each kind, and the type lint's no-base-to-string rule is an error
// (.oxlintrc.json), so text is made here or from a type that is already a primitive.

/**
 * A scalar as its text: a string as it is, a number, boolean or bigint as String() writes it, null or undefined as
 * `fallback`. A Date is its ISO time, an Error its name and message as String() writes them. A Blob (a File sent in a form field) has no text until it is read, so it is
 * `fallback`. Any other object or array is its JSON, so it is shown on purpose and never passes for a field's value.
 */
export function asText(v: unknown, fallback = ""): string {
  if (v === null || v === undefined) return fallback;
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") return String(v);
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? fallback : v.toISOString();
  if (v instanceof Error) return v.message ? `${v.name}: ${v.message}` : v.name;
  if (typeof v === "symbol") return v.description ?? fallback;
  if (typeof v === "function" || v instanceof Blob) return fallback;
  return JSON.stringify(v);
}

/** The address a fetch was asked for: a string as it is, a URL's href, a Request's url. */
export function requestUrl(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

/**
 * A fetch body as text: a string as it is, form parameters encoded, bytes decoded as UTF-8, none as `fallback`. A
 * Blob, FormData or stream cannot be read without waiting, so it throws rather than read as "[object Blob]".
 */
export function bodyText(body: RequestInit["body"], fallback = ""): string {
  if (body === null || body === undefined) return fallback;
  if (typeof body === "string") return body;
  if (body instanceof URLSearchParams) return body.toString();
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return new TextDecoder().decode(body as ArrayBuffer);
  throw new TypeError(`bodyText: a ${Object.prototype.toString.call(body).slice(8, -1)} body is not text`);
}
