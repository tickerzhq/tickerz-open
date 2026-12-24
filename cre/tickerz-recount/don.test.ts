/*
 * When does a value come out of ten nodes? The nodes, their network and the quorum are simulated (testing/don.ts). The
 * handler, the counters, the $JOBS and $BIGQUAKE reports and the publishers' files are the real ones.
 */
import { describe, expect } from "bun:test";
import { test } from "@chainlink/cre-sdk/test";
import type { Envelope } from "../tickerz-receipt/receipt";
import { F, N, quorum, runDon, type Node } from "./testing/don";
import { publisher, read, recounter, sign } from "./testing/reports";
import type { Config } from "./workflow";

const config = JSON.parse(await read("config.staging.json")) as Config;
const jobsReport = await read("../../test/fixtures/report-jobs-2026-11-01.json");
const bls = await read("fixtures/bls-ces-read-2026-12-13.json");
const settlement = await read("fixtures/settlement-jobs-2026-11-01.json");
const quakeReport = await read("fixtures/report-bigquake-2026-11-01.json");
const usgs = await read("fixtures/usgs-2026-11-read-2026-12-23.csv");
const NOW = new Date("2026-12-23T06:00:00Z");

/** SIMULATED revision: the November level goes from 159209 to 159230 thousand, so the change becomes 15,000. */
const revised = bls.replace('"value":"159209"', '"value":"159230"');
if (revised === bls) throw new Error("the revision did not apply");

const honest: Node = { report: jobsReport, settlement, source: bls };
const crowd = (k: number, odd: Node, rest: Node = honest): Node[] => Array.from({ length: N }, (_, i) => (i < k ? odd : rest));
const short = (o: { answer: { safe: string; value: string; reason: string } }) => (o.answer.safe === "yes" ? o.answer.value : o.answer.reason);

describe("ten nodes, at most three faulty", () => {
  test("the quorum is 7", () => {
    expect(quorum(N, F)).toBe(7);
  });

  test("all honest: the value comes out, counted ten times", () => {
    const o = runDon(config, crowd(0, honest), NOW);
    expect(o.agreed).toBe(10);
    expect(o.answer).toMatchObject({ safe: "yes", value: "-6000", reported: "-6000", recounted: "-6000", unit: "jobs", reason: "", also: "" });
  });

  const sweep = (name: string, odd: Node, want: (k: number) => string) => {
    for (let k = 0; k <= N; k++) test(`${name}: ${k} of 10 gives ${want(k)}`, () => expect(short(runDon(config, crowd(k, odd), NOW))).toBe(want(k)));
  };

  // Liars who agree with each other, the worst case: they claim every check passed for another number.
  sweep("nodes that lie together", { ...honest, lie: (v) => ({ ...v, value: "60000", reported: "60000", recounted: "60000" }) },
    (k) => (k <= 3 ? "-6000" : k <= 6 ? "nodes_disagree" : "60000"));

  // The publisher revises its file while the nodes are reading it.
  sweep("nodes that read after a revision", { report: jobsReport, settlement, source: revised },
    (k) => (k <= 3 ? "-6000" : k <= 6 ? "nodes_disagree" : "source_differs_from_report"));

  // Slow: the publisher did not answer that node in time. It says so, and does not guess.
  sweep("nodes whose source request times out", { report: jobsReport, settlement, source: null },
    (k) => (k <= 3 ? "-6000" : k <= 6 ? "nodes_disagree" : "source_unavailable"));

  sweep("nodes that never answer", { ...honest, silent: true }, (k) => (k <= 3 ? "-6000" : "nodes_disagree"));

  test("three faults of three kinds at once still give the value", () => {
    const nodes = crowd(0, honest);
    nodes[0] = { report: jobsReport, settlement, source: revised };
    nodes[4] = { report: null, source: null };
    nodes[9] = { ...honest, lie: (v) => ({ ...v, value: "1" }) };
    expect(short(runDon(config, nodes, NOW))).toBe("-6000");
  });

  test("a fourth fault of any kind stops it", () => {
    const nodes = crowd(3, { report: jobsReport, settlement, source: revised });
    nodes[9] = { ...honest, silent: true };
    const o = runDon(config, nodes, NOW);
    expect(o.agreed).toBe(6);
    expect(o.answer).toMatchObject({ safe: "no", value: "", reason: "nodes_disagree" });
  });
});

describe("a wrong Tickerz report", () => {
  // Signed with test keys: a report that passes every signature check and says 60,000 when the file says minus 6,000.
  const testConfig: Config = { ...config, keys: { publisher: publisher.by, cosigners: [recounter.by] } };
  const real = JSON.parse(jobsReport) as Envelope;
  const wrong = JSON.stringify(sign({ value: "60000" }, real));

  test("is caught by all ten nodes, with both numbers", () => {
    const o = runDon(testConfig, crowd(0, honest, { report: wrong, source: bls }), NOW);
    expect(o.answer).toMatchObject({ safe: "no", value: "", reported: "60000", recounted: "-6000", reason: "source_differs_from_report", also: "" });
    expect(o.answer.why).toContain("Signed report: 60000. Counted from the source now: -6000.");
    expect(o.answer.why).toContain("cannot tell which");
  });

  test("the same report with the right number, signed the same way, passes: the number is what was wrong", () => {
    const right = JSON.stringify(sign({}, real));
    expect(short(runDon(testConfig, crowd(0, honest, { report: right, source: bls }), NOW))).toBe("-6000");
  });

  test("Tickerz showing different nodes different signed numbers cannot settle either one", () => {
    const right = JSON.stringify(sign({}, real));
    const o = runDon(testConfig, crowd(5, { report: wrong, source: bls }, { report: right, source: bls }), NOW);
    expect(short(o)).toBe("nodes_disagree");
  });
});

describe("the earthquake dispute, on real files", () => {
  const quakes: Config = { ...config, ask: { ticker: "BIGQUAKE", period: "2026-11-01" } };

  test("ten nodes agree that the count moved from 161 to 156, and refuse", () => {
    const o = runDon(quakes, crowd(0, honest, { report: quakeReport, source: usgs }), NOW);
    expect(o.agreed).toBe(10);
    expect(o.answer).toMatchObject({
      safe: "no", value: "", reported: "161", recounted: "156", reason: "source_differs_from_report",
      also: "still_provisional,not_settleable,not_cosigned,rule_restated",
    });
  });
});
