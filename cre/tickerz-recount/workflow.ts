/*
 * A CRE workflow that does not take Tickerz's word for a number. Every node reads the publisher's own file, counts it
 * under the pinned rule, reads the Tickerz signed report, and compares. The nodes must then return the same answer,
 * byte for byte. A value comes out only when the count, the signature, the rule and the settlement state all hold;
 * anything else comes out as a named refusal with both numbers in it.
 *
 * Two ways in: a schedule, for the one number the config names, and an HTTP trigger, for an agent that asks
 * {"ticker": "JOBS", "period": "2026-11-01"}. Only tickers pinned in the config can be asked for, and nobody can
 * pass an address to read. With an `evm` block in the config the verdict, refusals too, is also written to a contract.
 */
import {
  bytesToHex, consensusIdenticalAggregation, CronCapability, EVMClient, handler, HTTPCapability, HTTPClient, ok,
  prepareReportRequest, text, TxStatus, type HTTPPayload, type NodeRuntime, type Runtime,
} from "@chainlink/cre-sdk";
import type { Address } from "viem";
import { encodeVerdict } from "./onchain";
import { periodValid, SERIES } from "./series";
import { explain, finalizes, judge, refusal, type Keys, type Pin, type Verdict } from "./verdict";

export type Config = {
  schedule: string;
  api: string;
  /** What the schedule asks about. */
  ask: { ticker: string; period: string };
  pins: Pin[];
  keys: Keys;
  /** EVM addresses allowed to call the HTTP trigger. Empty works in simulation only. */
  callers: string[];
  evm?: { chainSelector: string; consumer: string; gasLimit: string };
};
export type Answer = Verdict & { why: string; written: string };

export function reportUrl(api: string, ticker: string, period: string): string {
  return `${api.replace(/\/$/, "")}/indices/${encodeURIComponent(ticker.toLowerCase())}/report?period=${encodeURIComponent(period)}`;
}

/** Where Tickerz keeps the provisional report beside the final one. The address needs a threshold; its answer to that is not read. */
export function settlementUrl(api: string, ticker: string, period: string, ruleHash: string): string {
  return `${api.replace(/\/$/, "")}/indices/${encodeURIComponent(ticker.toLowerCase())}/build?period=${encodeURIComponent(period)}&rule=${ruleHash}&above=0`;
}

/** One GET. null for anything but a readable success, so that a node with a bad line gives a named refusal, not a crash. */
function get(node: NodeRuntime<Config>, url: string): string | null {
  try {
    const res = new HTTPClient()
      .sendRequest(node, { url, method: "GET", multiHeaders: { "user-agent": { values: ["tickerz-cre-recount/1"] } }, timeout: "10s" })
      .result();
    if (!ok(res)) return null;
    return text(res);
  } catch {
    return null;
  }
}

/** Runs on every node, on its own: two GETs, a third when the report is final, and the whole decision. No cache setting, so each node reads for itself. */
export const readCountCompare = (node: NodeRuntime<Config>, ticker: string, period: string, today: string): Verdict => {
  const series = SERIES[ticker];
  const pin = node.config.pins.find((p) => p.ticker === ticker)!;
  const reportText = get(node, reportUrl(node.config.api, ticker, period));
  const sourceText = get(node, series.url(period));
  const settlementText = finalizes(reportText) === null ? null : get(node, settlementUrl(node.config.api, ticker, period, pin.ruleHash));
  return judge(series, period, pin, node.config.keys, { reportText, sourceText, settlementText, today });
};

export function ask(runtime: Runtime<Config>, rawTicker: unknown, rawPeriod: unknown): Answer {
  const ticker = String(rawTicker ?? "").replace(/^\$/, "").toUpperCase().slice(0, 16);
  const period = String(rawPeriod ?? "").slice(0, 10);
  const pin = runtime.config.pins.find((p) => p.ticker === ticker);
  const series = Object.hasOwn(SERIES, ticker) ? SERIES[ticker] : undefined;
  const now = runtime.now();
  if (!pin || !series || !periodValid(period, series.cadence)) {
    const v = refusal(ticker.replace(/[^A-Z0-9]/g, ""), period.replace(/[^0-9-]/g, ""), "not_pinned");
    return finish(runtime, v, "");
  }
  // The time all nodes agreed on, so that "is this period over" has one answer.
  const today = now.toISOString().slice(0, 10);
  const verdict = runtime
    .runInNodeMode(
      readCountCompare,
      consensusIdenticalAggregation<Verdict>().withDefault(refusal(ticker, period, "nodes_disagree", pin.ruleHash)),
    )(ticker, period, today)
    .result();
  return finish(runtime, verdict, write(runtime, verdict, BigInt(Math.floor(now.getTime() / 1000))));
}

function finish(runtime: Runtime<Config>, v: Verdict, written: string): Answer {
  const why = explain(v);
  runtime.log(why.slice(0, 900));
  return { ...v, why, written };
}

/** Sends the verdict to the consumer contract. Returns the transaction, or why there is none. */
function write(runtime: Runtime<Config>, v: Verdict, asOf: bigint): string {
  const evm = runtime.config.evm;
  if (!evm) return "";
  const payload = encodeVerdict(v, evm.chainSelector, evm.consumer as Address, asOf);
  const report = runtime.report(prepareReportRequest(payload)).result();
  const reply = new EVMClient(BigInt(evm.chainSelector))
    .writeReport(runtime, { receiver: evm.consumer, report, gasConfig: { gasLimit: evm.gasLimit } })
    .result();
  if (reply.txStatus !== TxStatus.SUCCESS) return `not written: transaction status ${TxStatus[reply.txStatus]}`;
  // The forwarder's transaction can succeed while the contract behind it refused the report. 0 is success, 1 is reverted.
  if ((reply.receiverContractExecutionStatus ?? 0) !== 0) return "not written: the contract refused the report";
  return bytesToHex(reply.txHash ?? new Uint8Array());
}

export const onSchedule = (runtime: Runtime<Config>): string =>
  JSON.stringify(ask(runtime, runtime.config.ask.ticker, runtime.config.ask.period));

export const onQuestion = (runtime: Runtime<Config>, payload: HTTPPayload): string => {
  let q: { ticker?: unknown; period?: unknown } = {};
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(payload.input));
    if (parsed && typeof parsed === "object") q = parsed;
  } catch {
    // Not JSON: the empty question below comes back as not_pinned.
  }
  return JSON.stringify(ask(runtime, q.ticker, q.period));
};

export const initWorkflow = (config: Config) => [
  handler(new CronCapability().trigger({ schedule: config.schedule }), onSchedule),
  handler(
    new HTTPCapability().trigger({
      authorizedKeys: config.callers.map((publicKey) => ({ type: "KEY_TYPE_ECDSA_EVM" as const, publicKey })),
    }),
    onQuestion,
  ),
];
