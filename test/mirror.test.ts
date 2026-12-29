/**
 * The mirror's rules (scripts/mirror.ts): the record only grows, a first print never changes, a revision may change the
 * value beside it, and periods that aged out of the settlement file stay here. Plain asserts, no network.
 * Run: node --import tsx test/mirror.test.ts
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { BLOCK_TIMES, agedOut, check, correctBlockTime, parseCsv, planForecasts, planMirror, planPrints, splitLines } from "../scripts/mirror";
import { checkSeal } from "../src/seal";

let passed = 0;
function ok(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok ${name}`);
}

const HEAD = "ticker,period,value,settlement_value,revised,revised_on,band,z,proof_day,bitcoin_height,proof_url\n";
const proof = "2026-10-17,971861,https://tickerz.com/api/indices/proof?day=2026-10-17";
// LAYOFFS 2026-10-10 as this repo held it, and as the settlement file served it on 2026-10-24 after the Department of
// Labor revised the week: the value moved, the first print (settlement_value) did not.
const HELD = `LAYOFFS,2026-10-10,191033,191033,false,,Quiet,0.2,${proof}\n`;
const REVISED = `LAYOFFS,2026-10-10,191099,191033,true,2026-10-24,Quiet,0.2,${proof}\n`;
const rows = (text: string) => parseCsv(HEAD + text).slice(1);

ok("a revision changes the value beside an unchanged first print: clean", () => {
  assert.deepEqual(check("LAYOFFS", rows(HELD), rows(REVISED)), []);
});

ok("a changed first print fails, whatever the revision flag says", () => {
  const moved = REVISED.replace(",191033,true,", ",191034,true,");
  assert.deepEqual(check("LAYOFFS", rows(HELD), rows(moved)), ["LAYOFFS 2026-10-10: first print was 191033, the new file says 191034"]);
});

ok("a value that changes with no revision fails", () => {
  const quiet = REVISED.replace(",true,2026-10-24,", ",false,,");
  assert.deepEqual(check("LAYOFFS", rows(HELD), rows(quiet)), ["LAYOFFS 2026-10-10: value was 191033, the new file says 191099 with no revision"]);
});

ok("a period with no first print yet keeps its value", () => {
  const unsettled = "MINTS,2026-10-23,48973,,false,,Quiet,0.1,,,\n";
  assert.deepEqual(check("MINTS", rows(unsettled), rows(unsettled)), []);
  assert.deepEqual(check("MINTS", rows(unsettled), rows(unsettled.replace("48973", "48990"))), ["MINTS 2026-10-23: first print was 48973, the new file says 48990"]);
  assert.deepEqual(check("MINTS", rows(unsettled), rows(unsettled.replace("48973,,", "48973,48973,"))), [], "its first print arriving is not a change");
});

// The Dec 9 mirror saw the live Dec 8 count at 00:18 UTC, before the next hourly read and the daily seal.
const prior = "MINTS,2026-12-07,43458,43458,false,,Normal,0.7,2026-12-08,979286,https://tickerz.com/api/indices/proof?day=2026-12-08\n";
const early = "MINTS,2026-12-08,44323,,false,,Quiet,0.9,,,\n";
const sealed = "MINTS,2026-12-08,45107,45107,false,,Quiet,1.1,2026-12-09,979432,https://tickerz.com/api/indices/proof?day=2026-12-09\n";

ok("a new MINTS day waits through the last hourly read until the seal arrives", () => {
  const history = HEAD + prior;
  const before = planPrints("MINTS", history, history + early);
  assert.equal(before?.text, history);
  const after = planPrints("MINTS", history, history + early.replace("44323", "45107"));
  assert.equal(after?.text, history);
  const final = planPrints("MINTS", history, history + sealed);
  assert.deepEqual(final?.problems, []);
  assert.equal(final?.text, history + sealed);
});

ok("new MINTS days need both settlement and proof day, even on the first run", () => {
  const valueOnly = early.replace("44323,,", "44323,44323,");
  const dayOnly = sealed.replace("45107,45107,", "45107,,");
  for (const pending of [early, valueOnly, dayOnly]) {
    assert.equal(planPrints("MINTS", null, HEAD + pending)?.text, null);
    assert.equal(planPrints("MINTS", null, HEAD + prior + pending)?.text, HEAD + prior);
  }
  const awaitingBlock = sealed.replace(",979432,", ",,").trimEnd() + "\r\n";
  assert.equal(planPrints("MINTS", null, HEAD + awaitingBlock)?.text, HEAD + awaitingBlock);
});

ok("an existing unsealed MINTS observation still blocks a conflicting seal", () => {
  const history = HEAD + prior + early;
  assert.equal(planPrints("MINTS", history, history)?.text, history);
  assert.deepEqual(planPrints("MINTS", history, HEAD + prior + sealed)?.problems,
    ["MINTS 2026-12-08: first print was 44323, the new file says 45107"]);
});

ok("a pending new MINTS row cannot hide a missing period or erase older history", () => {
  const pending = early.replace("12-08", "12-06");
  const history = HEAD + prior;
  assert.deepEqual(planPrints("MINTS", history, HEAD + pending + sealed)?.problems,
    ["MINTS 2026-12-07: in this repo, missing from the new file"]);
  assert.equal(planPrints("MINTS", history, HEAD + early)?.text, history);
});

ok("other tickers still mirror new observations before the first seal", () => {
  const download = HEAD + "BROKE,2026-09-19,4990,,false,,Quiet,-0.6,,,\n";
  assert.equal(planPrints("BROKE", null, download)?.text, download);
  assert.equal(planPrints("LAYOFFS", HEAD + HELD, HEAD + REVISED)?.text, HEAD + REVISED);
});

ok("a first print that arrives with a revision is clean when it is the value held here", () => {
  // BROKE 2026-09-19 as this repo held it from Nov 13 2026 (mirrored before its seal), and as the settlement file
  // served it on Nov 17: sealed at 4990, the value held here, then revised by the source to 5004.
  const held = "BROKE,2026-09-19,4990,,false,,Quiet,-0.6,,,\n";
  const sealed = "BROKE,2026-09-19,5004,4990,true,2026-11-15,Quiet,-1.8,2026-11-13,975682,https://tickerz.com/api/indices/proof?day=2026-11-13\n";
  assert.deepEqual(check("BROKE", rows(held), rows(sealed)), []);
  assert.deepEqual(check("BROKE", rows(held), rows(sealed.replace(",4990,true,", ",4991,true,"))), ["BROKE 2026-09-19: first print was 4990, the new file says 4991"]);
  assert.deepEqual(check("BROKE", rows(held), rows(sealed.replace(",true,2026-11-15,", ",false,,"))), ["BROKE 2026-09-19: value was 4990, the new file says 5004 with no revision"]);
});

ok("a period missing from inside the new file's range fails; one older than its first period aged out", () => {
  const a = `LAYOFFS,2026-09-26,180000,180000,false,,Quiet,0.1,${proof}\n`;
  const b = `LAYOFFS,2026-10-03,185000,185000,false,,Quiet,0.1,${proof}\n`;
  assert.deepEqual(check("LAYOFFS", rows(a + b + HELD), rows(b + HELD)), [], "2026-09-26 aged out");
  assert.deepEqual(check("LAYOFFS", rows(a + b + HELD), rows(a + HELD)), ["LAYOFFS 2026-10-03: in this repo, missing from the new file"]);
});

ok("aged-out periods stay on top as this repo's own lines, under the new file's header", () => {
  const old = `${HEAD}LAYOFFS,2024-11-09,230008,230008,false,,,,${proof}\n${HELD}`;
  const fresh = `${HEAD}${REVISED}`;
  assert.equal(agedOut(old, fresh), `${HEAD}LAYOFFS,2024-11-09,230008,230008,false,,,,${proof}\n${REVISED}`);
  assert.equal(agedOut(fresh, fresh), fresh, "nothing older: the new file as it came");
});

ok("CSV and lines are read as Python reads them", () => {
  assert.deepEqual(parseCsv('a,"b,c","say ""hi"""\r\n\n,x\n'), [["a", "b,c", 'say "hi"'], [], ["", "x"]]);
  assert.deepEqual(splitLines("a\r\nb\nc"), ["a\r\n", "b\n", "c"]);
  assert.deepEqual(splitLines(""), []);
});

// Replay the two files as held and served, plus a later print, a still open day and another ticker.
const later = "MINTS,2026-12-09,43636,43636,false,,Quiet,0.7,2026-12-10,979550,https://tickerz.com/api/indices/proof?day=2026-12-10\n";
const pending = "MINTS,2026-12-11,48300,,false,,Normal,2.1,,,\n";
const sealFile = "daily-proofs/2026-12-09.json";
const sealBody = readFileSync("test/fixtures/seal-2026-12-09.json", "utf8");
const recountFile = "cosigns/f7d88892daed5ddb4f21cd2ed7cf6394013280b8bd55052c97c337301a4c50a0.json";
const local = new Map([
  ["prints/MINTS.csv", HEAD + prior + early], ["prints/LAYOFFS.csv", HEAD + HELD],
  [recountFile, readFileSync(recountFile, "utf8")],
]);
const incoming = HEAD + prior + sealed + later + pending;
const replay = (files = local, mints = incoming, seal = sealBody, layoffs = HEAD + REVISED) =>
  planMirror((file) => files.get(file) ?? null, async (url) => {
    if (url === "/api/indices/mints/history.csv") return mints;
    if (url === "/api/indices/layoffs/history.csv") return layoffs;
    if (url === "/api/indices/proof?day=2026-12-09") return seal;
    if (url.startsWith("/api/indices/proof?day=")) return JSON.stringify({ day: url.slice(-10), bitcoin_height: 1 });
    return HEAD;
  });

const run = await replay();
ok("the reviewed Dec 8 observation stays visible beside its separate proof while later days and other files advance", () => {
  const proof = JSON.parse(sealBody);
  assert.ok(checkSeal(proof, Buffer.from(proof.ots_proof_base64, "base64"), "2026-12-09").every((c) => c.ok));
  assert.equal(run.warnings.length, 1);
  assert.match(run.warnings[0], /MINTS 2026-12-08.*44323.*45107.*2026-12-09/);
  const writes = new Map(run.changed.map(([file, body]) => [file, body]));
  assert.equal(writes.get("prints/MINTS.csv"), HEAD + prior + early + later);
  assert.equal(writes.get("prints/LAYOFFS.csv"), HEAD + REVISED);
  assert.equal(writes.get(sealFile)?.trim(), sealBody.trim());
  assert.ok(writes.has("daily-proofs/2026-12-10.json"));
});

async function scenario(name: string, fn: () => Promise<void>) {
  await fn();
  passed++;
  console.log(`ok ${name}`);
}

const saved = new Map(local);
for (const [file, body] of run.changed) saved.set(file, body);

await scenario("the next run checks the copy already on disk and keeps the warning, without fetching the seal again", async () => {
  const next = await replay(saved, incoming, "should never be read");
  assert.deepEqual(next.changed, []);
  assert.deepEqual(next.warnings, run.warnings);
  await assert.rejects(replay(new Map(saved).set(sealFile, sealBody.replace("45107", "45108"))), /changed 2026-12-09 proof/);
});

await scenario("neither side of the reviewed pair may change, disappear or repeat", async () => {
  for (const row of ["", early + early, early.replace("44323", "44322"), sealed]) {
    await assert.rejects(replay(new Map(local).set("prints/MINTS.csv", HEAD + prior + row)), /original row/);
  }
  for (const row of ["", sealed + sealed, early, sealed.replace("45107", "45108"), sealed.replace("45107,false", "45108,true"),
    sealed.replace("false", "true"), sealed.replace("979432", "979433"), sealed.replace("12-09", "12-10")]) {
    await assert.rejects(replay(local, incoming.replace(sealed, row)), /settlement row/);
  }
  await assert.rejects(replay(saved, HEAD + prior + later), /settlement row/);
});

await scenario("the source window may move past Dec 8 while the original and its proof stay on file", async () => {
  const aged = await replay(saved, HEAD + later, "the proof is already stored");
  assert.deepEqual(aged.changed, []);
  assert.deepEqual(aged.warnings, run.warnings);
  const missing = new Map(saved).set("prints/MINTS.csv", HEAD + prior + later);
  await assert.rejects(replay(missing, HEAD + later), /original row/);
  const wrong = new Map(saved).set(sealFile, sealBody.replace("45107", "45108"));
  await assert.rejects(replay(wrong, HEAD + later), /changed 2026-12-09 proof/);
  await assert.rejects(replay(saved, HEAD + later + prior), /settlement row/);
});

await scenario("the exact recount and proof are required before a write can be planned", async () => {
  const missing = new Map(local);
  missing.delete(recountFile);
  await assert.rejects(replay(missing), /independent recount/);
  await assert.rejects(replay(new Map(local).set(recountFile, local.get(recountFile)!.replace("45107", "44323"))), /independent recount/);
  for (const wrong of [{ day: "2026-12-10" }, { digest_sha256: "changed" }, { canonical_json: "{}" },
    { bitcoin_height: 123 }, { ots_proof_base64: "" }]) {
    await assert.rejects(replay(local, incoming, JSON.stringify({ ...JSON.parse(sealBody), ...wrong })), /changed 2026-12-09 proof/);
  }
});

await scenario("the retained observation cannot mask another missing row, changed first print or proof", async () => {
  await assert.rejects(replay(saved, incoming.replace(later, "")), /MINTS 2026-12-09: .*missing/);
  await assert.rejects(replay(saved, incoming.replace(later, later + later)), /duplicate period/);
  await assert.rejects(replay(saved, incoming.replace("43636,false", "43637,true")), /first print was 43636/);
  await assert.rejects(replay(saved, incoming.replace("43636,", "43637,")), /with no revision/);
  await assert.rejects(replay(local, incoming, sealBody, HEAD + REVISED.replace("191033", "191034")), /LAYOFFS .*first print was 191033/);
  const wrong = new Map(local).set("daily-proofs/2026-12-10.json", JSON.stringify({ digest_sha256: "held" }));
  await assert.rejects(replay(wrong), /proof 2026-12-10: digest was held/);
});

await scenario("seven reviewed proofs take their own block's time and nothing else changes", async () => {
  const file = "daily-proofs/2026-12-24.json", [height, wrong, right] = BLOCK_TIMES["2026-12-24"];
  const live = readFileSync(file, "utf8");
  const held = live.replace(right, wrong), served = held.replace(wrong, right);
  assert.equal(JSON.parse(held).bitcoin_height, height);
  assert.equal(correctBlockTime("2026-12-24", held, served), served);
  assert.equal(correctBlockTime("2026-12-24", held, held), null); // tickerz.com is not corrected yet
  assert.throws(() => correctBlockTime("2026-12-24", held, held.replace(wrong, "2026-12-24T14:00:00+00:00")), /is 2026-12-24T13:53:07/);
  for (const [key, value] of [["digest_sha256", "0"], ["canonical_json", "{}"], ["ots_proof_base64", ""], ["bitcoin_height", 1], ["stamped_at", "x"]] as const) {
    assert.throws(() => correctBlockTime("2026-12-24", held, JSON.stringify({ ...JSON.parse(served), [key]: value })), new RegExp(key));
  }

  const plan = (files: Map<string, string>, proof: string) => planMirror((f) => files.get(f) ?? null, async (url) =>
    url === "/api/indices/proof?day=2026-12-24" ? proof : url === "/api/indices/proof?day=2026-12-09" ? sealBody
      : url === "/api/indices/mints/history.csv" ? incoming : url === "/api/indices/layoffs/history.csv" ? HEAD + REVISED
      : url.startsWith("/api/indices/proof?day=") ? "{}" : HEAD);
  const have = new Map(saved).set(file, held);
  assert.deepEqual((await plan(have, served)).changed, [[file, served, "proof 2026-12-24: Bitcoin block time corrected"]]);
  const waiting = await plan(have, held);
  assert.deepEqual(waiting.changed, []);
  assert.match(waiting.warnings.at(-1) ?? "", /2026-12-24.*still serves the wrong/);
  assert.deepEqual((await plan(new Map(have).set(file, served), "should never be read")).changed, []);
});

await scenario("the forecasts a proof stamps are saved once, as stamped, and a gap is asked for until it closes", async () => {
  const body = (day: string) => `{"day":"${day}"}`, file = (day: string) => `sealed-forecasts/${day}.json`;
  const proof = (day: string) => JSON.stringify({ day, canonical_json: JSON.stringify({ day, files: [{ name: "virgil-forecasts.json", sha256: createHash("sha256").update(body(day)).digest("hex"), bytes: 20 }] }) });
  const days = Array.from({ length: 20 }, (_, i) => `2027-01-${String(i + 1).padStart(2, "0")}`);
  const held = new Map([["daily-proofs/2026-12-28.json", JSON.stringify({ canonical_json: '{"rows":[]}' })], ["daily-proofs/2026-12-27.json", "{}"], ...days.map((d) => [`daily-proofs/${d}.json`, proof(d)] as const)]);
  const plan = async (files: Map<string, string>, send: (day: string) => string | null) => {
    const asked: string[] = [];
    const out = await planForecasts([...held.keys()].map((f) => f.slice(13)).concat("README.md"), (f) => files.get(f) ?? null, async (url) => {
      const day = url.slice(-10), sent = send(day);
      asked.push(day);
      if (sent === null) throw new Error("HTTP 503");
      return sent;
    });
    return { saved: out.changed.map(([f, text]) => [f, text]), warned: out.warnings.length, asked };
  };
  const all = await plan(held, body);
  assert.deepEqual(all.asked, [...days].reverse(), "every day that stamps a file, newest first, however old");
  assert.deepEqual(all.saved, [...days].reverse().map((d) => [file(d), body(d)]));
  // Only the oldest is missing: it is still asked for.
  const but = new Map([...held, ...days.slice(1).map((d) => [file(d), body(d)] as const)]);
  assert.deepEqual((await plan(but, body)).asked, [days[0]]);
  assert.deepEqual((await plan(new Map(but).set(file(days[0]), body(days[0])), body)).asked, []);
  // Other bytes than the stamped ones are never saved, and do not stop the others.
  const wrong = await plan(held, (d) => (d === days[19] ? "{}" : body(d)));
  assert.deepEqual([wrong.saved.length, wrong.warned], [19, 1]);
  // A site that does not answer costs three tries, not twenty.
  const down = await plan(held, () => null);
  assert.deepEqual([down.asked.length, down.saved.length, down.warned], [3, 0, 3]);
  const one = await plan(held, (d) => (d === days[19] ? null : body(d)));
  assert.deepEqual([one.saved.length, one.warned], [19, 1]);
});

ok("the prints are written before the forecasts are asked for", () => {
  const main = readFileSync("scripts/mirror.ts", "utf8").split("async function main()")[1];
  assert.ok(main.indexOf("save(prints)") > 0 && main.indexOf("save(prints)") < main.indexOf("planForecasts("));
});

ok("every listed proof here names the listed block, with the wrong time or its own", () => {
  for (const [day, [height, wrong, right]] of Object.entries(BLOCK_TIMES)) {
    const saved = JSON.parse(readFileSync(`daily-proofs/${day}.json`, "utf8"));
    assert.equal(saved.bitcoin_height, height);
    assert.ok([wrong, right].includes(saved.bitcoin_block_time), `${day}: ${saved.bitcoin_block_time}`);
    assert.ok(Date.parse(wrong) < Date.parse(right));
  }
});

console.log(`\n${passed} passed`);
