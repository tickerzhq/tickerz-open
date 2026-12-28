/*
 * Check one Tickerz print receipt with this repo's code and records, and refuse it if a part it checks was altered.
 *
 *   npm run receipt -- MINTS 2026-12-26      fetch that receipt from tickerz.com and check it (no period: the newest)
 *   npm run receipt -- receipt.json          check a receipt someone gave you, with no network ("-" reads stdin)
 *   npm run receipt -- receipt.json --rule HASH   also hold it to the rule hash you expect
 *   npm run receipt -- receipt.json --bitcoin     also read the Bitcoin block from blockstream.info
 *
 * The answer comes from src/receipt.ts. The `checked` verdict tickerz.com sends beside a receipt is never read.
 * Exit 0: nothing was refused. Exit 1: refused. Exit 2: no version 2 print receipt to check, or --bitcoin did not confirm it.
 * README, "Check a receipt", says what an accepted receipt proves and what it does not.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { confirmReceipt, COSIGNER, mirrorDigests, mirrorProofDays, RECEIPT_SCHEMA, shapeProblem, verifyReceipt, type PrintReceipt } from "../src/receipt";
import { isCalendarDay } from "../src/seal";

const USAGE = "Usage: npm run receipt -- TICKER [YYYY-MM-DD] | FILE.json | -   [--rule HASH] [--bitcoin]";

function stop(message: string): never {
  console.error(message);
  process.exit(2);
}

/** Text from a receipt without control characters, so it cannot redraw the screen or add a line. */
const plain = (text: string) => text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "?");

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { rule: { type: "string" }, bitcoin: { type: "boolean" } } });
  const [what, period] = positionals;
  const isFile = what === "-" || !!what?.endsWith(".json");
  if (!what || positionals.length > (isFile ? 1 : 2) || (period && !isCalendarDay(period))) stop(USAGE);
  if (values.rule !== undefined && !/^[0-9a-f]{64}$/.test(values.rule)) stop("--rule takes a SHA-256: 64 lowercase hex characters");

  const ticker = what.replace(/^\$/, "").toUpperCase();
  let body: unknown;
  if (isFile) body = JSON.parse(readFileSync(what === "-" ? 0 : what, "utf8"));
  else {
    if (!/^[A-Z0-9.]{2,20}$/.test(ticker)) stop(USAGE);
    const url = `https://tickerz.com/api/indices/${ticker.toLowerCase()}/receipt${period ? `?period=${period}` : ""}`;
    const res = await fetch(url, { headers: { "user-agent": "tickerz-open/receipt" }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) stop(`${url} answered ${res.status}`);
    body = await res.json();
  }
  // The endpoint wraps the receipt; a saved file may hold either. A body that is a receipt itself is never unwrapped.
  const receipt = body && typeof body === "object" && "receipt" in body && !("schema" in body) ? body.receipt : body;
  const { schema, kind } = (receipt ?? {}) as { schema?: unknown; kind?: unknown };
  if (schema !== RECEIPT_SCHEMA || kind !== "print") stop(`This reads print receipts of ${RECEIPT_SCHEMA}. Got schema ${JSON.stringify(schema)}, kind ${JSON.stringify(kind)}.`);

  const read = shapeProblem(receipt) ? null : (receipt as PrintReceipt);
  if (read) {
    const { subject: s, value: v, vintage } = read;
    if (!isFile && (s.ticker !== ticker || (period && s.period !== period))) {
      console.log(plain(`REFUSED: asked for $${ticker}${period ? ` ${period}` : ""}, got $${s.ticker} ${s.period}`));
      process.exit(1);
    }
    const number = (Number(v.scaled) / 10 ** v.decimals).toLocaleString("en-US", { minimumFractionDigits: v.decimals, maximumFractionDigits: v.decimals });
    console.log(`${plain(`The receipt says: $${s.ticker} ${s.period}, ${vintage.status}: ${number} ${v.unit}`)}\n`);
  }
  const seal = read?.anchors.seal;
  const proofDays = read && seal && isCalendarDay(seal.day) ? mirrorProofDays(read.subject.ticker, seal.day) : null;
  const opts = { cosigners: [COSIGNER], ruleHash: values.rule, proofDays, sealDigests: mirrorDigests() };
  const verdict = values.bitcoin ? await confirmReceipt(receipt, opts) : verifyReceipt(receipt, opts);
  for (const c of verdict.checks) console.log(`${c.status.toUpperCase()}  ${c.id.padEnd(15)} ${plain(c.detail)}`);

  if (!verdict.ok) {
    console.log(`\nREFUSED: ${verdict.checks.filter((c) => c.status === "fail").map((c) => c.id).join(", ")}`);
    process.exit(1);
  }
  const skipped = verdict.checks.filter((c) => c.status === "skip").length;
  console.log(`\nACCEPTED: Tickerz signed this number and no check failed. ${skipped} skipped, with the reason beside each.`);
  if (values.bitcoin && !verdict.anchored) stop("The receipt was not tied to a Bitcoin block: see the seal and bitcoin_stamp lines above.");
}

main().catch((e) => stop(e instanceof Error ? e.message : String(e)));
