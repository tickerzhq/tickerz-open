/**
 * An index level as text. No imports but types, so a client component (the chart readout) can format a level without pulling
 * the registry into public JavaScript. registry.ts re-exports both, so every import path still works.
 */
import type { IndexDef } from "./registry";

/** What a formatter reads of an index definition: the same shape as Pick<IndexDef, "format" | "unit">. */
export type LevelFormat = { format: "count" | "usd" | "percent"; unit: [string, string]; decimals?: number; scale?: Scale };

const NUMBERS = new Map<string, Intl.NumberFormat>();
/** v.toLocaleString("en-US", ...) with the formatter kept: making one takes most of the time, and a board makes thousands. */
function grouped(v: number, min: number, max: number): string {
  const key = `${min} ${max}`;
  let f = NUMBERS.get(key);
  if (!f) NUMBERS.set(key, (f = new Intl.NumberFormat("en-US", { minimumFractionDigits: min, maximumFractionDigits: max })));
  return f.format(v);
}

/** A level in full, for settlement: "9,782 views", "$4,434,237.23". Never abbreviated. */
export function formatExact(def: LevelFormat, v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "no reading";
  // Cents, and down to the millionth USDC settles in when the level is under a dollar (the machine wage).
  if (def.format === "usd") return `$${grouped(v, 2, Math.abs(v) > 0 && Math.abs(v) < 1 ? 6 : 2)}`;
  if (def.format === "percent") {
    const n = grouped(v, 1, 1);
    return `${n} ${Math.abs(v) === 1 ? def.unit[0] : def.unit[1]}`;
  }
  const n = grouped(v, def.decimals ?? 0, def.decimals ?? 2);
  return `${n} ${Math.abs(v) === 1 ? def.unit[0] : def.unit[1]}`;
}

/** "9,782 views", "$4.43M". */
export function formatLevel(def: LevelFormat, v: number | null | undefined, opts: { unit?: boolean } = {}): string {
  if (v == null || !Number.isFinite(v)) return "--";
  // A clock time is read as one, unit or not: 406 minutes after midnight is "6:46 am". formatExact keeps the minutes.
  if (def.scale === "clock") return clockTime(v);
  if (def.format === "usd") {
    const a = Math.abs(v);
    // Under a dollar, four decimals: the machine wage is a fraction of a cent. Under a thousand, whole dollars unless the
    // index sets decimals ($H100, a price per GPU hour, to the cent).
    const s = a >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : a >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : a >= 1 ? v.toFixed(def.decimals ?? 0) : a > 0 ? v.toFixed(4) : "0";
    return `$${s}`;
  }
  if (def.format === "percent") {
    const n = grouped(v, 1, 1);
    if (opts.unit === false) return n;
    return `${n} ${Math.abs(v) === 1 ? def.unit[0] : def.unit[1]}`;
  }
  // "|| 0": a count just under zero is "0", never "-0".
  // A count with set decimals (CO2 in parts per million to two places) keeps them; every other count is whole.
  const n = def.decimals ? grouped(v, def.decimals, def.decimals) : grouped(Math.round(v) || 0, 0, 0);
  if (opts.unit === false) return n;
  return `${n} ${!def.decimals && Math.round(Math.abs(v)) === 1 ? def.unit[0] : def.unit[1]}`;
}

/**
 * What a level's zero means, where a share of the level says nothing true. clock: minutes after midnight, so a gap is
 * minutes earlier or later, never a percent ($MORNING). signed: the level goes below zero ($LONGDAY), so words only.
 */
export type Scale = "clock" | "signed";

/** Minutes after midnight as a clock time: 406 is "6:46 am". */
export function clockTime(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  return `${h % 12 || 12}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

/** "1 minute", "10 minutes". */
export const minuteCount = (n: number): string => `${n} ${n === 1 ? "minute" : "minutes"}`;

/** A gap between two clock times in whole minutes: "8 minutes later", "1 minute earlier", "no change". */
export function minutesApart(d: number): string {
  const n = Math.round(Math.abs(d));
  return n === 0 ? "no change" : `${minuteCount(n)} ${d > 0 ? "later" : "earlier"}`;
}

/** A gap between two levels, in the index's own terms and never as a level: "+1,200", "-0.04", or "6 minutes later" for a clock. */
export function formatGap(def: LevelFormat, d: number): string {
  if (def.scale === "clock") return minutesApart(d);
  return d === 0 ? "0" : `${d > 0 ? "+" : ""}${formatLevel(def, d, { unit: false })}`;
}

/**
 * A source's credit for one period. A licence that asks for the year of the data writes it [year]; it is the period's own
 * year, or this year with no period. One that asks for the date of the source's last update writes [updated:slug]
 * ($DESAL, $LITRE, $MODELS): that date (sourceDay) where the number is shown, or where to find it on a file that lists many sources.
 */
export function creditFor(attribution: string, period?: string | null, now: number = Date.now(), updated?: string | null): string {
  return datedCredit(attribution, updated).replace("[year]", period && /^\d{4}/.test(period) ? period.slice(0, 4) : String(new Date(now).getUTCFullYear()));
}

const CREDIT_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });

/** The credit with [updated:slug] filled in, and [year] left as the source's own notice writes it (sourceRights.ts). */
export function datedCredit(attribution: string, updated?: string | null): string {
  return attribution.replace(/(as of )?\[updated:([a-z0-9]+)\]/, (_, asOf: string | undefined, slug: string) =>
    updated ? `${asOf ?? ""}${CREDIT_DAY.format(new Date(`${updated}T00:00:00Z`)).replace(",", "")}` : asOf ? `as of the day shown at tickerz.com/x/${slug}` : `see tickerz.com/x/${slug}`);
}

/** Whether an index keeps the day its source last updated (each month's rows, $LITRE's whole file, $MODELS's answer), in the stored reading's `raw` as yyyymmdd. */
export function sourceDated(def: Pick<IndexDef, "fetch">): boolean {
  return def.fetch.kind === "dgec_petrol_weekly" || def.fetch.kind === "openrouter_tokens" || def.fetch.kind === "socrata_months" && def.fetch.sources.some((s) => s.updated);
}

/** That day as YYYY-MM-DD, or null when the index keeps none or the reading has none. */
export function sourceDay(def: Pick<IndexDef, "fetch">, raw: number | null | undefined): string | null {
  const m = sourceDated(def) && raw != null ? /^(20\d{2})(\d{2})(\d{2})$/.exec(String(raw)) : null;
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Sep 2026" from "2026-09-01". */
export function monthLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return `${MONTHS[(m ?? 1) - 1] ?? period} ${y}`;
}

/** The span a monthly number covers: "Nov 2026", or "12 months to Nov 2026" for a total of the year ending then (registry: yearTotal). */
export const spanLabel = (def: { yearTotal?: true }, period: string): string =>
  def.yearTotal ? `12 months to ${monthLabel(period)}` : monthLabel(period);
