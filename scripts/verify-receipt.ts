/*
 * Check one Tickerz receipt with this repo's code and records, and refuse it if a part it checks was altered.
 *
 *   npm run receipt -- MINTS 2026-12-26      an index's number: fetch its receipt and check it (no period: the newest)
 *   npm run receipt -- MINTS --forecast      the forecast of the index's next number (with a day: as that day's seal holds it)
 *   npm run receipt -- --series EPR [day]    a found dataset's count in the close signed that day, by symbol or dataset id
 *   npm run receipt -- receipt.json          a receipt someone gave you, with no network ("-" reads stdin)
 *
 *   --full        also read the published rule and the Bitcoin block, and count most index numbers again
 *   --bitcoin     only the Bitcoin block of those, from blockstream.info
 *   --rule HASH   hold the receipt to the rule hash you expect
 *   --require A,B refuse the receipt unless these checks pass, by the names printed
 *   --recount KEY refuse the receipt unless this recount key signed it: tickerz, your own, or one you agreed on. Once for each key
 *   --recounts DIR where your own recount's files are (npm run own-recount writes them), if not recounts
 *   --save FILE   write the receipt to a file, to check later or pass on
 *
 * The answer comes from src/receipt.ts and src/receiptOnline.ts. The `checked` verdict tickerz.com sends beside a
 * receipt is never read.
 * Exit 0: nothing was refused. Exit 1: refused, or a check in --require did not pass. Exit 2: no version 2 receipt to check, or --bitcoin or --full could not
 * finish. Exit 3: nothing was refused, and the source now gives another number.
 * README, "Check a receipt", says what an accepted receipt proves and what it does not.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { recountKey } from "../evm/recounts";
import { confirmReceipt, COSIGNER, KINDS, mirrorDigests, mirrorProofDays, RECEIPT_SCHEMA, shapeProblem, unmet, verifyReceipt, type Check, type FactoryReceipt, type Receipt } from "../src/receipt";
import { checkRuleText, checkSourceBytes, readFactoryCount, readForecast, readPrint, recountNow } from "../src/receiptOnline";
import { recountCheck } from "../src/recountCheck";
import { isCalendarDay } from "../src/seal";

const USAGE = `Usage: npm run receipt -- TICKER [YYYY-MM-DD] | TICKER [YYYY-MM-DD] --forecast | --series ID [YYYY-MM-DD] | FILE.json | -
       [--full] [--bitcoin] [--rule HASH] [--require CHECK,CHECK] [--recount KEY] [--recounts DIR] [--save FILE]`;

function stop(message: string): never {
  console.error(plain(message));
  process.exit(2);
}

/** Text from a receipt without control characters, so it cannot redraw the screen or add a line. */
function plain(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "?");
}
const line = (c: Check) => console.log(`${c.status.toUpperCase()}  ${c.id.padEnd(15)} ${plain(c.detail)}`);
const show = (scaled: string, decimals: number, least = decimals) =>
  (Number(scaled) / 10 ** decimals).toLocaleString("en-US", { minimumFractionDigits: least, maximumFractionDigits: decimals });

/** The day a factory close was signed for, from the signed text itself. */
function closeDay(r: FactoryReceipt): string {
  try {
    return String((JSON.parse(r.proof.factory.canonical) as { day?: unknown }).day);
  } catch {
    return "an unreadable day";
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { rule: { type: "string" }, require: { type: "string", multiple: true }, recount: { type: "string", multiple: true }, recounts: { type: "string", default: "recounts" }, bitcoin: { type: "boolean" }, full: { type: "boolean" }, forecast: { type: "boolean" }, series: { type: "string" }, save: { type: "string" } },
  });
  const { series, forecast } = values;
  const what = series ?? positionals.shift();
  const isFile = series === undefined && (what === "-" || !!what?.endsWith(".json"));
  const period = positionals.shift();
  if (!what || positionals.length || (period && (isFile || !isCalendarDay(period))) || (forecast && (isFile || series !== undefined))) stop(USAGE);
  if (values.rule !== undefined && !/^[0-9a-f]{64}$/.test(values.rule)) stop("--rule takes a SHA-256: 64 lowercase hex characters");
  const required = values.require?.flatMap((s) => s.split(",")).map((s) => s.trim());
  // An empty name would ask for nothing and look like a demand that was met.
  if (required?.some((id) => !/^[a-z_]+$/.test(id))) stop("--require takes the names of checks, such as cosignatures,seal_entry");
  const keys = [...new Set(values.recount?.map(recountKey))];
  const ticker = what.replace(/^\$/, "").toUpperCase();
  if (!isFile && series === undefined && !/^[A-Z0-9.]{2,20}$/.test(ticker)) stop(USAGE);

  let receipt: unknown;
  if (isFile) {
    const body = JSON.parse(readFileSync(what === "-" ? 0 : what, "utf8")) as unknown;
    // The endpoint wraps the receipt; a saved file may hold either. A body that is a receipt itself is never unwrapped.
    receipt = body && typeof body === "object" && "receipt" in body && !("schema" in body) ? body.receipt : body;
  } else receipt = series !== undefined ? await readFactoryCount(series, period) : forecast ? await readForecast(ticker, period) : await readPrint(ticker, period);
  const { schema, kind } = (receipt ?? {}) as { schema?: unknown; kind?: unknown };
  if (schema !== RECEIPT_SCHEMA || !(KINDS as readonly unknown[]).includes(kind)) stop(`This reads ${KINDS.join(", ")} receipts of ${RECEIPT_SCHEMA}. Got schema ${JSON.stringify(schema)}, kind ${JSON.stringify(kind)}.`);
  if (values.save) writeFileSync(values.save, `${JSON.stringify(receipt, null, 1)}\n`);

  const r = shapeProblem(receipt) ? null : (receipt as Receipt);
  if (r) {
    const { subject: s, value: v, vintage } = r;
    // A genuine receipt for something else is not an answer to what was asked. The day asked for a series is its close's,
    // and for a forecast its seal's.
    const other = series !== undefined ? r.kind !== "factory_count" || ![r.proof.factory.leaf.id, r.proof.factory.leaf.code].includes(series) || (!!period && closeDay(r) !== period)
      : !isFile && (r.kind !== (forecast ? "forecast" : "print") || s.ticker !== ticker || (!!period && (forecast ? r.anchors.seal?.day : s.period) !== period));
    if (other) {
      console.log(plain(`REFUSED: asked for ${series ?? `$${ticker}`}${period ? ` ${period}` : ""}, got ${r.kind} $${s.ticker} ${s.period}`));
      process.exit(1);
    }
    const range = r.kind === "forecast" ? r.proof.virgil.receipt.output : null;
    const number = range ? `${show(v.scaled, v.decimals, 0)} ${v.unit}, 8 in 10 between ${show(String(range.p10), v.decimals, 0)} and ${show(String(range.p90), v.decimals, 0)}` : `${show(v.scaled, v.decimals)} ${v.unit}`;
    const signed = r.kind === "factory_count" ? `, in the close of ${closeDay(r)}` : range && r.anchors.seal ? `, in the seal of ${r.anchors.seal.day}` : "";
    console.log(`${plain(`The receipt says: $${s.ticker} ${s.period}, ${vintage.status}: ${number}${signed}`)}\n`);
  }

  const seal = r?.anchors.seal;
  const proofDays = r && seal && isCalendarDay(seal.day) ? mirrorProofDays(r.subject.ticker, seal.day) : null;
  const opts = { cosigners: [COSIGNER], ruleHash: values.rule, proofDays, sealDigests: mirrorDigests() };
  const block = !!(values.bitcoin || values.full);
  const verdict = block ? await confirmReceipt(receipt, opts) : verifyReceipt(receipt, opts);
  verdict.checks.forEach(line);

  // What the receipt does not hold, tied to the hashes it is signed over. Only for a receipt nothing refused.
  const more: Check[] = [];
  let differs = false;
  if (r && verdict.ok && (!isFile || values.full)) {
    const note = (c: Check) => {
      more.push(c);
      line(c);
    };
    note(await checkRuleText(r));
    if (r.kind === "factory_count") note(await checkSourceBytes(r));
    if (r.kind === "print" && values.full) {
      const again = await recountNow(r);
      differs = again.differs;
      note(again.check);
    }
  }

  const named = r ? keys.map((key) => recountCheck(r, key, values.recounts)) : [];
  named.forEach(line);

  const all = [...verdict.checks, ...more, ...named];
  const refused = all.filter((c) => c.status === "fail").map((c) => c.id);
  if (!verdict.ok || refused.length) {
    console.log(`\nREFUSED: ${refused.join(", ")}`);
    process.exit(1);
  }
  const short = unmet(all, required);
  if (short.length) {
    console.log(`\n${plain(`REFUSED: you required ${short.join("; ")}`)}`);
    process.exit(1);
  }
  console.log(`\nACCEPTED: Tickerz signed this ${r?.kind === "forecast" ? "forecast" : "number"} and no check failed. ${all.filter((c) => c.status === "skip").length} skipped, with the reason beside each.${named.length ? " Each recount key you named signed it too." : ""}`);
  if (differs) {
    console.log("The source now gives another number: see recount_now above.");
    process.exit(3);
  }
  // A forecast made since the newest seal is in none yet, so it has no block to wait for.
  if (block && !verdict.anchored && (r?.kind !== "forecast" || seal)) stop("The receipt was not tied to a Bitcoin block: see the lines above.");
  if (more.some((c) => c.status === "skip") && values.full) stop("Not everything --full asks for could be checked: see the last lines above.");
}

main().catch((e) => stop(e instanceof Error ? e.message : String(e)));
