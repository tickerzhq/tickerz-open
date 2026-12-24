/*
 * The numbers this workflow can count for itself. For each one: where the publisher's own file is, and the pure
 * function that counts it. The counters are the ones typeshi wrote from the rules (oracle/src/data/typeshi and
 * rules/ here), imported and never retyped. They read text and return numbers: no network, no clock.
 *
 * `restated` is empty when the counter was written from the very rule the signed report names, or from the typeshi
 * rule that one names inside by hash (wrappedBy). When it is not
 * empty, the counter is our own restatement of that rule, and the workflow will show its count but never settle on it.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import * as jobs from "../../oracle/src/data/typeshi/jobs.count";
import * as perm from "../../oracle/src/data/typeshi/factory/perm.count";
import { SIGNED_RULE_JSON as permSignedRule } from "./rules/perm-signed-rule";
import * as quakes from "./rules/bigquake-days.count";

export type Series = {
  ticker: string;
  source: string;
  cadence: "day" | "month";
  decimals: number;
  /** The rule a signed report must name: the one the counter was written from, or a rule that names that one inside. */
  countRule: string;
  restated: string;
  /** The publisher's own address for one period. `period` has already been checked to be a real date. */
  url: (period: string) => string;
  /** The count for one period as a scaled whole number, or null when the file does not hold that period. */
  count: (text: string, period: string, today: string) => string | null;
};

/**
 * Some signed rules wrap a typeshi rule: they add the source's terms and grade, and name the counting rule and its
 * counter by hash. This returns the outer rule's hash, and only when it names exactly this counter.
 */
export function wrappedBy(signedRuleJson: string, counter: { RULE_HASH: string; CODE_HASH: string }): string {
  const query = JSON.parse(signedRuleJson).query;
  if (query?.typeshi_rule_sha256 !== counter.RULE_HASH || query?.typeshi_counter_sha256 !== counter.CODE_HASH) {
    throw new Error("the signed rule names another counter");
  }
  return bytesToHex(sha256(utf8ToBytes(signedRuleJson)));
}

/** 2026-12-01 for 2026-11-01. */
export function nextMonth(period: string): string {
  const y = Number(period.slice(0, 4)), m = Number(period.slice(5, 7));
  return m === 12 ? `${String(y + 1).padStart(4, "0")}-01-01` : `${period.slice(0, 4)}-${String(m + 1).padStart(2, "0")}-01`;
}

export function nextDay(period: string): string {
  return new Date(Date.parse(`${period}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/** A real calendar day, and the first of the month for a monthly number. */
export function periodValid(period: string, cadence: "day" | "month"): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(period)) return false;
  const t = Date.parse(`${period}T00:00:00Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== period) return false;
  return cadence === "day" || period.endsWith("-01");
}

export function periodOver(period: string, cadence: "day" | "month", today: string): boolean {
  return (cadence === "month" ? nextMonth(period) : nextDay(period)) <= today;
}

/** A count as a whole number in text. The counters here cannot reach the limit today; a later one might. */
export const scaled = (n: number | undefined, decimals: number): string | null => {
  if (n === undefined) return null;
  const whole = Math.round(n * 10 ** decimals);
  if (!Number.isSafeInteger(whole)) throw new Error("count is past what a double holds exactly");
  return String(whole);
};

/** The change in US payroll jobs, in jobs. The rule is Tickerz rule v1 for $JOBS. */
const JOBS: Series = {
  ticker: "JOBS",
  source: "US Bureau of Labor Statistics, series CES0000000001",
  cadence: "month",
  decimals: jobs.DECIMALS,
  countRule: jobs.RULE_HASH,
  restated: "",
  url: () => jobs.FILE + jobs.SERIES,
  count: (text, period, today) => scaled(jobs.count(text, { since: period, today }).get(period), jobs.DECIMALS),
};

/** Building permits filed in New Orleans in one day. The rule's file is 656 KB, so a node asks for one day of it. */
const PERM: Series = {
  ticker: "PERM",
  source: "City of New Orleans, Permits, dataset rcm3-fn58",
  cadence: "day",
  decimals: 0,
  countRule: wrappedBy(permSignedRule, perm),
  restated: "",
  url: (period) => {
    const at = (d: string) => `'${d}T00%3A00%3A00'`;
    return (
      "https://data.nola.gov/resource/rcm3-fn58.json?$select=filingdate" +
      `&$where=filingdate%20%3E%3D%20${at(period)}%20AND%20filingdate%20%3C%20${at(nextDay(period))}` +
      "&$order=filingdate%20DESC&$limit=50000"
    );
  },
  count: (text, period, today) => scaled(perm.count(text, { since: period, today }).get(period), 0),
};

/**
 * Earthquakes of magnitude 5 or more in one month. The rule behind the published number has no typeshi source, so the
 * days come from a counter typeshi wrote from rules/bigquake-days.shi, and the lines below add them up. The Survey's
 * server does the magnitude and type filter; each row is checked again here, so a dropped filter is caught.
 */
const BIGQUAKE: Series = {
  ticker: "BIGQUAKE",
  source: "US Geological Survey, FDSN event service",
  cadence: "month",
  decimals: 0,
  countRule: quakes.RULE_HASH,
  restated: "the counter restates the published rule; it was not written from it",
  url: (period) =>
    "https://earthquake.usgs.gov/fdsnws/event/1/query" +
    `?starttime=${period}T00:00:00&endtime=${nextMonth(period)}T00:00:00&minmagnitude=5&eventtype=earthquake&format=csv`,
  count: (text, period, today) => {
    if (!periodOver(period, "month", today)) return null;
    const lines = text.split(/\r?\n/).filter(Boolean);
    const head = quakes.fields(lines[0] ?? "");
    const mag = head.indexOf("mag"), type = head.indexOf("type");
    if (mag < 0 || type < 0) throw new Error("source_changed_shape");
    for (const line of lines.slice(1)) {
      const f = quakes.fields(line);
      if (!(Number(f[mag]) >= 5) || f[type] !== "earthquake") throw new Error("source_ignored_the_filter");
    }
    let total = 0, days = 0;
    for (const [day, n] of quakes.count(text, { since: period, today })) {
      if (day.slice(0, 7) !== period.slice(0, 7)) continue;
      total += n;
      days++;
    }
    return days === 0 ? null : String(total);
  },
};

export const SERIES: Record<string, Series> = { JOBS, PERM, BIGQUAKE };
