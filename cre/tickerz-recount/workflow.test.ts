/*
 * The counters, the verdict and the two handlers, on saved publisher files and saved signed reports. No network, no
 * CRE account. One node here; the ten node test is don.test.ts.
 */
import { describe, expect } from "bun:test";
import { HttpActionsMock, newTestRuntime, test } from "@chainlink/cre-sdk/test";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { Envelope } from "../tickerz-receipt/receipt";
import * as jobs from "../../oracle/src/data/typeshi/jobs.count";
import * as perm from "../../oracle/src/data/typeshi/factory/perm.count";
import * as quakes from "./rules/bigquake-days.count";
import { nextDay, nextMonth, periodValid, SERIES } from "./series";
import { publisher, read, recounter, sign } from "./testing/reports";
import { explain, judge, type Verdict } from "./verdict";
import { onQuestion, onSchedule, reportUrl, type Config } from "./workflow";

const config = JSON.parse(await read("config.staging.json")) as Config;
const files = {
  jobsReport: await read("../../test/fixtures/report-jobs-2026-11-01.json"),
  bls: await read("fixtures/bls-ces-read-2026-12-13.json"),
  quakeReport: await read("fixtures/report-bigquake-2026-11-01.json"),
  usgs: await read("fixtures/usgs-2026-11-read-2026-12-23.csv"),
  permReport: await read("fixtures/report-perm-2026-12-17.json"),
  nola: await read("fixtures/nola-permits-2026-12-17-read-2026-12-23.json"),
  nolaNov: await read("fixtures/nola-permits-2026-11-02-read-2026-12-23.json"),
};
const TODAY = "2026-12-23";
const sha = (s: string) => bytesToHex(sha256(utf8ToBytes(s)));

/** CRE refuses an HTTP answer over 250 KB (service quotas, Dec 11 2026), so the mock does too. */
function serve(report: string | null, source: string | null, seen: string[] = []) {
  HttpActionsMock.testInstance().sendRequest = (req) => {
    seen.push(req.url);
    const body = req.url.startsWith(config.api) ? report : source;
    if (body === null) return { statusCode: 503, body: "", headers: {} };
    if (Buffer.byteLength(body) > 250_000) throw new Error("response over the CRE limit");
    return { statusCode: 200, body: Buffer.from(body, "utf8").toString("base64"), headers: {} };
  };
  return seen;
}
const runtime = (cfg = config) => newTestRuntime<Config>(null, { timeProvider: () => Date.parse(`${TODAY}T06:00:00Z`) }, cfg);
const question = (q: unknown) => ({ input: new TextEncoder().encode(typeof q === "string" ? q : JSON.stringify(q)) }) as Parameters<typeof onQuestion>[1];
const askHttp = (q: unknown, cfg = config) => JSON.parse(onQuestion(runtime(cfg), question(q)));

describe("counting the publisher's own file", () => {
  test("each counter's code matches the rule hash it carries", () => {
    for (const c of [jobs, perm, quakes]) expect(sha(c.RULE_JSON)).toBe(c.RULE_HASH);
  });
  test("payrolls: 159209 less 159215 thousand is minus 6,000 jobs", () => {
    expect(SERIES.JOBS.count(files.bls, "2026-11-01", TODAY)).toBe("-6000");
  });
  test("New Orleans permits: 13 on Dec 17 and 46 on Nov 2 2026", () => {
    expect(SERIES.PERM.count(files.nola, "2026-12-17", TODAY)).toBe("13");
    expect(SERIES.PERM.count(files.nolaNov, "2026-11-02", TODAY)).toBe("46");
  });
  test("earthquakes: 156 in November 2026, as the Survey listed them on Dec 23", () => {
    expect(SERIES.BIGQUAKE.count(files.usgs, "2026-11-01", TODAY)).toBe("156");
    expect(files.usgs.trim().split("\n").length - 1).toBe(156);
  });
  test("a period that is not over has no count", () => {
    expect(SERIES.PERM.count(files.nola, "2026-12-17", "2026-12-17")).toBeNull();
    expect(SERIES.BIGQUAKE.count(files.usgs, "2026-11-01", "2026-11-30")).toBeNull();
  });
  test("a row the server should have filtered out is an error, not a count", () => {
    const lines = files.usgs.split("\n");
    const small = lines[1].split(",");
    small[4] = "4.9";
    expect(() => SERIES.BIGQUAKE.count([lines[0], small.join(","), ...lines.slice(2)].join("\n"), "2026-11-01", TODAY)).toThrow("source_ignored_the_filter");
  });
  test("dates", () => {
    expect([nextMonth("2026-12-01"), nextMonth("2026-11-01"), nextDay("2026-12-31")]).toEqual(["2027-01-01", "2026-12-01", "2027-01-01"]);
    expect([periodValid("2026-02-30", "day"), periodValid("2026-11-02", "month"), periodValid("2026-11-01", "month"), periodValid("x", "day")]).toEqual([false, false, true, false]);
  });
});

describe("the verdict", () => {
  const pin = config.pins[0];
  const jobsRead = { reportText: files.jobsReport, sourceText: files.bls, today: TODAY };
  const testKeys = { publisher: publisher.by, cosigners: [recounter.by] };
  const real = JSON.parse(files.jobsReport) as Envelope;
  const signed = (change: Parameters<typeof sign>[0]): Verdict =>
    judge(SERIES.JOBS, "2026-11-01", pin, testKeys, { ...jobsRead, reportText: JSON.stringify(sign(change, real)) });

  test("a value when everything agrees", () => {
    expect(judge(SERIES.JOBS, "2026-11-01", pin, config.keys, jobsRead)).toMatchObject({ safe: "yes", value: "-6000", reason: "" });
  });

  const cases: [string, () => Verdict, Partial<Verdict>][] = [
    ["wrong_period", () => signed({ period: "2026-10-01" }), { reason: "wrong_period", also: "" }],
    ["wrong_rule", () => signed({ rule: { hash: "00".repeat(32), version: 2 } }), { reason: "wrong_rule", also: "", reported: "-6000", recounted: "-6000" }],
    ["still_provisional", () => signed({ status: "provisional" }), { reason: "still_provisional", also: "" }],
    ["not_settleable", () => signed({ settleable: false }), { reason: "not_settleable", also: "" }],
    ["source_differs_from_report", () => signed({ value: "-7000" }), { reason: "source_differs_from_report", reported: "-7000", recounted: "-6000" }],
    ["source_unavailable", () => judge(SERIES.JOBS, "2026-11-01", pin, config.keys, { ...jobsRead, sourceText: null }), { reason: "source_unavailable", reported: "-6000", recounted: "" }],
    ["source_unavailable for a refusal inside a 200", () => judge(SERIES.JOBS, "2026-11-01", pin, config.keys, { ...jobsRead, sourceText: '{"status":"REQUEST_NOT_PROCESSED"}' }), { reason: "source_unavailable" }],
    ["period_not_in_source", () => judge(SERIES.JOBS, "2026-11-01", pin, config.keys, { ...jobsRead, today: "2026-11-30" }), { reason: "period_not_in_source" }],
    ["report_unavailable", () => judge(SERIES.JOBS, "2026-11-01", pin, config.keys, { ...jobsRead, reportText: "<html>" }), { reason: "report_unavailable", recounted: "-6000" }],
    ["bad_signature for a number changed after signing, which is not shown", () => judge(SERIES.JOBS, "2026-11-01", pin, config.keys, { ...jobsRead, reportText: files.jobsReport.replace('"unit":"jobs","value":"-6000"', '"unit":"jobs","value":"60000"') }), { reason: "bad_signature", reported: "" }],
    ["bad_signature for another key", () => judge(SERIES.JOBS, "2026-11-01", pin, testKeys, jobsRead), { reason: "bad_signature" }],
    ["not_cosigned", () => judge(SERIES.JOBS, "2026-11-01", pin, { ...config.keys, cosigners: [] }, jobsRead), { reason: "not_cosigned" }],
  ];
  for (const [name, make, want] of cases) test(name, () => {
    const v = make();
    expect(v).toMatchObject({ safe: "no", value: "", ...want });
    expect(explain(v)).toStartWith("Do not settle on $JOBS 2026-11-01:");
  });

  test("every field is a string, so nodes can compare the whole answer", () => {
    for (const v of Object.values(signed({}))) expect(typeof v).toBe("string");
  });
});

describe("the handlers", () => {
  test("the schedule reads the report and the publisher, two requests", () => {
    const seen = serve(files.jobsReport, files.bls);
    expect(JSON.parse(onSchedule(runtime()))).toMatchObject({ safe: "yes", value: "-6000", written: "" });
    expect(seen).toEqual([
      "https://tickerz.com/api/v1/indices/jobs/report?period=2026-11-01",
      "https://api.bls.gov/publicAPI/v1/timeseries/data/CES0000000001",
    ]);
  });

  test("an agent asks over HTTP and gets a value", () => {
    serve(files.jobsReport, files.bls);
    const a = askHttp({ ticker: "$jobs", period: "2026-11-01" });
    expect(a).toMatchObject({ safe: "yes", value: "-6000" });
    expect(a.why).toBe("$JOBS 2026-11-01 is -6000 (decimals 0, jobs). The nodes counted it from the source and the signed report says the same.");
  });

  test("an agent asks about the November earthquakes and is told no, with both numbers", () => {
    serve(files.quakeReport, files.usgs);
    const a = askHttp({ ticker: "BIGQUAKE", period: "2026-11-01" });
    expect(a).toMatchObject({ safe: "no", value: "", reported: "161", recounted: "156", reason: "source_differs_from_report" });
  });

  test("New Orleans: the numbers agree and it still says no, because the live report names another rule", () => {
    serve(files.permReport, files.nola);
    expect(askHttp({ ticker: "PERM", period: "2026-12-17" })).toMatchObject({
      safe: "no", reported: "13", recounted: "13", reason: "wrong_rule", also: "still_provisional,not_settleable,not_cosigned",
    });
  });

  test("a question outside the pins reads nothing", () => {
    const seen = serve(files.jobsReport, files.bls);
    for (const q of [{ ticker: "CPI", period: "2026-11-01" }, { ticker: "JOBS", period: "2026-11-02" }, { ticker: "JOBS" }, "not json", "null", { ticker: "constructor", period: "2026-11-01" }]) {
      expect(askHttp(q)).toMatchObject({ safe: "no", reason: "not_pinned", value: "" });
    }
    expect(seen).toEqual([]);
  });

  test("a file over CRE's 250 KB limit is a refusal, which is why permits are read one day at a time", () => {
    serve(files.permReport, files.nola + " ".repeat(260_000));
    expect(askHttp({ ticker: "PERM", period: "2026-12-17" }).also).toContain("source_unavailable");
  });

  test("the fixtures fit the limit", () => {
    for (const f of [files.bls, files.usgs, files.nola, files.nolaNov]) expect(Buffer.byteLength(f)).toBeLessThan(250_000);
  });

  test("the report address", () => {
    expect(reportUrl("https://tickerz.com/api/v1/", "CPI", "2026-11-01")).toBe("https://tickerz.com/api/v1/indices/cpi/report?period=2026-11-01");
  });
});
