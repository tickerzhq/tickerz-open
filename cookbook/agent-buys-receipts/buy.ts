/**
 * An agent buys Tickerz receipts by itself, then checks what it paid for. It reads the price first and stops there
 * unless told --buy. With --buy, the Alchemy CLI pays from an approved Agent Wallet, never more than --max, and every
 * receipt that comes back is hashed again: a receipt whose text does not match its digest fails the run.
 *   npx tsx cookbook/agent-buys-receipts/buy.ts                         the price, nothing paid
 *   npx tsx cookbook/agent-buys-receipts/buy.ts --buy --max 0.10        pays in USDC on Base, then checks
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const URL_ = "https://tickerz.com/api/receipts/full?limit=5";
export const BASE = "eip155:8453";
export const USDC_ON_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

type Accept = { scheme: string; network: string; asset: string; amount: string; payTo: string };
type Proof = { horizon: string; digest_sha256: string; canonical_json: string | null };
export type Receipts = { rows: { symbol: string; opened_at: string; proofs: Proof[] }[] };

/** Dollars to USDC's six decimals, exactly. Anything that is not a plain amount is refused. */
export function atomic(usd: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(usd);
  if (!m) throw new Error(`not an amount: ${usd}`);
  return BigInt(m[1] + (m[2] ?? "").padEnd(6, "0"));
}

/** The USDC on Base offer in a 402 answer's PAYMENT-REQUIRED header, or null when there is none. */
export function offerOf(header: string | null): Accept | null {
  if (!header) return null;
  const quote = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as { accepts?: Accept[] };
  return quote.accepts?.find((a) => a.scheme === "exact" && a.network === BASE && a.asset.toLowerCase() === USDC_ON_BASE.toLowerCase()) ?? null;
}

/** Every receipt's text hashed again. */
export function check(r: Receipts): { checked: number; wrong: string[]; unreadable: number } {
  const wrong: string[] = [];
  let checked = 0, unreadable = 0;
  for (const row of r.rows) for (const p of row.proofs) {
    if (p.canonical_json == null) { unreadable++; continue; }
    checked++;
    if (createHash("sha256").update(p.canonical_json, "utf8").digest("hex") !== p.digest_sha256) wrong.push(`${row.symbol} ${row.opened_at} ${p.horizon}`);
  }
  return { checked, wrong, unreadable };
}

async function main(argv: string[]): Promise<number> {
  const at = argv.indexOf("--max");
  const max = at >= 0 ? argv[at + 1] ?? "" : "";
  const res = await fetch(URL_, { headers: { "user-agent": "tickerz-cookbook" } });
  const offer = res.status === 402 ? offerOf(res.headers.get("payment-required")) : null;
  if (!offer) { console.error(`no USDC offer on Base (HTTP ${res.status})`); return 1; }
  const usd = (Number(offer.amount) / 1e6).toFixed(2);
  console.log(`price: ${usd} USDC on Base, to ${offer.payTo}`);
  if (!argv.includes("--buy")) { console.log("nothing paid"); return 0; }
  if (!max) { console.error("--buy needs --max, the most to pay in USDC"); return 2; }
  if (BigInt(offer.amount) > atomic(max)) { console.log(`over the limit of ${max}, nothing paid`); return 0; }

  // The CLI signs inside the wallet session: this script never sees a key. Its own cap is the same number.
  const paid = spawnSync("alchemy", ["--json", "--no-interactive", "x402", "request", URL_, "--scheme", "exact", "-n", "base-mainnet", "--max-payment", max], { encoding: "utf8", maxBuffer: 64 << 20 });
  if (paid.error) { console.error("the Alchemy CLI is not installed: npm i -g @alchemy/cli"); return 1; }
  if (paid.status !== 0) { console.error((paid.stderr || paid.stdout).trim()); return 1; }
  const out = JSON.parse(paid.stdout) as { body?: Partial<Receipts>; payment?: { amountUSDC?: string | null; transaction?: string | null } };
  console.log(`paid: ${out.payment?.amountUSDC ?? "unknown"} USDC, transaction ${out.payment?.transaction ?? "not named"}`);
  if (!Array.isArray(out.body?.rows)) { console.error("no receipts in the answer"); return 1; }
  const body: Receipts = { rows: out.body.rows };
  const c = check(body);
  console.log(`receipts: ${body.rows.length}, proofs that match their text: ${c.checked - c.wrong.length} of ${c.checked}`);
  if (c.unreadable) console.log(`no text to check: ${c.unreadable}`);
  for (const w of c.wrong) console.error(`does not match: ${w}`);
  return c.wrong.length || !c.checked ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
