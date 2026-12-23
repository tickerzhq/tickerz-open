/*
 * The consumer contract, in an EVM inside this process (testing/evm.ts), fed the exact bytes the workflow hands to
 * writeReport. Never deployed, never run against Chainlink's forwarder, not audited.
 */
import { beforeAll, describe, expect, test as plain } from "bun:test";
import { EvmMock, HttpActionsMock, newTestRuntime, REPORT_METADATA_HEADER_LENGTH, test } from "@chainlink/cre-sdk/test";
import { bytesToHex, concatHex, pad, stringToHex, toFunctionSelector, type Abi, type Hex } from "viem";
import { decodeVerdict, encodeVerdict } from "./onchain";
import { compile, deploy } from "./testing/evm";
import { read } from "./testing/reports";
import { refusal, type Verdict } from "./verdict";
import { onSchedule, type Config } from "./workflow";

const SEPOLIA = "16015286601757825753";
const FORWARDER = `0x${"f0".repeat(20)}` as Hex, OWNER = `0x${"0a".repeat(20)}` as Hex, DEPLOYER = `0x${"de".repeat(20)}` as Hex, STRANGER = `0x${"66".repeat(20)}` as Hex;
const ID = `0x${"11".repeat(32)}` as Hex;
const RULE = "fa58c024b1fe9b6d85f9784ebbed8c4574c203a4940306369de01a56e54038b3";
const KEY = ["JOBS", "2026-11-01", `0x${RULE}`];
const meta = (id: Hex = ID, owner: Hex = OWNER, tail: Hex = "0x0001") => concatHex([id, pad(stringToHex("recount"), { size: 10, dir: "right" }), owner, tail]);

const good: Verdict = {
  ...refusal("JOBS", "2026-11-01", "nodes_disagree", RULE),
  safe: "yes", value: "-6000", reported: "-6000", recounted: "-6000", decimals: "0", unit: "jobs", reason: "", countRule: RULE, reportHash: "fb".repeat(32),
};
const differs: Verdict = { ...good, safe: "no", value: "", recounted: "15000", reason: "source_differs_from_report" };

let abi: Abi, bytecode: Hex, warnings: string[];
beforeAll(async () => { ({ abi, bytecode, warnings } = await compile()); });

async function ready(pin = true) {
  const c = await deploy(abi, bytecode, [FORWARDER, OWNER, BigInt(SEPOLIA)], DEPLOYER);
  if (pin) expect((await c.call(DEPLOYER, "pinWorkflow", [ID])).ok).toBe(true);
  const send = (v: Verdict, asOf: bigint, o: { from?: Hex; metadata?: Hex; chain?: string; to?: Hex } = {}) =>
    c.call(o.from ?? FORWARDER, "onReport", [o.metadata ?? meta(), encodeVerdict(v, o.chain ?? SEPOLIA, o.to ?? c.address, asOf)]);
  return { ...c, send };
}

describe("RecountConsumer", () => {
  plain("compiles without a warning and fits the 24,576 byte limit", () => {
    expect(warnings).toEqual([]);
    expect(bytecode.length / 2 - 1).toBeLessThan(24_576);
  });

  plain("stores value, period, rule, report hash and recount", async () => {
    const c = await ready();
    expect(await c.send(good, 100n)).toMatchObject({ ok: true, logs: 1 });
    expect((await c.call(STRANGER, "valueOf", KEY)).result).toEqual({
      value: -6000n, recount: -6000n, ruleHash: `0x${RULE}`, reportHash: `0x${"fb".repeat(32)}`, asOf: 100n, decimals: 0, exists: true,
    });
  });

  plain("a number nobody settled cannot be read as zero", async () => {
    const c = await ready();
    expect(await c.call(STRANGER, "valueOf", KEY)).toMatchObject({ ok: false, error: "NotSettled", args: [""] });
  });

  plain("keeps a refusal with both numbers, and names it to whoever asks for the value", async () => {
    const c = await ready();
    await c.send(differs, 100n);
    await c.send(differs, 200n);
    expect((await c.call(STRANGER, "refusalOf", KEY)).result).toMatchObject({
      reason: "source_differs_from_report", hasReported: true, reported: -6000n, hasRecount: true, recount: 15000n, asOf: 200n, times: 2,
    });
    expect(await c.call(STRANGER, "valueOf", KEY)).toMatchObject({ ok: false, error: "NotSettled", args: ["source_differs_from_report"] });
  });

  plain("never writes over a settled value, and keeps a later refusal beside it", async () => {
    const c = await ready();
    await c.send(good, 100n);
    const other = { ...good, value: "15000", reported: "15000", recounted: "15000" };
    expect(await c.send(other, 200n)).toMatchObject({ ok: false, error: "AlreadySettled" });
    expect(await c.send(good, 200n)).toMatchObject({ ok: false, error: "AlreadySettled" });
    expect((await c.send(differs, 300n)).ok).toBe(true);
    expect((await c.call(STRANGER, "valueOf", KEY)).result).toMatchObject({ value: -6000n, asOf: 100n });
    expect((await c.call(STRANGER, "refusalOf", KEY)).result).toMatchObject({ recount: 15000n, times: 1 });
  });

  plain("takes reports only from the forwarder, the pinned workflow and the pinned owner", async () => {
    const c = await ready();
    expect(await c.send(good, 100n, { from: STRANGER })).toMatchObject({ ok: false, error: "NotForwarder" });
    expect(await c.send(good, 100n, { from: DEPLOYER })).toMatchObject({ ok: false, error: "NotForwarder" });
    expect(await c.send(good, 100n, { metadata: meta(`0x${"22".repeat(32)}`) })).toMatchObject({ ok: false, error: "NotPinnedWorkflow" });
    expect(await c.send(good, 100n, { metadata: meta(ID, STRANGER) })).toMatchObject({ ok: false, error: "NotPinnedWorkflow" });
    expect(await c.send(good, 100n, { metadata: "0x1234" })).toMatchObject({ ok: false, error: "BadMetadata" });
    expect((await c.send(good, 100n, { metadata: meta(ID, OWNER, "0x") })).ok).toBe(true);
  });

  plain("does nothing until the workflow id is set, which happens once and by the deployer", async () => {
    const c = await ready(false);
    expect(await c.send(good, 100n)).toMatchObject({ ok: false, error: "NotPinnedWorkflow" });
    expect(await c.send(good, 100n, { metadata: meta(`0x${"00".repeat(32)}`) })).toMatchObject({ ok: false, error: "NotPinnedWorkflow" });
    expect(await c.call(STRANGER, "pinWorkflow", [ID])).toMatchObject({ ok: false, error: "OnlyDeployerOnce" });
    expect((await c.call(DEPLOYER, "pinWorkflow", [ID])).ok).toBe(true);
    expect(await c.call(DEPLOYER, "pinWorkflow", [`0x${"22".repeat(32)}`])).toMatchObject({ ok: false, error: "OnlyDeployerOnce" });
  });

  plain("refuses a report meant for another chain or contract, or one it has moved past", async () => {
    const c = await ready();
    expect(await c.send(good, 100n, { chain: "1" })).toMatchObject({ ok: false, error: "WrongDestination" });
    expect(await c.send(good, 100n, { to: STRANGER })).toMatchObject({ ok: false, error: "WrongDestination" });
    await c.send(differs, 100n);
    expect(await c.send(good, 100n)).toMatchObject({ ok: false, error: "OldReport" });
    expect(await c.send(good, 99n)).toMatchObject({ ok: false, error: "OldReport" });
    expect((await c.send(good, 101n)).ok).toBe(true);
  });

  plain("refuses a safe report whose two numbers differ, and a refusal without a name", async () => {
    const c = await ready();
    expect(await c.send({ ...good, recounted: "1" }, 100n)).toMatchObject({ ok: false, error: "Contradiction" });
    expect(await c.send({ ...good, recounted: "" }, 100n)).toMatchObject({ ok: false, error: "Contradiction" });
    expect(await c.send({ ...differs, reason: "" }, 100n)).toMatchObject({ ok: false, error: "Contradiction" });
  });

  plain("answers ERC-165 for the receiver interface", async () => {
    const c = await ready();
    const has = async (id: Hex) => (await c.call(STRANGER, "supportsInterface", [id])).result;
    expect(await has(toFunctionSelector("onReport(bytes,bytes)"))).toBe(true);
    expect(await has("0x01ffc9a7")).toBe(true);
    expect(await has("0xffffffff")).toBe(false);
  });
});

describe("from the workflow to the contract", () => {
  const files = Promise.all([
    read("config.staging.json"), read("../../test/fixtures/report-jobs-2026-11-01.json"), read("fixtures/bls-ces-read-2026-12-13.json"),
    read("fixtures/report-bigquake-2026-11-01.json"), read("fixtures/usgs-2026-11-read-2026-12-23.csv"),
  ]);
  type Reply = { txStatus: "TX_STATUS_SUCCESS" | "TX_STATUS_REVERTED"; receiverContractExecutionStatus?: "RECEIVER_CONTRACT_EXECUTION_STATUS_REVERTED"; txHash?: string };

  async function run(consumer: Hex, ticker: string, reply: Reply) {
    const [cfg, jobsReport, bls, quakeReport, usgs] = await files;
    const config: Config = { ...JSON.parse(cfg), ask: { ticker, period: "2026-11-01" }, evm: { chainSelector: SEPOLIA, consumer, gasLimit: "900000" } };
    HttpActionsMock.testInstance().sendRequest = (req) => {
      const body = req.url.startsWith(config.api) ? (ticker === "JOBS" ? jobsReport : quakeReport) : ticker === "JOBS" ? bls : usgs;
      return { statusCode: 200, body: Buffer.from(body, "utf8").toString("base64"), headers: {} };
    };
    let sent: Hex = "0x", to: Hex = "0x";
    EvmMock.testInstance(BigInt(SEPOLIA)).writeReport = (input) => {
      to = bytesToHex(input.receiver);
      // The test runtime puts a header in front of the payload; the real forwarder strips the real one.
      sent = bytesToHex(input.report!.rawReport.slice(REPORT_METADATA_HEADER_LENGTH));
      return reply;
    };
    const answer = JSON.parse(onSchedule(newTestRuntime<Config>(null, { timeProvider: () => Date.parse("2026-12-23T06:00:00Z") }, config)));
    return { answer, sent, to };
  }
  const success: Reply = { txStatus: "TX_STATUS_SUCCESS", txHash: Buffer.from("ab".repeat(32), "hex").toString("base64") };

  test("the payrolls value lands in the contract", async () => {
    const c = await ready();
    const { answer, sent, to } = await run(c.address, "JOBS", success);
    expect(to).toBe(c.address);
    expect(answer).toMatchObject({ safe: "yes", written: `0x${"ab".repeat(32)}` });
    expect((await c.call(FORWARDER, "onReport", [meta(), sent])).ok).toBe(true);
    expect((await c.call(STRANGER, "valueOf", KEY)).result).toMatchObject({ value: -6000n, recount: -6000n, asOf: 1798005600n });
  });

  test("the earthquake refusal lands too, with 161 and 156", async () => {
    const c = await ready();
    const { sent } = await run(c.address, "BIGQUAKE", success);
    expect(decodeVerdict(sent)).toMatchObject({ safe: false, reported: 161n, recount: 156n, reason: "source_differs_from_report" });
    expect((await c.call(FORWARDER, "onReport", [meta(), sent])).ok).toBe(true);
    const key = ["BIGQUAKE", "2026-11-01", "0x4fac07b8a40f328c2aada0855a2683c58ea2a8b913d1fe73117c98ad7172a4fb"];
    expect((await c.call(STRANGER, "refusalOf", key)).result).toMatchObject({ reported: 161n, recount: 156n, times: 1 });
    expect(await c.call(STRANGER, "valueOf", key)).toMatchObject({ ok: false, error: "NotSettled", args: ["source_differs_from_report"] });
  });

  test("a write that failed is reported as not written", async () => {
    expect((await run(STRANGER, "JOBS", { txStatus: "TX_STATUS_REVERTED" })).answer.written).toBe("not written: transaction status REVERTED");
  });
  test("a write the contract refused is reported as not written", async () => {
    const r = await run(STRANGER, "JOBS", { txStatus: "TX_STATUS_SUCCESS", receiverContractExecutionStatus: "RECEIVER_CONTRACT_EXECUTION_STATUS_REVERTED" });
    expect(r.answer.written).toBe("not written: the contract refused the report");
  });
});
