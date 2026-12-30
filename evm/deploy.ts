/**
 * Where each contract sits. They go out through the deterministic deployer that is on every large EVM chain, with salt
 * 0, so an address follows from the code and the two public keys alone: the same on every chain, whoever sends it.
 */
import { concatHex, encodeDeployData, getCreate2Address, type Abi, type Hex } from "viem";
import { keyPoint, tickerBytes } from "./carry";
import { contract } from "./build.mjs";

export const DEPLOYER: Hex = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
export const PUBLISHER = "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE";
export const RECOUNT = "7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3";
const SALT: Hex = `0x${"00".repeat(32)}`;

export type Deployment = { name: string; address: Hex; transaction: { to: Hex; data: Hex } };
function plan(name: string, args: unknown[]): Deployment {
  const { abi, bytecode } = contract(name) as { abi: Abi; bytecode: Hex };
  const initcode = encodeDeployData({ abi, bytecode, args });
  return { name, address: getCreate2Address({ from: DEPLOYER, salt: SALT, bytecode: initcode }), transaction: { to: DEPLOYER, data: concatHex([SALT, initcode]) } };
}

/** The shared contracts, in the order they are deployed. A test names keys of its own. */
export function deployments(publisher = PUBLISHER, recount = RECOUNT): Deployment[] {
  const p = keyPoint(publisher), r = keyPoint(recount);
  const keys = plan("TickerzKeys", [p.key, p.x, r.key, r.x]);
  const numbers = plan("TickerzNumbers", [keys.address, publisher]);
  return [keys, numbers, { ...plan("TickerzPull", [numbers.address, true]) }, plan("TickerzResolver", [numbers.address])];
}

/** The reporter for one oracle aggregator of Polymarket's Protocol V2. Only a chain that has the aggregator needs it. */
export const reporter = (resolver: Hex, aggregator: Hex): Deployment => plan("TickerzReporter", [resolver, aggregator]);

/** One number's feed. It can be deployed once that number has been carried. */
export const feed = (numbers: Hex, ticker: string, ruleHash: string, recountedOnly = true): Deployment => plan("TickerzFeed", [numbers, tickerBytes(ticker), `0x${ruleHash}`, recountedOnly]);
