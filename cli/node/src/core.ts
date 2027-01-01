/**
 * The tickerz CLI's logic, with no I/O: it takes what the public API returned and gives the lines to print. The
 * entry (cli.ts) does the fetching and the printing, so the tests drive everything here with fixtures.
 */

export const VERSION = "0.8.2";
export const API = "https://tickerz.com/api/v1/indices";
export const SITE = "https://tickerz.com";
export const USER_AGENT = `tickerz-cli/${VERSION}`;

const BARS = "▁▂▃▄▅▆▇█";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type Day = { period: string; value: number | null; provisional?: boolean; settlement_value?: number | null };
export type Range = { period: string; p10: number; p50: number; p90: number };
export type Index = {
  ticker: string;
  name: string;
  unit?: string;
  period?: "day" | "week" | "month" | string;
  url?: string;
  latest_complete?: { period: string; value: number | null } | null;
  first_print?: { period: string; value: number | null } | null;
  days?: Day[];
  engine?: { next?: Range | null } | null;
};
export type ListEntry = { ticker: string; name: string; unit?: string; family?: string; latest_complete?: { period: string; value: number | null } | null };

/** A ticker as typed ("$mints", "MINTS", "mints") to the API's slug, or null when it cannot be one. */
export function slugOf(raw: string): string | null {
  const s = raw.trim().replace(/^\$/, "").toLowerCase();
  return /^[a-z0-9][a-z0-9.-]{0,31}$/.test(s) ? s : null;
}

/** A unicode sparkline of the values, oldest first; flat when they are all the same; empty under two values. */
export function sparkline(values: readonly (number | null | undefined)[]): string {
  const v = values.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  if (v.length < 2) return "";
  const lo = Math.min(...v), hi = Math.max(...v);
  return v.map((x) => BARS[hi === lo ? 3 : Math.round(((x - lo) / (hi - lo)) * (BARS.length - 1))]).join("");
}

/** 43336 to "43,336"; decimals kept up to two places when the number has them. */
export function num(v: number): string {
  const whole = Math.abs(v) >= 100 || Number.isInteger(v);
  return v.toLocaleString("en-US", { maximumFractionDigits: whole ? 0 : 2 });
}

/** A signed whole number as people write it: "-600050" at 2 decimals is "-6,000.50". Digits are moved, never computed. */
export function amount(scaled: string, decimals: number, trim = false): string {
  const digits = scaled.replace("-", "").padStart(decimals + 1, "0"), cut = digits.length - decimals;
  const rest = trim ? digits.slice(cut).replace(/0+$/, "") : digits.slice(cut);
  return `${scaled.startsWith("-") ? "-" : ""}${digits.slice(0, cut).replace(/\B(?=(\d{3})+$)/g, ",")}${rest ? `.${rest}` : ""}`;
}

/** "2026-12-01" to "Dec 1 2026"; "2026-11-01" for a monthly index to "Nov 2026". */
export function periodWords(period: string, kind?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(period);
  if (!m || !MONTHS[Number(m[2]) - 1]) return period;
  const mon = MONTHS[Number(m[2]) - 1];
  if (kind === "month") return `${mon} ${m[1]}`;
  return `${kind === "week" ? "week to " : ""}${mon} ${Number(m[3])} ${m[1]}`;
}

const withUnit = (v: number, unit?: string) => (unit ? `${num(v)} ${unit}` : num(v));

/** "day", "week" or "month" for the index's period, "period" otherwise. */
export const unitOf = (kind?: string) => (kind === "day" || kind === "week" || kind === "month" ? kind : "period");

/** The change from the complete period before, in words, or null. */
export function changeWords(days: readonly Day[], kind?: string): { text: string; dir: "up" | "down" | null } | null {
  const done = days.filter((d) => !d.provisional && typeof d.value === "number");
  if (done.length < 2) return null;
  const last = done[done.length - 1].value as number, prev = done[done.length - 2].value as number;
  if (prev > 0 && last >= 0) {
    const pct = Number((((last - prev) / prev) * 100).toFixed(1));
    if (pct === 0) return { text: `flat on the ${unitOf(kind)} before`, dir: null };
    return { text: `${pct > 0 ? "+" : "-"}${Math.abs(pct).toFixed(1)}% on the ${unitOf(kind)} before`, dir: pct > 0 ? "up" : "down" };
  }
  const diff = last - prev;
  if (diff === 0) return { text: `flat on the ${unitOf(kind)} before`, dir: null };
  return { text: `${diff > 0 ? "+" : "-"}${num(Math.abs(diff))} on the ${unitOf(kind)} before`, dir: diff > 0 ? "up" : "down" };
}

export type Paint = { brand: (s: string) => string; dim: (s: string) => string; up: (s: string) => string; down: (s: string) => string; bold: (s: string) => string };
export const PLAIN: Paint = { brand: (s) => s, dim: (s) => s, up: (s) => s, down: (s) => s, bold: (s) => s };
/** ANSI colours in the Tickerz look: the teal brand, bone text, green and red only on the direction mark. */
export const ANSI: Paint = {
  brand: (s) => `\x1b[1;38;2;65;211;206m${s}\x1b[0m`,
  dim: (s) => `\x1b[38;2;131;151;151m${s}\x1b[0m`,
  up: (s) => `\x1b[38;2;152;227;107m${s}\x1b[0m`,
  down: (s) => `\x1b[38;2;253;115;109m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
};

/** The lines for one index. The number shown is the newest complete period, as first published when the record has it. */
export function renderIndex(ix: Index, slug: string, paint: Paint = PLAIN): string[] {
  const days = ix.days ?? [];
  const lc = ix.latest_complete;
  const out = [`${paint.brand(`$${ix.ticker}`)}  ${ix.name}`];
  if (!lc || lc.value == null) {
    out.push(paint.dim(lc ? "The source's terms keep this number off the API. It is on tickerz.com." : "No complete reading yet."));
  } else {
    const day = days.find((d) => d.period === lc.period);
    const first = ix.first_print && ix.first_print.period === lc.period && ix.first_print.value != null ? ix.first_print.value : day?.settlement_value ?? null;
    const shown = first ?? lc.value;
    out.push(`${paint.bold(withUnit(shown, ix.unit))}   ${paint.dim(`${periodWords(lc.period, ix.period)}${first != null ? ", as first published" : ""}`)}`);
    const ch = changeWords(days, ix.period);
    if (ch) out.push(ch.dir === "up" ? `${paint.up("▲")} ${ch.text}` : ch.dir === "down" ? `${paint.down("▼")} ${ch.text}` : ch.text);
  }
  const series = days.filter((d) => !d.provisional).slice(-30).map((d) => d.value);
  const line = sparkline(series);
  if (line) out.push("", `${paint.brand(line)}  ${paint.dim(`last ${series.filter((x) => x != null).length} ${unitOf(ix.period)}s`)}`);
  const n = ix.engine?.next;
  if (n) {
    out.push("", `Next: likely ${paint.bold(withUnit(n.p50, ix.unit))} for ${periodWords(n.period, ix.period)}`);
    out.push(paint.dim(`8 in 10: ${num(n.p10)} to ${num(n.p90)}. Display only.`));
  }
  out.push("", paint.dim(ix.url ?? `${SITE}/x/${slug}`));
  return out;
}

/** The lines for `tickerz list`: one index a line, ticker, newest complete number, name. */
export function renderList(list: readonly ListEntry[], paint: Paint = PLAIN): string[] {
  const rows = [...list].sort((a, b) => a.ticker.localeCompare(b.ticker));
  const tw = Math.max(0, ...rows.map((r) => r.ticker.length)) + 1;
  const vals = rows.map((r) => (r.latest_complete?.value != null ? withUnit(r.latest_complete.value, r.unit) : "on tickerz.com"));
  const vw = Math.max(0, ...vals.map((v) => v.length));
  return [
    ...rows.map((r, i) => `${paint.brand(`$${r.ticker}`.padEnd(tw + 1))} ${vals[i].padStart(vw)}  ${paint.dim(r.name)}`),
    "",
    paint.dim(`${rows.length} indexes. tickerz <ticker> for one. ${SITE}/x`),
  ];
}

export const HELP = [
  `tickerz ${VERSION}: numbers about what people, cities, markets, the planet and the web do, from tickerz.com. No key.`,
  "",
  "  tickerz <ticker>                 the newest number, its change, a sparkline and the forecast",
  "  tickerz list                     every index and its newest number",
  "  tickerz search <words>           the indexes that count something",
  '  tickerz ask "<question>"         any question about a number, answered from the record',
  "  tickerz check <ticker> <number>  does a claimed number match what was recorded (--period YYYY-MM-DD)",
  "  tickerz at <ticker> <day>        the number as it stood on a past day, before any later change (--period)",
  "  tickerz verify <ticker> [day]    check the signatures, the daily seal and the Bitcoin block of a number (--forecast, --series ID)",
  "  tickerz verify <file.json>       check a receipt someone gave you (--offline for no requests, - for standard input)",
  "  tickerz wait <ticker>            return when the next number is out (--every 300, --timeout 86400, in seconds)",
  "  tickerz board                    the Terminal: coins and US stocks furthest from their own normal (--class crypto|equity)",
  "  tickerz asset <symbol>           one asset's Virgil score, as JSON",
  "  tickerz rule <ticker>            the rule an index is counted under, as JSON",
  "  tickerz report <ticker>          the signed report of its newest number, as JSON (--period)",
  "  tickerz listing <ticker>         a market on the next number, ready to paste, as JSON",
  "  tickerz status                   whether every part of Tickerz is running",
  "  tickerz ops                      every API operation",
  "  tickerz api <operation> [name=value ...] [--body JSON]   call any operation, as JSON",
  "",
  "Add --json to any command for the API's answer as JSON.",
  "Exit codes: 0 yes or done, 1 not found, unclear or mistyped, 2 could not be read, 3 does not match or refused, 4 paid route, 5 no new number in time.",
  'Examples: tickerz mints, tickerz ask "how many people were in nyc shelters", tickerz check jobs 64k, tickerz verify mints',
  `More: ${SITE}/docs`,
];
