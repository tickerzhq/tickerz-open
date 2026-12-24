/*
 * The bytes a verdict becomes for contracts/RecountConsumer.sol. The chain selector and the contract's own address are
 * inside, so a report signed for one contract on one chain says nothing to another.
 */
import { decodeAbiParameters, encodeAbiParameters, parseAbiParameters, type Address, type Hex } from "viem";
import type { Verdict } from "./verdict";

const SHAPE = parseAbiParameters(
  "(uint64 chainSelector, address consumer, uint64 asOf, string ticker, string period, bytes32 ruleHash, bytes32 reportHash, bool safe, bool hasReported, int256 reported, bool hasRecount, int256 recount, uint8 decimals, string reason)",
);
const ZERO = `0x${"0".repeat(64)}` as Hex;
const hash32 = (h: string): Hex => (/^[0-9a-f]{64}$/.test(h) ? `0x${h}` : ZERO);
const whole = (s: string) => /^-?\d{1,60}$/.test(s);

export function encodeVerdict(v: Verdict, chainSelector: string, consumer: Address, asOf: bigint): Hex {
  return encodeAbiParameters(SHAPE, [{
    chainSelector: BigInt(chainSelector),
    consumer,
    asOf,
    ticker: v.ticker,
    period: v.period,
    ruleHash: hash32(v.ruleHash),
    reportHash: hash32(v.reportHash),
    safe: v.safe === "yes",
    hasReported: whole(v.reported),
    reported: whole(v.reported) ? BigInt(v.reported) : 0n,
    hasRecount: whole(v.recounted),
    recount: whole(v.recounted) ? BigInt(v.recounted) : 0n,
    decimals: /^\d{1,2}$/.test(v.decimals) ? Number(v.decimals) : 0,
    reason: v.reason,
  }]);
}

export const decodeVerdict = (data: Hex) => decodeAbiParameters(SHAPE, data)[0];
