/** Offline verification. Never load the trust anchors or the expected question from the decision. */
import { readFileSync } from "node:fs";
import { verifySettlement, type SettlementTrust } from "../../src/verify-settlement";

type Signers = {
  schema: string;
  publisher: { address: string; post_quantum?: { key_sha256: string[] } };
  cosigners: { addresses: string[] };
  rules: Record<string, SettlementTrust["rule"]>;
};

function main() {
  const [proof, keys, ticker, period, above, rule, weekday, ...extra] = process.argv.slice(2);
  if (!proof || !keys || !/^[A-Z][A-Z0-9]{0,14}$/.test(ticker ?? "") ||
      !/^[a-f0-9]{64}$/.test(rule ?? "") || (weekday !== undefined && !/^[0-6]$/.test(weekday)) || extra.length) {
    throw new Error("Usage: check.ts proof.json signer.json TICKER YYYY-MM-DD ABOVE PINNED_RULE_HASH [WEEK_END_UTC]");
  }
  const signer = JSON.parse(readFileSync(keys, "utf8")) as Signers;
  if (signer.schema !== "tickerz-signer/1" || !Object.hasOwn(signer.rules, ticker)) throw new Error("unknown_rule");
  const payload: unknown = JSON.parse(readFileSync(proof, "utf8"));
  const answer = verifySettlement(payload, { ticker, period, above, rule }, {
    publisher: signer.publisher.address, cosigners: signer.cosigners.addresses, now: Date.now(),
    rule: signer.rules[ticker], pqFingerprints: signer.publisher.post_quantum?.key_sha256,
    weekEndsUtc: weekday === undefined ? undefined : Number(weekday),
  });
  console.log(answer);
}

try {
  main();
} catch (error) {
  console.error("Hold.", error instanceof Error ? error.message : "Unable to verify.");
  process.exitCode = 1;
}
