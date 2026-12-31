/* The workflow in CRE's test runtime, fed the real response for US unemployment, October 2026, saved Dec 31 2026. No network. */
import { describe, expect, test as plain } from "bun:test";
import { EvmMock, HttpActionsMock, newTestRuntime, REPORT_METADATA_HEADER_LENGTH, test } from "@chainlink/cre-sdk/test";
import { bytesToHex, decodeFunctionData, encodeAbiParameters, hexToBytes, parseAbiParameters, type Hex } from "viem";
import { OFFICIAL_NUMBER_MARKET_ABI } from "../contracts/abi/OfficialNumberMarket";
import { answerUrl, configSchema, encodeResult, judge, onSchedule, scaled, termsHash, type Config } from "./workflow";

const file = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
const saved = await file("./fixtures/response-unemp-2026-10-01.json");
const config = configSchema.parse(JSON.parse(await file("./config.staging.json")));
const NOW = Date.parse("2026-12-31T12:00:00Z");
const SEPOLIA = 16015286601757825753n, MARKET = `0x${"4d".repeat(20)}` as Hex;
const HASH = "7955005338e465a34a065b1e8c448d70e7aaceeabef6da0957d6d29b25e629f8";
const onchain: Config = { ...config, evm: { chainSelectorName: "ethereum-testnet-sepolia", marketAddress: MARKET, gasLimit: "500000" } };

/** The saved answer with one thing changed. */
const change = (edit: (decision: any) => void) => {
  const answer = JSON.parse(saved);
  edit(answer.decision);
  return JSON.stringify(answer);
};

const serve = (body = saved, statusCode = 200) => {
  const seen: string[] = [];
  HttpActionsMock.testInstance().sendRequest = (req) => {
    seen.push(req.url);
    return { statusCode, body: Buffer.from(body).toString("base64"), headers: {} };
  };
  return seen;
};
const run = (cfg: Config = config) => JSON.parse(onSchedule(newTestRuntime<Config>(null, { timeProvider: () => NOW }, cfg)));

type Reply = { txStatus: "TX_STATUS_SUCCESS" | "TX_STATUS_REVERTED"; receiverContractExecutionStatus?: "RECEIVER_CONTRACT_EXECUTION_STATUS_REVERTED"; txHash?: string };
function chain(open: boolean, reply: Reply = { txStatus: "TX_STATUS_SUCCESS", txHash: Buffer.alloc(32, 0xab).toString("base64") }) {
  const seen: { asked?: readonly unknown[]; sent?: Hex } = {};
  const evm = EvmMock.testInstance(SEPOLIA);
  evm.callContract = (req) => {
    seen.asked = decodeFunctionData({ abi: OFFICIAL_NUMBER_MARKET_ABI, data: bytesToHex(req.call!.data) }).args;
    return { data: Buffer.from(hexToBytes(encodeAbiParameters(parseAbiParameters("bool"), [open]))).toString("base64") };
  };
  evm.writeReport = (req) => {
    seen.sent = bytesToHex(req.report!.rawReport.slice(REPORT_METADATA_HEADER_LENGTH));
    return reply;
  };
  return seen;
}

describe("with no contract", () => {
  test("answers from the signed number and writes nothing", () => {
    const seen = serve();
    expect(run()).toEqual({ state: "resolved", why: "", value: "41", reportHash: HASH, outcome: "yes", tx: "" });
    expect(seen).toEqual([`https://tickerz.com/api/indices/unemp/build?period=2026-10-01&rule=${config.market.ruleHash}&above=4.0`]);
  });
  test("waits when the source has not resolved", () => {
    serve(change((d) => { d.state = "awaiting_recount"; }));
    expect(run()).toMatchObject({ state: "waiting", why: "awaiting_recount", outcome: "" });
  });
  test("stops when the source does not answer", () => {
    serve("{}", 503);
    expect(run).toThrow(/answered 503/);
  });
});

describe("what a node refuses", () => {
  const says = (body: string, m: Partial<Config["market"]> = {}, now = NOW) => judge(body, { ...config.market, ...m }, config.keys, now);

  plain("a number changed after it was signed", () => {
    expect(() => says(change((d) => { d.evidence.final.report.value = "39"; d.result = "no"; }))).toThrow(/hash mismatch/);
  });
  plain("a source whose answer is not what its signed number says", () => {
    expect(() => says(change((d) => { d.result = "no"; }))).toThrow(/source says no, the signed number says yes/);
  });
  plain("a report that is not final", () => {
    expect(() => says(change((d) => { d.evidence.final = d.evidence.provisional; }))).toThrow(/not final/);
  });
  plain("a report with no public recount signature", () => {
    expect(() => says(change((d) => { d.evidence.final.cosignatures = []; }))).toThrow(/no valid co-signature/);
  });
  plain("a final report the recount has not signed itself, whatever the source says", () => {
    expect(says(change((d) => { delete d.evidence.final.final_cosignature; }))).toMatchObject({ state: "waiting", why: "awaiting_recount" });
    const first = JSON.parse(saved).decision.evidence.final.cosignatures[0];
    expect(() => says(change((d) => { d.evidence.final.final_cosignature = first; }))).toThrow(/signature on the final report is not valid/);
    expect(() => says(change((d) => { d.evidence.final.final_cosignature = d.evidence.final.signature; }))).toThrow(/signature on the final report is not valid/);
  });
  plain("a key the market did not pin", () => {
    expect(() => judge(saved, config.market, { ...config.keys, publisher: config.keys.recount[0] }, NOW)).toThrow(/not the pinned publisher/);
  });
  plain("another period, rule or number of decimals", () => {
    expect(() => says(saved, { period: "2026-11-01" })).toThrow(/period/);
    expect(() => says(saved, { ruleHash: "00".repeat(32) })).toThrow(/rule hash/);
    expect(() => says(saved, { decimals: 2 })).toThrow(/decimals/);
  });
  plain("an answer with no decision or no report in it", () => {
    expect(() => says("{}")).toThrow(/no decision/);
    expect(() => says(change((d) => { d.evidence = {}; }))).toThrow(/no final report/);
  });
  plain("to answer before the signed time plus a day and five minutes, whatever the source says", () => {
    const signed = Date.parse("2026-11-07T15:10:12.513Z"), wait = (24 * 60 + 5) * 60_000;
    expect(says(saved, {}, signed + wait - 1)).toMatchObject({ state: "waiting", why: "too_early" });
    expect(says(saved, {}, signed + wait).state).toBe("resolved");
  });
});

describe("the line", () => {
  plain("equal is no, one below is yes", () => {
    const at = (above: string, result: string) => judge(change((d) => { d.result = result; }), { ...config.market, above }, config.keys, NOW).outcome;
    expect(at("4.1", "no")).toBe("no");
    expect(at("4.0", "yes")).toBe("yes");
  });
  plain("is scaled exactly and never rounded", () => {
    expect([scaled("4.1", 1), scaled("4", 1), scaled("-0.25", 2), scaled("0", 0)]).toEqual([41n, 40n, -25n, 0n]);
    expect(() => scaled("4.05", 1)).toThrow(/more than 1 decimals/);
  });
  plain("the config refuses a line or ticker that is not plain", () => {
    for (const bad of [{ above: "1e3" }, { above: "4&x=1" }, { above: "04" }, { above: "9223372036854775808" }, { above: "4.05" }, { above: "4.00" }, { above: "922337203685477580.8" }, { above: "10000000", decimals: 12 }, { period: "2026-13-45" }, { period: "2026-02-30" }, { ticker: "../x" }, { period: "2026-11" }]) {
      expect(configSchema.safeParse({ ...config, market: { ...config.market, ...bad } }).success).toBe(false);
    }
    for (const good of ["9223372036854775807", "-9223372036854775808", "0", "-6000"]) {
      expect(configSchema.safeParse({ ...config, market: { ...config.market, above: good, decimals: 0 } }).success).toBe(true);
    }
    expect(configSchema.safeParse({ ...config, market: { ...config.market, above: "9223372036854775808", decimals: 0 } }).success).toBe(false);
  });
  plain("the address asked is built from the market's own terms", () => {
    expect(answerUrl("https://tickerz.com/api/", { ...config.market, ticker: "JOBS", above: "-0.5" })).toContain("/api/indices/jobs/build?period=2026-10-01&");
  });
});

describe("with a contract", () => {
  const terms = termsHash(config.market, 11155111n, MARKET);

  test("asks the market first, then sends the number, the report and the market's terms", () => {
    serve();
    const seen = chain(true);
    expect(run(onchain)).toMatchObject({ outcome: "yes", tx: `0x${"ab".repeat(32)}` });
    expect(seen.asked).toEqual([0n, terms]);
    expect(seen.sent).toBe(encodeResult(config.market, terms, { state: "resolved", why: "", value: "41", reportHash: HASH, outcome: "yes" }));
  });
  test("reads nothing and writes nothing when the market cannot be resolved", () => {
    const http = serve(), seen = chain(false);
    expect(run(onchain)).toEqual({ state: "not_open" });
    expect([http.length, seen.sent]).toEqual([0, undefined]);
  });
  test("writes nothing while the source waits", () => {
    serve(change((d) => { d.state = "held"; }));
    const seen = chain(true);
    expect(run(onchain).state).toBe("waiting");
    expect(seen.sent).toBeUndefined();
  });
  test("fails when the transaction fails", () => {
    serve();
    chain(true, { txStatus: "TX_STATUS_REVERTED" });
    expect(() => run(onchain)).toThrow(/write failed/);
  });
  test("fails when the market refused the report inside a good transaction", () => {
    serve();
    chain(true, { txStatus: "TX_STATUS_SUCCESS", receiverContractExecutionStatus: "RECEIVER_CONTRACT_EXECUTION_STATUS_REVERTED" });
    expect(() => run(onchain)).toThrow(/refused the report/);
  });
});
