/*
 * Check numbers someone claimed against what Tickerz recorded, with the typed TypeScript client in cli/node.
 * One request per claim, no key. Exits 3 when any claim does not match, so a script or a CI job can gate on it.
 *
 *   npx tsx cookbook/typescript-sdk/check-claims.ts JOBS=64k MINTS=43458
 *   npx tsx cookbook/typescript-sdk/check-claims.ts JOBS=64k@2026-11-07     a claim about one period
 */

import { Tickerz } from "../../cli/node/src/index.js";

export type Claim = { ticker: string; claim: string; period?: string };

export function parseClaim(arg: string): Claim {
  const m = /^([A-Za-z0-9_]+)=([^@]+)(?:@(\d{4}-\d{2}-\d{2}))?$/.exec(arg);
  if (!m) throw new Error(`"${arg}" is not TICKER=number or TICKER=number@YYYY-MM-DD`);
  return { ticker: m[1].toUpperCase(), claim: m[2], ...(m[3] ? { period: m[3] } : {}) };
}

async function main() {
  const claims = process.argv.slice(2).map(parseClaim);
  if (claims.length === 0) {
    console.error("usage: check-claims.ts TICKER=number [TICKER=number@YYYY-MM-DD ...]");
    process.exit(1);
  }
  const tz = new Tickerz({ headers: { "user-agent": "tickerz-open-cookbook/typescript-sdk" } });
  let failed = 0;
  for (const c of claims) {
    const r = await tz.checkNumber(c);
    if (r.verdict !== "match" && r.verdict !== "match_rounded") failed++;
    const recorded = r.recorded?.value ?? "nothing";
    console.log(`$${c.ticker} ${c.claim}: ${r.verdict ?? "no verdict"}, recorded ${recorded} for ${r.period ?? "no period"}`);
  }
  process.exit(failed ? 3 : 0);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
