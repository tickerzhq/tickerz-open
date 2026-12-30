/**
 * The key list, from a folder. No network, and no key is read or made. KEYS.md says what it is.
 *
 *   npm run keys -- check <folder> [--pin <hash>]   the lists in <folder>/*.json, with the signature log in <folder>/signatures
 *   npm run keys -- drill                           lose and steal every key, with test keys
 *
 * Tickerz has no key list yet, so `check` has nothing to hold a folder against unless you name a list yourself.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { DAY, loggedKeysets, openKeyset, PINNED_KEYSET, readKeysets, readLogs, realKey, type Keyset } from "../src/keyset";
import { drill } from "./key-drill";
import { read } from "./signature-log";

const { values, positionals: [word, folder] } = parseArgs({ allowPositionals: true, options: { pin: { type: "string" } } });

/** Text from a file that anyone may have written. It never starts a line of its own or moves the cursor. */
const plain = (v: unknown) => String(typeof v === "string" || typeof v === "number" ? v : "?").replace(/[^\x20-\x7e]+/g, " ").slice(0, 80);
const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

function check(dir: string, pin: string): boolean {
  const now = Math.floor(Date.now() / 1000), given: unknown[] = [], lists = new Map<string, Keyset>();
  let whole = true;
  const wrong = (line: string) => { whole = false; console.log(line); };
  for (const n of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
    try {
      const l: unknown = JSON.parse(readFileSync(path.join(dir, n), "utf8")), { k, hash, unsigned } = openKeyset(l);
      given.push(l);
      lists.set(hash, k);
      if (unsigned) wrong(`${plain(n)}: ${unsigned} of its signatures ${unsigned === 1 ? "is" : "are"} not good`);
    } catch (e) { wrong(`${plain(n)}: no list (${e instanceof SyntaxError ? "not JSON" : plain((e as Error).message)})`); }
  }
  const ring = readKeysets(given, pin, now), files = read(path.join(dir, "signatures"));
  // Only the order of the files is used here, not whether Bitcoin confirms them.
  const log = readLogs(files.map((f) => ({ ...f, blocks: [] }))), names = files.map((f) => f.name).sort();
  console.log(`List ${ring.version}, ${ring.hash}, expires ${day(ring.expiresAt)}`);
  if (ring.expiresAt < now) wrong("  It has expired.");
  for (const [key, k] of ring.keys) {
    console.log(`${k.role} ${key}: ${k.closed.length ? "closed" : "signs now"}`);
    for (const c of k.closed) {
      console.log(`  list ${c.version}: ${c.reason}, ${c.last_good_log === null ? "no log is good" : `its signatures count up to ${names[log.files.get(c.last_good_log) ?? -1] ?? "a log that is not here"}`}${c.reason === "exposed" ? "" : ", and those the log held when the list came"}`);
    }
  }
  for (const x of ring.ignored) wrong(`left out: ${x.list} (${x.why})`);
  // A reader takes who signed a list, and when, from the log and not from the copy here.
  const inLog = [...lists.keys()].filter((h) => ring.chain.includes(h) && [...log.held.keys()].some((x) => x.startsWith(`keyset ${h} `)));
  if (inLog.length) try {
    const now_ = loggedKeysets(given, pin, log).at(now);
    for (const h of inLog) if (!now_.chain.includes(h)) wrong(`${h}: the log holds signatures on this list, and a reader of the log does not follow it (${now_.ignored.find((x) => x.list === h)?.why ?? "under_signed"})`);
  } catch (e) { wrong(`A reader of the log stops (${plain((e as Error).message)})`); }
  // Said for a list nobody has signed yet too. Once two holders have signed one, none of this can be taken back.
  for (const h of new Set([...log.held.keys()].filter((x) => x.startsWith("keyset ")).map((x) => x.split(" ")[1]!))) if (!lists.has(h)) wrong(`${h}: the log holds a signature on this list, and it is not in this folder. Do not sign another one before you know what it is`);
  for (const [h, k] of lists) {
    const rivals = [...lists].filter(([x, y]) => x !== h && y.version === k.version && k.version > ring.version);
    if (rivals.length) wrong(`${h}: this folder has another list ${k.version}. Signing both would stop every open question`);
    for (const x of [k.publisher.key, k.recount.key, ...k.recovery]) if (!realKey(x)) wrong(`${h}: ${x} is not a real key`);
    if ((h === ring.hash || k.version > ring.version) && Date.parse(k.expires_at) / 1000 < now + 30 * DAY) wrong(`${h}: it expires within 30 days`);
    if (!ring.chain.includes(h) && k.version <= ring.version) wrong(`${h}: list ${k.version} is another list already. Signing this one too would stop every open question`);
    if (Date.parse(k.issued_at) / 1000 > now) wrong(`${h}: issued_at has not come yet`);
    if (Date.parse(k.expires_at) / 1000 < now && !ring.chain.includes(h)) wrong(`${h}: it has expired`);
    if (k.publisher.from > k.issued_at) wrong(`${h}: the publisher's key starts after the list is issued, and that date can never move`);
    for (const c of k.closes) if (c.last_good_log !== null && !log.files.has(c.last_good_log)) wrong(`${h}: names a log that is not in this folder, ${c.last_good_log}`);
  }
  return whole;
}

if (word === "drill" && !folder) {
  console.log(`${drill(console.log)} things checked, with test keys. The jobs that sign real numbers cannot do these steps yet (KEYS.md).`);
} else if (word === "check" && folder) {
  const pin = PINNED_KEYSET ?? values.pin;
  if (!pin) {
    console.log("No real key list exists yet, so there is nothing to check this folder against. The two keys in SECURITY.md sign every number.");
    process.exitCode = 2;
  } else {
    if (!PINNED_KEYSET) console.log("No real key list exists yet. This holds the folder against the list you named, which is not one from Tickerz.");
    try { if (!check(folder, pin)) process.exitCode = 1; } catch (e) { console.log(`stopped: ${plain((e as Error).message)}`); process.exitCode = 1; }
  }
} else {
  console.error("npm run keys -- check <folder> [--pin <hash>]\nnpm run keys -- drill");
  process.exitCode = 2;
}
