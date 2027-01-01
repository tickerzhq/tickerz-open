/**
 * What AI models and software do, one number a day (Jan 1 2027; founder: "bring back models or agents or wage").
 *
 * $MODELS: tokens every public model on OpenRouter processed in a UTC day, from OpenRouter's own daily dataset (CC BY
 * 4.0). One request covers up to a year, so a normal run is one small request and the first run is the whole history.
 * $AGENTPAY and $AGENTRATE: payments and the typical price of one, from the machine payment days Tickerz already counts
 * once a day (src/lib/machines/x402Days.ts). They read the stored days through the public address and add no query to
 * the chain or the database.
 */
import { addDays, dayOf, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";

export const OPENROUTER_KEY_ENV = "OPENROUTER_API_KEY";
export const OPENROUTER_DAILY = "https://openrouter.ai/api/v1/datasets/rankings-daily";
export const MACHINE_DAYS = "https://tickerz.com/api/machines/days";
/** The dataset takes at most 366 days a request. */
const SPAN_DAYS = 360;
/** Every run reads this far back again, so a day OpenRouter restates is seen. */
const REREAD_DAYS = 30;
/** The models OpenRouter names each day. Hundreds run, so the rest are always in the row `other`. */
const NAMED = 50;
/** The newest finished day may be this much older than it should be before the source counts as stopped. */
const STALE_DAYS = 4;

const fail = (code: string): never => { throw new Error(code); };
const isDay = (d: unknown): d is string => {
  const ms = typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(`${d}T00:00:00Z`) : NaN;
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(d as string);
};
function parsed(text: string, code: string): Record<string, unknown> {
  let body: unknown;
  try { body = JSON.parse(text); } catch { return fail(`${code}_bad_json`); }
  return body && typeof body === "object" ? (body as Record<string, unknown>) : fail(`${code}_bad_json`);
}

/** Trillions of tokens, to two decimals, half up. */
const trillions = (n: bigint) => Number((n + 5_000_000_000n) / 10_000_000_000n) / 100;

/**
 * One total a day, in trillions of tokens: the 50 most used models plus the row `other`, which holds every model
 * outside them. A day without all 51, or with a model named twice, was cut short or doubled, and fails the read: a part
 * of a day would otherwise read as a small number. The docs leave `other` out only where 50 models or fewer ran.
 */
export function parseOpenRouterDays(text: string): Map<string, number> {
  const { data } = parsed(text, "openrouter");
  if (!Array.isArray(data)) return fail("openrouter_bad_shape");
  const days = new Map<string, { models: Set<string>; sum: bigint }>();
  for (const r of data as Record<string, unknown>[]) {
    if (!isDay(r.date) || typeof r.model_permaslug !== "string" || !r.model_permaslug || typeof r.total_tokens !== "string" || !/^\d{1,18}$/.test(r.total_tokens)) return fail("openrouter_bad_row");
    const day = days.get(r.date) ?? { models: new Set<string>(), sum: 0n };
    if (day.models.has(r.model_permaslug)) return fail("openrouter_model_twice_in_a_day");
    day.models.add(r.model_permaslug);
    day.sum += BigInt(r.total_tokens);
    days.set(r.date, day);
  }
  const out = new Map<string, number>();
  for (const [day, { models, sum }] of days) {
    if (models.size !== NAMED + 1 || !models.has("other")) return fail("openrouter_day_cut_short");
    if (sum <= 0n) return fail("openrouter_bad_total");
    out.set(day, trillions(sum));
  }
  return out;
}

/** The day of `meta.as_of`, when the answer was made, as yyyymmdd: OpenRouter's citation line must carry it (format.ts sourceDated). */
export function openRouterAsOf(text: string): number {
  const at = (parsed(text, "openrouter").meta as { as_of?: unknown } | null | undefined)?.as_of;
  const day = typeof at === "string" && /^\d{4}-\d{2}-\d{2}T/.test(at) ? at.slice(0, 10) : null;
  return isDay(day) ? Number(day.replaceAll("-", "")) : fail("openrouter_no_as_of");
}

/**
 * From the first day not on file, or 30 days back when none is missing: the first run reads the whole history, a run
 * after a long stop fills the days it missed, and the Oracle, which misses one day, asks once.
 * With no key it gives nothing and asks nothing, as the run does (registry: sourceKey).
 */
export async function readOpenRouterDays(f: { from: string; lagDays: number }, ctx: HumanCtx, key = process.env[OPENROUTER_KEY_ENV] ?? ""): Promise<Observation[]> {
  if (!key.trim()) return [];
  const today = dayOf(ctx.now);
  const last = addDays(today, -1 - f.lagDays);
  const reach = addDays(today, -ctx.window);
  let first = reach > f.from ? reach : f.from;
  const again = addDays(today, -REREAD_DAYS);
  while (first < again && ctx.have.has(first)) first = addDays(first, 1);
  const all = new Map<string, { value: number; raw: number }>();
  for (let start = first; start <= last; start = addDays(start, SPAN_DAYS)) {
    const stop = addDays(start, SPAN_DAYS - 1);
    const end = stop < last ? stop : last;
    const res = await ctx.get(`${OPENROUTER_DAILY}?start_date=${start}&end_date=${end}`, { authorization: `Bearer ${key.trim()}` }, { timeoutMs: 20_000 });
    if (res.status !== 200) fail(`openrouter_http_${res.status}`);
    const raw = openRouterAsOf(res.text);
    for (const [day, value] of parseOpenRouterDays(res.text)) {
      if (day < start || day > end) return fail("openrouter_day_not_asked_for");
      all.set(day, { value, raw });
    }
  }
  const out = [...all].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([period, o]) => ({ period, ...o }));
  const newest = out.at(-1)?.period;
  if (!newest || newest < addDays(last, -STALE_DAYS)) fail("openrouter_behind");
  return out;
}

export type MachineColumn = "payments" | "typical_price_e6";

/** A day with no typical price (under 50 paying wallets) is left out, never a zero. */
export function parseMachineDays(text: string, column: MachineColumn): Map<string, number> {
  const { days } = parsed(text, "machine_days");
  if (!Array.isArray(days)) return fail("machine_days_bad_shape");
  const out = new Map<string, number>();
  for (const r of days as Record<string, unknown>[]) {
    if (!isDay(r.day)) return fail("machine_days_bad_row");
    if (out.has(r.day)) return fail("machine_days_day_twice");
    const v = r[column];
    if (v === null && column === "typical_price_e6") continue;
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v <= 0) return fail("machine_days_bad_row");
    out.set(r.day, column === "payments" ? v : v / 1e6);
  }
  return out;
}

export async function readMachineDays(f: { column: MachineColumn; from: string }, ctx: HumanCtx): Promise<Observation[]> {
  const today = dayOf(ctx.now);
  // Our own page: named as ours, so the read is never counted as somebody using the API (callers.ts).
  const res = await ctx.get(MACHINE_DAYS, { "user-agent": "tickerz-agent/indices" }, { timeoutMs: 15_000 });
  if (res.status !== 200) fail(`machine_days_http_${res.status}`);
  const reach = addDays(today, -ctx.window);
  const out = [...parseMachineDays(res.text, f.column)].filter(([d]) => d >= f.from && d >= reach && d < today).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([period, value]) => ({ period, value }));
  const newest = out.at(-1)?.period;
  if (!newest || newest < addDays(today, -1 - STALE_DAYS)) fail("machine_days_behind");
  return out;
}
