/*
 * Which Tickerz indexes a market may settle on today, read from the record rather than typed into a list: the
 * `rules` block of https://tickerz.com/.well-known/tickerz-signer.json gives each index's rule version, rule hash,
 * settlement rights and `settleable`, and the `solana` block gives each index's feed account. One request, no key.
 *
 *   npx tsx cookbook/which-tickers-can-list/which-can-list.ts           settleable indexes only
 *   npx tsx cookbook/which-tickers-can-list/which-can-list.ts --all     every index, with the rights that hold it back
 *
 * Before writing a contract on one, read its full rule (GET /api/v1/indices/{ticker}/rule, MCP tool get_rule):
 * source, transform, revision policy, the terms page and the quoted clause.
 */

type Rule = { version: number; hash: string; settleable: boolean; rights: string };
type SignerFile = {
  rules: Record<string, Rule>;
  solana: { cluster: string; program: string; feeds: Record<string, string> };
};

export function settleRows(file: SignerFile, all = false) {
  return Object.entries(file.rules)
    .filter(([, r]) => all || r.settleable)
    .map(([ticker, r]) => ({ ticker, ...r, feed: file.solana.feeds[ticker] ?? null }));
}

async function main() {
  const all = process.argv.includes("--all");
  const res = await fetch("https://tickerz.com/.well-known/tickerz-signer.json", {
    headers: { "user-agent": "tickerz-open-cookbook/which-settle" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`tickerz-signer.json answered ${res.status}`);
  const file = (await res.json()) as SignerFile;
  const rows = settleRows(file, all);
  console.log(`${rows.filter((r) => r.settleable).length} of ${Object.keys(file.rules).length} indexes a market can be built on (Solana ${file.solana.cluster}, program ${file.solana.program})`);
  for (const r of rows) {
    console.log(`  $${r.ticker.padEnd(10)} ${r.settleable ? "settleable" : "display   "}  rule v${r.version} ${r.hash.slice(0, 12)}...  rights ${r.rights.padEnd(15)} feed ${r.feed ?? "none"}`);
  }
}

if (process.argv[1]?.endsWith("which-can-list.ts")) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
