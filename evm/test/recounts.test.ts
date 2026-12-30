import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { COSIGN, onFile, recountKey, TICKERZ } from "../recounts";
import { address, seal, report, sign, to58 } from "./signing";

const DIR = mkdtempSync(path.join(tmpdir(), "recounts-")), ME = address(3);
process.on("exit", () => rmSync(DIR, { recursive: true, force: true }));
/** A file as npm run own-recount writes it, but for what is changed. */
function put(kind: "cosigns" | "finals", hash: string, key = 3, change: object = {}) {
  const folder = path.join(DIR, address(key), kind);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `${hash}.json`), JSON.stringify({ report_hash: hash, ...sign(key, COSIGN, hash), at: "2026-12-30T12:00:00.500Z", ...change }));
}

test("--recount takes tickerz or a real public key, and never repeats what was typed", () => {
  assert.equal(recountKey("tickerz"), TICKERZ);
  assert.equal(recountKey(ME), ME);
  // The zero point and one of order 2: anyone can sign for those.
  const zero = to58(Uint8Array.from({ length: 32 }, (_, i) => (i ? 0 : 1))), two = to58(Uint8Array.from({ length: 32 }, (_, i) => (i === 0 ? 0xec : i === 31 ? 0x7f : 0xff)));
  for (const bad of ["", "Tickerz", zero, two, "z".repeat(44), "../finals", `${ME} `]) assert.throws(() => recountKey(bad), { message: "--recount takes tickerz, or a public key in base58" }, bad);
});

test("a signature on file counts only for its own key and report", () => {
  const { hash } = seal(report()), other = seal(report({ value: "6" })).hash;
  assert.equal(onFile(DIR, ME, "finals", hash), null);
  put("finals", hash);
  assert.deepEqual(onFile(DIR, ME, "finals", hash), { signature: sign(3, COSIGN, hash), at: Date.parse("2026-12-30T12:00:00Z") / 1000 });
  assert.equal(onFile(DIR, ME, "cosigns", hash), null, "a folder stands for itself");
  assert.equal(onFile(DIR, ME, "finals", `../finals/${hash}`), null, "only a hash becomes a path");
  // What else the file says of itself is not believed, and not needed.
  put("finals", hash, 3, { by: address(4), ticker: "OTHER", value: "9" });
  assert.equal(onFile(DIR, ME, "finals", hash)?.signature.by, ME);
  const wrong = { message: `${path.join(DIR, ME, "finals", `${hash}.json`)}: not that key's signature on this report` };
  for (const change of [{ signature: sign(4, COSIGN, hash).signature }, { signature: sign(3, COSIGN, other).signature }, { signature: sign(3, "tickerz-report-v1:", hash).signature }, { signature: undefined }, { at: "soon" }, { at: undefined }]) {
    put("finals", hash, 3, change);
    assert.throws(() => onFile(DIR, ME, "finals", hash), wrong, JSON.stringify(change));
  }
});
