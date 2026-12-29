/*
 * The workflow handler in the CRE test runtime, with the HTTP capability mocked by the real $JOBS 2026-11-01 report
 * saved in test/fixtures (fetched Dec 14 2026). No network, no CRE account. Run: bun test
 */
import { describe, expect } from "bun:test";
import { HttpActionsMock, newTestRuntime, test } from "@chainlink/cre-sdk/test";
import { onTrigger, reportUrl, type Config } from "./workflow";

const config = (await Bun.file(new URL("./config.staging.json", import.meta.url)).json()) as Config;
const saved = await Bun.file(new URL("../../test/fixtures/report-jobs-2026-11-01.json", import.meta.url)).text();
// Saved before envelopes carried provisional_at. The provisional report came out at this time.
const at = '"provisional_at":"2026-12-04T15:10:12.246Z",';
const served = saved.replace("{", "{" + at);

function serve(body: string, statusCode = 200, seen: string[] = []) {
  const http = HttpActionsMock.testInstance();
  http.sendRequest = (req) => {
    seen.push(req.url);
    return { statusCode, body: btoa(body), headers: {} };
  };
  return seen;
}

function run(cfg: Config = config) {
  const runtime = newTestRuntime<Config>(null, {}, cfg);
  return { runtime, out: () => onTrigger(runtime) };
}

describe("tickerz receipt workflow", () => {
  test("returns the verified $JOBS reading for 2026-11-01", () => {
    const seen = serve(served);
    const { runtime, out } = run();
    const reading = JSON.parse(out());
    expect(seen).toEqual(["https://tickerz.com/api/v1/indices/jobs/report?period=2026-11-01"]);
    expect(reading).toEqual({
      ticker: "JOBS",
      period: "2026-11-01",
      value: "-6000",
      decimals: "0",
      unit: "jobs",
      ruleHash: "fa58c024b1fe9b6d85f9784ebbed8c4574c203a4940306369de01a56e54038b3",
      reportHash: "fb86980b13c1bb018c26ce6765eb8ad5579870aeb83b7712bb4517aa743d6535",
      publisher: "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE",
      cosigner: "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3",
    });
    expect(runtime.getLogs().join("\n")).toContain("verified $JOBS 2026-11-01: -6000");
  });

  test("refuses a report whose value was changed after signing", () => {
    const changed = served.replace('"unit":"jobs","value":"-6000"', '"unit":"jobs","value":"60000"');
    expect(changed).not.toBe(served);
    serve(changed);
    expect(run().out).toThrow(/hash mismatch/);
  });

  test("refuses a co-signature that is not shown to be of this number", () => {
    for (const body of [saved, served.replace("2026-12-04T15:10:12.246Z", "2026-12-04T15:10:12.247Z")]) {
      serve(body);
      expect(run().out).toThrow(/not shown to be of this number/);
    }
  });

  test("refuses a report re-signed by a key the market did not pin", () => {
    serve(served);
    expect(run({ ...config, publisher: "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3" }).out).toThrow(/not the pinned publisher/);
  });

  test("refuses a report under a different rule", () => {
    serve(served);
    expect(run({ ...config, ruleHash: "00".repeat(32) }).out).toThrow(/rule hash/);
  });

  test("refuses when Tickerz does not answer 200", () => {
    serve('{"error":"no_report"}', 404);
    expect(run().out).toThrow(/answered 404/);
  });

  test("builds the report URL from a ticker written with a dollar sign", () => {
    expect(reportUrl({ ...config, ticker: "$CPI", api: "https://tickerz.com/api/v1/" })).toBe(
      "https://tickerz.com/api/v1/indices/cpi/report?period=2026-11-01",
    );
  });
});
