/**
 * npm run settle -- question.json reports.json
 *
 * Says what a yes or no question on a Tickerz number pays, and why. The signatures are checked here against the two
 * published keys. It uses no network, and it knows only the reports in that file. A recount counts from when it was signed,
 * as a contract counts it from when it arrives. `--at 2026-12-06T15:10:12Z` answers
 * as of an earlier moment. `--recount KEY` asks for that recount's signature in place of Tickerz's own, from the files npm
 * run own-recount wrote (`--recounts DIR`, recounts if left out). Name two, and both have to give the same answer.
 *
 * npm run -s settle -- reports JOBS 2026-11-01 > reports.json
 *
 * Asks tickerz.com for the signed reports of one period and prints them, each with the time it was asked for (`read_at`) and,
 * once Tickerz's recount has signed a final one, the time it did (`recounted_at`, from the recount's public file). A
 * month is named by its first day, a week by its last. The answer is as of five minutes before that time, not today: the
 * file cannot hold a correction signed after it was made, and a report carries the time its run began.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { PUBLISHER } from "./keys";
import { onFile, recountKey, seenBy, settleAll, TICKERZ } from "./recounts";
import { knownUntil, recountIn, reports, utc, withRecounts, type Entry } from "./reports";
import { questionId, reportWith, seconds, settle, type Question } from "./settle";

const LIVE = { publisher: PUBLISHER, recount: TICKERZ };
const utcOr = (t: number | null) => t && utc(t);

function answer(question: string, file: string, when: string | undefined, keys: readonly string[], dir: string) {
  const q = JSON.parse(readFileSync(question, "utf8")) as Question, entries = JSON.parse(readFileSync(file, "utf8")) as Entry[];
  if (!Array.isArray(entries)) throw new Error("the reports file is a list of { report }");
  const today = Math.floor(Date.now() / 1000), known = knownUntil(entries, today);
  const now = when === undefined ? known : seconds(when);
  if (now > today) throw new Error(`${when} has not come: reports can still arrive before it`);
  if (now > known) throw new Error(`these reports are known only up to ${utc(known)}: ask for them again`);
  // A wrong folder would read as a key that never signed, and that voids a question.
  for (const key of keys) if (key !== TICKERZ && !existsSync(path.join(dir, key))) throw new Error(`${dir} has no folder for ${key}. Name the folder npm run own-recount wrote with --recounts`);
  const ours = recountIn(entries), filed = (key: string) => (hash: string) => onFile(dir, key, "finals", hash) ?? (key === TICKERZ ? ours(hash) : null);
  const all = keys.length ? settleAll(q, entries, now, LIVE.publisher, keys, dir, filed) : null;
  const { answer, why, report, fixed_at, ...rest } = all ?? settle(q, seenBy(entries, LIVE.publisher, TICKERZ, dir, ours), now, LIVE);
  const number = report && reportWith(entries, report);
  return {
    question_id: questionId(q), at: utc(now), answer, why,
    number: number ? { value: number.value, decimals: number.decimals, unit: number.unit, period: number.period, report } : null,
    fixed_at: utcOr(fixed_at),
    ...(all ? { recounts: all.each.map(({ recount, answer, why, report, fixed_at, refused }) => ({ recount, answer, why, report, fixed_at: utcOr(fixed_at), refused })) } : rest),
  };
}

const USAGE = "npm run settle -- question.json reports.json [--at 2026-12-06T15:10:12Z] [--recount KEY] [--recounts DIR]\nnpm run -s settle -- reports JOBS 2026-11-01 > reports.json";
function usage(): never {
  console.error(USAGE);
  process.exit(2);
}
function readArgs() {
  try {
    return parseArgs({ allowPositionals: true, options: { at: { type: "string" }, recount: { type: "string", multiple: true, default: [] }, recounts: { type: "string", default: "recounts" } } });
  } catch { return usage(); } // Never the error: it repeats what was typed, and that can be a secret.
}
const { values, positionals: args } = readArgs(), keys = values.recount.map(recountKey);
if (args.length === 3 && args[0] === "reports" && !keys.length) {
  const { entries } = await reports(args[1]!, args[2]!);
  if (!entries.length) throw new Error(`no signed report yet for ${args[1]} ${args[2]}`);
  console.log(JSON.stringify(await withRecounts(entries), null, 1));
}
else if (args.length === 2) console.log(JSON.stringify(answer(args[0]!, args[1]!, values.at, keys, values.recounts), null, 2));
else usage();
