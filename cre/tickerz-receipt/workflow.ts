/*
 * Tickerz receipt workflow for the Chainlink Runtime Environment (CRE). On each trigger, every node in the DON reads
 * one Tickerz signed report over HTTPS, checks its hash and Ed25519 signatures against keys pinned in the config, and
 * returns the reading only if the check passes. The DON then needs the nodes to agree on the same reading
 * (identical aggregation). A failed check on a node is an error, so no reading comes out.
 *
 * It writes nothing onchain. A venue that wants the reading in a contract adds runtime.report() and an EVM
 * writeReport() to its own receiver; cre/README.md shows how.
 */
import { CronCapability, HTTPClient, consensusIdenticalAggregation, handler, ok, text, type NodeRuntime, type Runtime } from "@chainlink/cre-sdk";
import { checkReceipt, type Envelope, type Reading } from "./receipt";

export type Config = {
  schedule: string;
  api: string;
  ticker: string;
  period: string;
  ruleHash: string;
  publisher: string;
  cosigners: string[];
  requireCosign: boolean;
};

export function reportUrl(c: Config): string {
  const ticker = c.ticker.replace(/^\$/, "").toLowerCase();
  return `${c.api.replace(/\/$/, "")}/indices/${encodeURIComponent(ticker)}/report?period=${encodeURIComponent(c.period)}`;
}

/** Runs on each node: one GET, then the full receipt check. */
export const readAndCheck = (node: NodeRuntime<Config>): Reading => {
  const c = node.config;
  const res = new HTTPClient()
    .sendRequest(node, { url: reportUrl(c), method: "GET", headers: { "user-agent": "tickerz-cre-receipt/1" } })
    .result();
  if (!ok(res)) throw new Error(`Tickerz answered ${res.statusCode} for ${reportUrl(c)}`);
  const env = JSON.parse(text(res)) as Envelope;
  return checkReceipt(env, {
    ticker: c.ticker,
    period: c.period,
    ruleHash: c.ruleHash,
    publisher: c.publisher,
    cosigners: c.cosigners,
    requireCosign: c.requireCosign,
  });
};

export const onTrigger = (runtime: Runtime<Config>): string => {
  const reading = runtime.runInNodeMode(readAndCheck, consensusIdenticalAggregation<Reading>())().result();
  runtime.log(
    `verified $${reading.ticker} ${reading.period}: ${reading.value} (decimals ${reading.decimals}) ${reading.unit}, report ${reading.reportHash}`,
  );
  return JSON.stringify(reading);
};

export const initWorkflow = (config: Config) => [handler(new CronCapability().trigger({ schedule: config.schedule }), onTrigger)];
