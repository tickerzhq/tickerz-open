/**
 * The last check before a file of the signature log is pushed (.github/workflows/signature-log.yml). One file that a
 * reader cannot read stops every reader, and the job that wrote it runs installed packages. So the job that pushes
 * reads the whole log again here, with Node alone and nothing installed.
 *
 *   node scripts/log-guard.mjs <new file>...
 *
 * It is src/signature-log.ts `check` once more, written apart from it. test/signature-log.test.ts holds the two together.
 */
import { createHash, createPublicKey, verify } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/** The publisher's key and its closed ones, read from the text of the file that names them. Node alone may not run TypeScript. */
function publishers(text) {
  const now = [...text.matchAll(/^export const SOLANA_PUBLISHER = "([^"]*)";$/gm)], closed = [...text.matchAll(/^export const CLOSED_PUBLISHERS: readonly ClosedKey\[\] = \[([^\]]*)\];$/gm)];
  const keys = [...now.map((m) => m[1]), ...closed.flatMap((m) => [...m[1].matchAll(/\bkey: "([^"]*)"/g)].map((k) => k[1]))];
  if (now.length !== 1 || closed.length !== 1 || closed[0][1].split("key:").length !== keys.length || !keys.every((k) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(k))) throw new Error("the publisher's keys could not be read");
  return keys;
}
/** Whose signatures the log may hold: the keys in scripts/signature-log.ts. */
const SIGNERS = { publisher: publishers(readFileSync("oracle/src/lib/oracle/keys.ts", "utf8")), recount: ["7TYVLzDyAGspQ2FSH1H4D8kzrocuQqSRMM48frr3EjZ3"] };
const PREFIX = { publisher: "tickerz-report-v1:", recount: "tickerz-cosign-v1:" };
/** How old a new file may be, and how far ahead of this clock, in seconds. */
const OLDEST = 3600, AHEAD = 300;
const ABC = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function base58(text, length) {
  let n = 0n;
  for (const c of text) n = n * 58n + BigInt(ABC.indexOf(c));
  const zeros = /^1*/.exec(text)[0].length, hex = n === 0n ? "" : n.toString(16), bytes = Buffer.concat([Buffer.alloc(zeros), Buffer.from(hex.padStart(hex.length + (hex.length % 2), "0"), "hex")]);
  if (bytes.length !== length) throw new Error("bad_signature");
  return bytes;
}
/** How a proof of a file starts: what every OpenTimestamps file starts with, and the kind of hash that comes next. */
const PROOF = Buffer.from("004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e892940108", "hex");
const keyOf = (address) => createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), base58(address, 32)]), format: "der", type: "spki" });
const keys = new Map(Object.values(SIGNERS).flat().map((a) => [a, keyOf(a)]));

const dir = "signatures", added = new Set(process.argv.slice(2).map((f) => path.basename(f))), now = Date.now() / 1000, seen = new Set();
let before = "none";
for (const name of readdirSync(dir)) if (!lstatSync(path.join(dir, name)).isFile()) { console.log(`::error::${name} is no plain file`); process.exit(1); }
for (const name of readdirSync(dir).filter((n) => n.endsWith(".txt")).sort()) {
  const no = (why) => { console.log(`::error::${name}: ${why}`); process.exit(1); };
  const text = readFileSync(path.join(dir, name), "utf8"), [head, at, previous, ...lines] = text.split("\n");
  if (head !== "tickerz-signature-log-v1" || !/^at \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(at) || lines.pop() !== "" || !lines.length) no("not a file of the log");
  if (`${at.slice(3).replaceAll(":", "-")}.txt` !== name) no("its name is not the time in it");
  if (previous !== `previous ${before}`) no("it does not follow the file before it");
  const age = now - Date.parse(at.slice(3)) / 1000;
  // A file counts from the time written in it, so one that is late is not pushed: the next run writes its lines again.
  if (added.has(name) && !(age <= OLDEST)) no("written more than an hour ago");
  if (added.has(name) && !(age >= -AHEAD)) no("its time has not come");
  for (const [i, line] of lines.entries()) {
    const m = /^(publisher|recount) ([0-9a-f]{64}) ([1-9A-HJ-NP-Za-km-z]{32,44}) ([1-9A-HJ-NP-Za-km-z]{64,88})$/.exec(line);
    if (!m || !SIGNERS[m[1]].includes(m[3])) no(`line ${i + 4} is no signature by a known key`);
    if (i > 0 && line <= lines[i - 1]) no("its lines are not in order");
    const [, kind, hash, by, signature] = m, id = `${kind} ${hash} ${by}`;
    if (seen.has(id)) no(`line ${i + 4} is in the log already`);
    seen.add(id);
    let good = false;
    try {
      const bytes = base58(signature, 64);
      good = !(bytes[0] === 1 && bytes.subarray(1, 32).every((b) => b === 0)) && verify(null, Buffer.concat([Buffer.from(PREFIX[kind]), Buffer.from(hash, "hex")]), keys.get(by), bytes);
    } catch { good = false; }
    if (!good) no(`line ${i + 4} is not a good signature`);
  }
  const hash = createHash("sha256").update(text, "utf8").digest(), proof = readFileSync(path.join(dir, `${name}.ots`));
  if (!proof.subarray(0, PROOF.length + 32).equals(Buffer.concat([PROOF, hash]))) no("its proof is of something else");
  before = hash.toString("hex");
}
for (const name of added) if (!readdirSync(dir).includes(name)) { console.log(`::error::${name} is not here`); process.exit(1); }
