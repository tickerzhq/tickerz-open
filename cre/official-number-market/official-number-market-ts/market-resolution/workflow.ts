/*
 * Resolves a yes or no market on an official number, using the number as it was first published.
 *
 * Every node reads one response from the data source and checks the signed report inside it against keys pinned in the
 * config. Every node works out yes or no itself, from the signed number and the market's terms. The source's own verdict
 * can only make the workflow wait or stop. What a node cannot see is a correction or a hold the source keeps quiet about,
 * or when the recount signed.
 *
 * With no `evm` block in the config the workflow prints the outcome and writes nothing, so it can be simulated before
 * any contract exists.
 */
import {
  bytesToHex, consensusIdenticalAggregation, CronCapability, encodeCallMsg, EVMClient, getNetwork, handler, HTTPClient,
  LAST_FINALIZED_BLOCK_NUMBER, ok, prepareReportRequest, text, TxStatus, type NodeRuntime, type Runtime,
} from "@chainlink/cre-sdk";
import {
  decodeFunctionResult, encodeAbiParameters, encodeFunctionData, keccak256, parseAbiParameters, zeroAddress,
  type Address, type Hex,
} from "viem";
import { z } from "zod";
import { OFFICIAL_NUMBER_MARKET_ABI } from "../contracts/abi/OfficialNumberMarket";
import { checkReceipt, signatureValid, type Envelope, type Signed } from "./receipt";

const hex32 = z.string().regex(/^[0-9a-f]{64}$/);

/** A calendar day, so 2026-13-45 is refused here and not by the source once a market is open. */
const isDay = (s: string) => {
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
};
const LINE = /^-?(0|[1-9]\d{0,18})(\.\d{1,12})?$/;
/** The line as the source reads it: no more decimals than the number has, and inside a signed 64 bit integer. */
const isLine = (m: { above: string; decimals: number }) => {
  if (!LINE.test(m.above) || (m.above.split(".")[1] ?? "").length > m.decimals) return false;
  const n = scaled(m.above, m.decimals);
  return BigInt.asIntN(64, n) === n;
};

export const configSchema = z.object({
  schedule: z.string(),
  api: z.string().url(),
  market: z.object({
    /** The market's id in the contract. */
    id: z.string().regex(/^\d{1,30}$/),
    ticker: z.string().regex(/^[A-Z0-9]{1,16}$/),
    period: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isDay, "not a calendar day"),
    ruleHash: hex32,
    /** Yes when the number is above this. Equal is no. */
    above: z.string().regex(LINE),
    decimals: z.number().int().min(0).max(12),
  }).refine(isLine, "the source cannot read this line at these decimals"),
  keys: z.object({ publisher: z.string().min(32), recount: z.array(z.string().min(32)).min(1) }),
  evm: z.object({
    chainSelectorName: z.string(),
    marketAddress: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
    gasLimit: z.string().regex(/^\d+$/),
  }).optional(),
});
export type Config = z.infer<typeof configSchema>;
export type Terms = Config["market"];

/** What each node sends into consensus. Strings only, so the nodes are compared byte for byte. */
export type Finding = { state: "resolved" | "waiting"; why: string; value: string; reportHash: string; outcome: "yes" | "no" | "" };
type Final = Envelope & { final_cosignature?: Signed | null };
const waiting = (why: string): Finding => ({ state: "waiting", why, value: "", reportHash: "", outcome: "" });

/** A day and five minutes from the time signed in the final report: the least a node waits. For a number made final from
 * January 1, 2027 the source's own day starts later, when the recount signs that report. The signature carries no time, so
 * a node takes the source's word for that. */
const WAIT_MS = (24 * 60 + 5) * 60_000;

/** "4.1" with 1 decimal is 41n. More decimals than the number has is an error, never a rounding. */
export function scaled(decimal: string, decimals: number): bigint {
  const [whole, part = ""] = decimal.replace("-", "").split(".");
  if (part.length > decimals) throw new Error(`${decimal} has more than ${decimals} decimals`);
  const n = BigInt(whole + part.padEnd(decimals, "0"));
  return decimal.startsWith("-") ? -n : n;
}

export const answerUrl = (api: string, m: Terms) =>
  `${api.replace(/\/$/, "")}/indices/${m.ticker.toLowerCase()}/build?period=${m.period}&rule=${m.ruleHash}&above=${m.above}`;

/** One answer in, one finding out. Throws when anything signed or pinned does not hold. */
export function judge(body: string, m: Terms, keys: Config["keys"], now: number): Finding {
  const decision = (JSON.parse(body) as { decision?: { state?: string; result?: string; evidence?: { final?: Final } } }).decision;
  if (!decision?.state) throw new Error("no decision in the answer");
  if (decision.state !== "resolved") return waiting(decision.state);

  const report = decision.evidence?.final;
  if (!report) throw new Error("resolved, with no final report to check");
  const reading = checkReceipt(report, {
    ticker: m.ticker, period: m.period, ruleHash: m.ruleHash, publisher: keys.publisher, cosigners: keys.recount, requireCosign: true,
  });
  if (reading.decimals !== String(m.decimals)) throw new Error(`the number has ${reading.decimals} decimals, the market says ${m.decimals}`);

  // checkReceipt has the recount's signature on the first report of this number. This one is on the final report itself.
  const recount = report.final_cosignature;
  if (!recount) return waiting("awaiting_recount");
  if (!keys.recount.includes(recount.by) || !signatureValid("tickerz-cosign-v1:", report.hash, recount)) {
    throw new Error("the recount's signature on the final report is not valid");
  }

  const signedAt = Date.parse(String(report.report.published_at));
  if (!Number.isFinite(signedAt)) throw new Error("the report has no signed time");
  if (now < signedAt + WAIT_MS) return waiting("too_early");

  const outcome = BigInt(reading.value) > scaled(m.above, m.decimals) ? "yes" : "no";
  if (decision.result !== outcome) throw new Error(`the source says ${decision.result}, the signed number says ${outcome}`);
  return { state: "resolved", why: "", value: reading.value, reportHash: reading.reportHash, outcome };
}

export const readAndJudge = (node: NodeRuntime<Config>, now: number): Finding => {
  const { api, market, keys } = node.config;
  const res = new HTTPClient().sendRequest(node, { url: answerUrl(api, market), method: "GET", timeout: "10s" }).result();
  if (!ok(res)) throw new Error(`the source answered ${res.statusCode}`);
  return judge(text(res), market, keys, now);
};

/** The same hash the contract computes. It names one market, on one contract, on one chain. */
export function termsHash(m: Terms, chainId: bigint, market: Address): Hex {
  return keccak256(encodeAbiParameters(
    parseAbiParameters("uint256, address, uint256, string, string, bytes32, int256, uint8"),
    [chainId, market, BigInt(m.id), m.ticker, m.period, `0x${m.ruleHash}`, scaled(m.above, m.decimals), m.decimals],
  ));
}

export const encodeResult = (m: Terms, terms: Hex, f: Finding): Hex =>
  encodeAbiParameters(parseAbiParameters("uint256, bytes32, int256, bytes32"), [BigInt(m.id), terms, BigInt(f.value), `0x${f.reportHash}`]);

function connect(evm: NonNullable<Config["evm"]>, m: Terms) {
  const network = getNetwork({ chainFamily: "evm", chainSelectorName: evm.chainSelectorName });
  if (!network) throw new Error(`unknown chain ${evm.chainSelectorName}`);
  const address = evm.marketAddress as Address;
  return { client: new EVMClient(network.chainSelector.selector), address, terms: termsHash(m, BigInt(network.chainId), address) };
}

export const onSchedule = (runtime: Runtime<Config>): string => {
  const { market, evm } = runtime.config;
  const chain = evm ? connect(evm, market) : null;

  if (chain) {
    const call = encodeFunctionData({ abi: OFFICIAL_NUMBER_MARKET_ABI, functionName: "canResolve", args: [BigInt(market.id), chain.terms] });
    const reply = chain.client.callContract(runtime, {
      call: encodeCallMsg({ from: zeroAddress, to: chain.address, data: call }),
      blockNumber: LAST_FINALIZED_BLOCK_NUMBER,
    }).result();
    if (!decodeFunctionResult({ abi: OFFICIAL_NUMBER_MARKET_ABI, functionName: "canResolve", data: bytesToHex(reply.data) })) {
      runtime.log(`Market ${market.id} cannot be resolved now: resolved already, too early, or its terms are not the ones in this config`);
      return JSON.stringify({ state: "not_open" });
    }
  }

  const found = runtime.runInNodeMode(readAndJudge, consensusIdenticalAggregation<Finding>())(runtime.now().getTime()).result();
  if (found.state !== "resolved") {
    runtime.log(`Not resolved yet: ${found.why}`);
    return JSON.stringify(found);
  }
  runtime.log(`$${market.ticker} ${market.period} above ${market.above}? ${found.outcome}. Signed number ${found.value} (decimals ${market.decimals}), report ${found.reportHash}`);
  if (!evm || !chain) return JSON.stringify({ ...found, tx: "" });

  const report = runtime.report(prepareReportRequest(encodeResult(market, chain.terms, found))).result();
  const sent = chain.client.writeReport(runtime, { receiver: chain.address, report, gasConfig: { gasLimit: evm.gasLimit } }).result();
  if (sent.txStatus !== TxStatus.SUCCESS) throw new Error(`the write failed: ${sent.errorMessage || TxStatus[sent.txStatus]}`);
  // The forwarder's transaction can succeed while the market refused the report behind it. 0 is success.
  if ((sent.receiverContractExecutionStatus ?? 0) !== 0) throw new Error("the market contract refused the report");
  return JSON.stringify({ ...found, tx: bytesToHex(sent.txHash ?? new Uint8Array()) });
};

export const initWorkflow = (config: Config) => [handler(new CronCapability().trigger({ schedule: config.schedule }), onSchedule)];
