/*
 * The counters, the verdict and the two handlers, on saved publisher files and saved signed reports. No network, no
 * CRE account. One node here; the ten node test is don.test.ts.
 */
import { describe, expect } from "bun:test";
import { HttpActionsMock, newTestRuntime, test } from "@chainlink/cre-sdk/test";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { canonicalJson, type Envelope } from "../tickerz-receipt/receipt";
import * as jobs from "../../oracle/src/data/typeshi/jobs.count";
import * as perm from "../../oracle/src/data/typeshi/factory/perm.count";
import * as quakes from "./rules/bigquake-days.count";
import { nextDay, nextMonth, periodValid, scaled, SERIES, wrappedBy, type Series } from "./series";
import { SIGNED_RULE_JSON } from "./rules/perm-signed-rule";
import { publisher, read, recounter, sign, signHash } from "./testing/reports";
import { explain, judge, type Verdict } from "./verdict";
import { onQuestion, onSchedule, reportUrl, type Config } from "./workflow";

const config = JSON.parse(await read("config.staging.json")) as Config;
const files = {
  jobsReport: await read("../../test/fixtures/report-jobs-2026-11-01.json"),
  settlement: await read("fixtures/settlement-jobs-2026-11-01.json"),
  bls: await read("fixtures/bls-ces-read-2026-12-13.json"),
  quakeReport: await read("fixtures/report-bigquake-2026-11-01.json"),
  usgs: await read("fixtures/usgs-2026-11-read-2026-12-23.csv"),
  permReport: await read("fixtures/report-perm-2026-12-17.json"),
  nola: await read("fixtures/nola-permits-2026-12-17-read-2026-12-23.json"),
  nolaLater: await read("fixtures/nola-permits-2026-12-17-read-2026-12-23-later.json"),
  nolaNov: await read("fixtures/nola-permits-2026-11-02-read-2026-12-23.json"),
};
const TODAY = "2026-12-23";
const sha = (s: string) => bytesToHex(sha256(utf8ToBytes(s)));

/** CRE refuses an HTTP answer over 250 KB (service quotas, Dec 11 2026), so the mock does too. */
function serve(report: string | null, source: string | null, seen: string[] = []) {
  HttpActionsMock.testInstance().sendRequest = (req) => {
    seen.push(req.url);
    expect(req.timeout?.seconds).toBe(10n);
    const body = req.url.includes("/build?") ? files.settlement : req.url.startsWith(config.api) ? report : source;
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
  test("the signed permits rule hashes to the name in the real signed report, and names this counter inside", () => {
    const named = JSON.parse(files.permReport).report.rule.hash;
    expect(wrappedBy(SIGNED_RULE_JSON, perm)).toBe(named);
    expect(SERIES.PERM.countRule).toBe(named);
    expect(named).not.toBe(perm.RULE_HASH);
  });
  test("a signed rule that names another rule or another counter is not followed", () => {
    const other = "00".repeat(32);
    expect(() => wrappedBy(SIGNED_RULE_JSON, { ...perm, RULE_HASH: other })).toThrow("names another counter");
    expect(() => wrappedBy(SIGNED_RULE_JSON, { ...perm, CODE_HASH: other })).toThrow("names another counter");
    expect(() => wrappedBy(jobs.RULE_JSON, jobs)).toThrow("names another counter");
    // One changed word gives another name, so a report under the real rule no longer matches.
    expect(wrappedBy(SIGNED_RULE_JSON.replace("City of New Orleans", "City of New York"), perm)).not.toBe(SERIES.PERM.countRule);
  });
  test("payrolls: 159209 less 159215 thousand is minus 6,000 jobs", () => {
    expect(SERIES.JOBS.count(files.bls, "2026-11-01", TODAY)).toBe("-6000");
  });
  test("New Orleans permits: 13 on Dec 17, 17 once the city added more, and 46 on Nov 2 2026", () => {
    expect(SERIES.PERM.count(files.nola, "2026-12-17", TODAY)).toBe("13");
    expect(SERIES.PERM.count(files.nolaLater, "2026-12-17", TODAY)).toBe("17");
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
  const [head, first, ...rest] = files.usgs.trim().split("\n");
  test("a row the server should have filtered out is an error, not a count", () => {
    for (const [was, odd] of [[",5,mb,", ",4.9,mb,"], [",earthquake,", ",nuclear explosion,"]]) {
      const row = first.replace(was, odd);
      expect(row).not.toBe(first);
      expect(() => SERIES.BIGQUAKE.count([head, row, ...rest].join("\n"), "2026-11-01", TODAY)).toThrow("source_ignored_the_filter");
    }
  });
  test("a list with no earthquakes in the month has no count, not a zero", () => {
    expect(SERIES.BIGQUAKE.count(head, "2026-11-01", TODAY)).toBeNull();
  });
  test("an earthquake in the next month is not added to this one", () => {
    const later = first.replace(/^2026-11-\d\d/, "2026-12-01");
    expect(later).not.toBe(first);
    expect(SERIES.BIGQUAKE.count([head, later, first, ...rest].join("\n"), "2026-11-01", TODAY)).toBe("156");
  });
  test("a count past what a double holds exactly is an error, not a rounded number", () => {
    expect(scaled(2 ** 53 - 1, 0)).toBe("9007199254740991");
    expect(() => scaled(2 ** 53, 0)).toThrow("count is past what a double holds exactly");
  });
  test("dates", () => {
    expect([nextMonth("2026-12-01"), nextMonth("2026-11-01"), nextDay("2026-12-31")]).toEqual(["2027-01-01", "2026-12-01", "2027-01-01"]);
    expect([periodValid("2026-02-30", "day"), periodValid("2026-11-02", "month"), periodValid("2026-11-01", "month"), periodValid("x", "day")]).toEqual([false, false, true, false]);
  });
});

describe("the verdict", () => {
  const pin = config.pins[0];
  const jobsRead = { reportText: files.jobsReport, sourceText: files.bls, settlementText: files.settlement, today: TODAY };
  const testKeys = { publisher: publisher.by, cosigners: [recounter.by] };
  const real = JSON.parse(files.jobsReport) as Envelope;
  const signed = (change: Parameters<typeof sign>[0]): Verdict =>
    judge(SERIES.JOBS, "2026-11-01", pin, testKeys, { ...jobsRead, reportText: JSON.stringify(sign(change, real)) });

  test("a value when everything agrees", () => {
    expect(judge(SERIES.JOBS, "2026-11-01", pin, config.keys, jobsRead)).toMatchObject({ safe: "yes", value: "-6000", reason: "" });
  });

  /** The test publisher's own report, changed after signing by hand. */
  const tampered = (change: (env: Envelope) => void): Verdict => {
    const env = sign({}, real);
    change(env);
    return judge(SERIES.JOBS, "2026-11-01", pin, testKeys, { ...jobsRead, reportText: JSON.stringify(env) });
  };
  /** A provisional report, and a final one that names it. `odd` changes the final one, `named` the provisional one. */
  const pair = (named: Parameters<typeof sign>[0], odd: Parameters<typeof sign>[0] = {}): Verdict => {
    const first = sign({ status: "provisional", published_at: "2026-12-04T15:10:12.246Z", ...named }, real);
    const final = sign({ finalizes: first.hash, ...odd }, real);
    return judge(SERIES.JOBS, "2026-11-01", pin, testKeys, {
      ...jobsRead, reportText: JSON.stringify(final), settlementText: JSON.stringify({ decision: { evidence: { provisional: first } } }),
    });
  };
  const other = "00".repeat(32);
  const counting = (count: string): Series => ({ ...SERIES.JOBS, count: () => count });

  test("a final report and the provisional one it names, signed here the way Tickerz signs them, give the value", () => {
    expect(pair({})).toMatchObject({ safe: "yes", value: "-6000" });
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
    ["bad_signature for a changed report with its hash made right and the old signature", () => tampered((env) => {
      env.report.value = "60000";
      env.hash = sha(canonicalJson(env.report));
    }), { reason: "bad_signature", reported: "" }],
    ["bad_signature when only the report names another publisher", () => signed({ publisher: recounter.by }), { reason: "bad_signature", reported: "" }],
    ["bad_signature when only the signature is by another key, and valid", () => tampered((env) => { env.signature = signHash(recounter, "tickerz-report-v1:", env.hash); }), { reason: "bad_signature", reported: "" }],
    ["not_cosigned for bad bytes under the pinned recount key's name", () => tampered((env) => { env.cosignatures = [{ by: recounter.by, signature: env.signature.signature }]; }), { reason: "not_cosigned", also: "" }],
    ["not_cosigned for a valid co-signature by a key nobody pinned", () => tampered((env) => { env.cosignatures = [signHash(publisher, "tickerz-cosign-v1:", env.hash)]; }), { reason: "not_cosigned", also: "" }],
    ...[{}, [null], "x", [{}]].map((odd): [string, () => Verdict, Partial<Verdict>] =>
      [`not_cosigned, and no error, when the co-signatures are ${JSON.stringify(odd)}`, () => tampered((env) => { env.cosignatures = odd as never; }), { reason: "not_cosigned", also: "" }]),
    ...["", " ", "-6000.0", [], ["-6000"], -6000, null].map((odd): [string, () => Verdict, Partial<Verdict>] =>
      [`report_unavailable for a signed value that is ${JSON.stringify(odd)}, not a whole number as text`, () => pair({ value: odd as never }, { value: odd as never }), { reason: "report_unavailable", also: "", reported: "", recounted: "-6000" }]),
    ["cosign_unmatched when the co-signature is on another number's report", () => pair({ ticker: "LAYOFFS", period: "2026-01-01", value: "999" }), { reason: "cosign_unmatched", also: "" }],
    ["cosign_unmatched when only the value changed between the two reports", () => pair({ value: "-7000" }), { reason: "cosign_unmatched", also: "" }],
    ["cosign_unmatched when the first report was not provisional", () => pair({ status: "corrected" }), { reason: "cosign_unmatched", also: "" }],
    ["cosign_unmatched when Tickerz shows another provisional report than the one named", () => pair({}, { finalizes: other }), { reason: "cosign_unmatched", also: "" }],
    ["cosign_unmatched when the provisional report cannot be read", () => judge(SERIES.JOBS, "2026-11-01", pin, config.keys, { ...jobsRead, settlementText: null }), { reason: "cosign_unmatched", also: "" }],
    ["wrong_period for another ticker", () => signed({ ticker: "UNEMP" }), { reason: "wrong_period", also: "" }],
    ["wrong_rule when the market pinned another rule than the report and the counter", () => judge(SERIES.JOBS, "2026-11-01", { ...pin, ruleHash: other }, config.keys, jobsRead), { reason: "wrong_rule", also: "" }],
    ["wrong_rule when the counter was written from another rule than the pin and the report", () => judge({ ...SERIES.JOBS, countRule: other }, "2026-11-01", pin, config.keys, jobsRead), { reason: "wrong_rule", also: "" }],
    ["wrong_rule for other decimals, which would move the point", () => signed({ decimals: 2 }), { reason: "wrong_rule", also: "" }],
    ["not_settleable when the report does not say", () => signed({ settleable: undefined }), { reason: "not_settleable", also: "" }],
    ["period_not_in_source for an open period, whatever the counter says", () => judge(counting("-6000"), "2026-11-01", pin, config.keys, { ...jobsRead, today: "2026-11-30" }), { reason: "period_not_in_source", also: "", recounted: "" }],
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
  test("the schedule reads the report and the publisher, and the provisional report behind the final one", () => {
    const seen = serve(files.jobsReport, files.bls);
    expect(JSON.parse(onSchedule(runtime()))).toMatchObject({ safe: "yes", value: "-6000", written: "" });
    expect(seen).toEqual([
      "https://tickerz.com/api/v1/indices/jobs/report?period=2026-11-01",
      "https://api.bls.gov/publicAPI/v1/timeseries/data/CES0000000001",
      `https://tickerz.com/api/v1/indices/jobs/build?period=2026-11-01&rule=${config.pins[0].ruleHash}&above=0`,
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

  test("an answer that is not a 200 is not read, even when its body looks right", () => {
    serve(files.jobsReport, files.bls);
    const http = HttpActionsMock.testInstance(), answer = http.sendRequest!;
    http.sendRequest = (req) => ({ ...answer(req), statusCode: req.url.startsWith(config.api) ? 200 : 503 });
    expect(askHttp({ ticker: "JOBS", period: "2026-11-01" })).toMatchObject({ safe: "no", reason: "source_unavailable", also: "", recounted: "" });
  });

  test("New Orleans: the counter is the one the signed rule names inside, and the report is still not settled on", () => {
    serve(files.permReport, files.nola);
    expect(askHttp({ ticker: "PERM", period: "2026-12-17" })).toMatchObject({
      safe: "no", reported: "13", recounted: "13", reason: "still_provisional", also: "not_settleable,not_cosigned",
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
    expect(askHttp({ ticker: "PERM", period: "2026-12-17" })).toMatchObject({ safe: "no", reason: "source_unavailable", recounted: "" });
  });

  test("the fixtures fit the limit", () => {
    for (const f of [files.settlement, files.jobsReport, files.bls, files.usgs, files.nola, files.nolaNov]) expect(Buffer.byteLength(f)).toBeLessThan(250_000);
  });

  test("the report address", () => {
    expect(reportUrl("https://tickerz.com/api/v1/", "CPI", "2026-11-01")).toBe("https://tickerz.com/api/v1/indices/cpi/report?period=2026-11-01");
  });
});
