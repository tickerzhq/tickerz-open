/*
 * The contract in cre/official-number-market, in an EVM inside this process, fed the bytes that template's workflow
 * writes. It sits here because the EVM and Chainlink's forwarder source are here. Never deployed, not audited.
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { concatHex, keccak256, numberToHex, sha256, stringToHex, type Hex } from "viem";
import { privateKeyToAddress, sign } from "viem/accounts";
import { encodeResult, termsHash, type Terms } from "../official-number-market/official-number-market-ts/market-resolution/workflow";
import { compileForwarder, compileMarket, deploy, type Compiled } from "./testing/evm";

const address = (byte: string) => `0x${byte.repeat(20)}` as Hex;
const FORWARDER = address("f0"), OWNER = address("de"), STRANGER = address("66"), AUTHOR = address("0a");
const ID = `0x${"11".repeat(32)}` as Hex, REPORT = "fb".repeat(32), OPENS = 1_000n;
/** The EVM here runs as chain 1. */
const CHAIN = 1n;
const terms: Terms = { id: "0", ticker: "JOBS", period: "2026-11-01", ruleHash: "fa58c024b1fe9b6d85f9784ebbed8c4574c203a4940306369de01a56e54038b3", above: "0", decimals: 0 };
const create = (t: Terms, above = 0n) => ["Did the US add jobs in November 2026?", t.ticker, t.period, `0x${t.ruleHash}`, above, t.decimals, OPENS];
/** A workflow's name as CRE writes it: the first ten hex characters of its sha256, as text. */
const NAME = "official-number-staging", nameBytes = (name: string) => stringToHex(sha256(stringToHex(name)).slice(2, 12));
const metadata = (id: Hex = ID, name = NAME, owner: Hex = AUTHOR) => concatHex([id, nameBytes(name), owner]);
const found = (value: string) => ({ state: "resolved" as const, why: "", value, reportHash: REPORT, outcome: "" as const });

let market: Compiled, keystone: Compiled;
beforeAll(async () => { [market, keystone] = await Promise.all([compileMarket(), compileForwarder()]); });

async function ready(forwarder: Hex = FORWARDER, vm?: Parameters<typeof deploy>[4]) {
  const c = await deploy(market.abi, market.bytecode, [forwarder], OWNER, vm);
  expect((await c.call(OWNER, "createMarket", create(terms))).ok).toBe(true);
  c.clock.now = OPENS;
  const hash = (t: Terms = terms) => termsHash(t, CHAIN, c.address);
  const send = (value: string, o: { from?: Hex; t?: Terms; hash?: Hex; meta?: Hex } = {}) =>
    c.call(o.from ?? forwarder, "onReport", [o.meta ?? metadata(), encodeResult(o.t ?? terms, o.hash ?? hash(o.t), found(value))]);
  const outcome = async (id = 0n) => (await c.call(STRANGER, "getMarket", [id])).result as { outcome: number; value: bigint; reportHash: Hex; resolvedAt: bigint };
  return { ...c, hash, send, outcome };
}

describe("OfficialNumberMarket", () => {
  test("compiles without a warning", () => expect(market.warnings).toEqual([]));

  test("the workflow and the contract name a market's terms with the same hash", async () => {
    const c = await ready();
    expect((await c.call(STRANGER, "termsHash", [0n])).result).toBe(c.hash());
    expect((await c.call(STRANGER, "canResolve", [0n, c.hash()])).result).toBe(true);
    const changes: Partial<Terms>[] = [{ id: "1" }, { ticker: "CPI" }, { period: "2026-10-01" }, { ruleHash: "aa".repeat(32) }, { above: "1" }, { decimals: 1 }];
    for (const change of changes) {
      expect((await c.call(STRANGER, "canResolve", [0n, c.hash({ ...terms, ...change })])).result).toBe(false);
    }
  });

  test("above is yes, equal is no, below is no", async () => {
    for (const [value, outcome] of [["1", 1], ["0", 2], ["-6000", 2]] as const) {
      const c = await ready();
      expect(await c.send(value)).toMatchObject({ ok: true, logs: 1 });
      expect(await c.outcome()).toMatchObject({ outcome, value: BigInt(value), reportHash: `0x${REPORT}`, resolvedAt: OPENS });
    }
  });

  test("a revised number cannot change a resolved market", async () => {
    const c = await ready();
    await c.send("-6000");
    expect(await c.send("15000")).toMatchObject({ ok: false, error: "AlreadyResolved" });
    expect(await c.outcome()).toMatchObject({ outcome: 2, value: -6000n });
    expect((await c.call(STRANGER, "canResolve", [0n, c.hash()])).result).toBe(false);
  });

  test("nothing is resolved before the market's own time", async () => {
    const c = await ready();
    c.clock.now = OPENS - 1n;
    expect(await c.send("-6000")).toMatchObject({ ok: false, error: "TooEarly" });
    expect((await c.call(STRANGER, "canResolve", [0n, c.hash()])).result).toBe(false);
  });

  test("a report for another market, contract or chain is refused", async () => {
    const c = await ready();
    expect((await c.call(OWNER, "createMarket", create({ ...terms, above: "100000" }, 100000n))).ok).toBe(true);
    for (const hash of [c.hash({ ...terms, id: "1", above: "100000" }), termsHash(terms, CHAIN, STRANGER), termsHash(terms, 11155111n, c.address)]) {
      expect(await c.send("1", { hash })).toMatchObject({ ok: false, error: "OtherTerms" });
    }
    expect(await c.send("1", { t: { ...terms, id: "7" } })).toMatchObject({ ok: false, error: "NoSuchMarket" });
  });

  test("only the forwarder can resolve and only the owner can open a market", async () => {
    const c = await ready();
    for (const from of [STRANGER, OWNER]) expect(await c.send("1", { from })).toMatchObject({ ok: false, error: "InvalidSender" });
    expect(await c.call(STRANGER, "createMarket", create(terms))).toMatchObject({ ok: false, error: "OwnableUnauthorizedAccount" });
    expect(await c.call(OWNER, "createMarket", create({ ...terms, ruleHash: "00".repeat(32) }))).toMatchObject({ ok: false, error: "EmptyTerms" });
  });

  test("once the workflow id is set, another workflow is refused", async () => {
    const c = await ready();
    expect((await c.call(OWNER, "setExpectedWorkflowId", [ID])).ok).toBe(true);
    expect(await c.send("1", { meta: metadata(`0x${"22".repeat(32)}`) })).toMatchObject({ ok: false, error: "InvalidWorkflowId" });
    expect((await c.send("1")).ok).toBe(true);
  });
});

test("pinned by owner, two workflows with their own names resolve their own markets, and a stranger's does not", async () => {
  const c = await ready();
  const second = { ...terms, id: "1", period: "2026-12-01" };
  expect((await c.call(OWNER, "createMarket", create(second))).ok).toBe(true);
  expect((await c.call(OWNER, "setExpectedAuthor", [AUTHOR])).ok).toBe(true);
  expect(await c.send("1", { meta: metadata(ID, NAME, STRANGER) })).toMatchObject({ ok: false, error: "InvalidAuthor" });
  const other = metadata(`0x${"22".repeat(32)}`, "official-number-second");
  expect((await c.send("1")).ok).toBe(true);
  // One name fits one workflow, so with a name set the second market's own workflow is refused.
  expect((await c.call(OWNER, "setExpectedWorkflowName", [NAME])).ok).toBe(true);
  expect(await c.send("-1", { t: second, meta: other })).toMatchObject({ ok: false, error: "InvalidWorkflowName" });
  expect((await c.call(OWNER, "setExpectedWorkflowName", [""])).ok).toBe(true);
  expect((await c.send("-1", { t: second, meta: other })).ok).toBe(true);
  expect([(await c.outcome(0n)).outcome, (await c.outcome(1n)).outcome]).toEqual([1, 2]);
});

test("behind Chainlink's own forwarder, four of ten nodes deliver the result", async () => {
  const nodes = Array.from({ length: 10 }, (_, i) => keccak256(stringToHex(`market template test node ${i}`)));
  const forwarder = await deploy(keystone.abi, keystone.bytecode, [], OWNER);
  expect((await forwarder.call(OWNER, "setConfig", [1, 1, 3, nodes.map((k) => privateKeyToAddress(k))])).ok).toBe(true);
  const c = await ready(forwarder.address, forwarder.vm);
  forwarder.clock.now = OPENS;
  // Chainlink's version of ReceiverTemplate refuses this delivery once any of these is set: it wants 62 bytes and gets 64.
  for (const [set, to] of [["setExpectedWorkflowId", ID], ["setExpectedAuthor", AUTHOR], ["setExpectedWorkflowName", NAME]]) expect((await c.call(OWNER, set, [to])).ok).toBe(true);
  const header = concatHex(["0x01", `0x${"ee".repeat(32)}`, numberToHex(0, { size: 4 }), numberToHex(1, { size: 4 }), numberToHex(1, { size: 4 }), metadata(), "0x0001"]);
  const raw = concatHex([header, encodeResult(terms, c.hash(), found("-6000"))]), context = `0x${"00".repeat(96)}` as Hex;
  const hash = keccak256(concatHex([keccak256(raw), context]));
  const signatures = await Promise.all(nodes.slice(0, 4).map(async (privateKey) => {
    const s = await sign({ hash, privateKey });
    return concatHex([s.r, s.s, numberToHex(s.yParity!, { size: 1 })]);
  }));
  expect((await forwarder.call(STRANGER, "report", [c.address, raw, context, signatures])).ok).toBe(true);
  expect(await c.outcome()).toMatchObject({ outcome: 2, value: -6000n });
});
