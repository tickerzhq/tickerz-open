// OPM's separations file behind $QUIT (oracle/src/lib/indices/federalQuits.ts), read by the recount as the cosigner
// reads it. The file is made up: 1,001 quits outside the Pentagon, one in the Army and one retirement, packed with ZSTD as
// OPM's are. No network. Needs Node 22.15 or later, for ZSTD.
import assert from "node:assert/strict";
import { indexByTicker } from "../oracle/src/lib/indices/registry.ts";
import { readPeriod } from "../oracle/src/lib/oracle/recount.ts";

let passed = 0;
const check = async (name: string, fn: () => Promise<void>) => { await fn(); passed++; console.log(`ok ${name}`); };

const FILE = Buffer.from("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", "base64");
const QUIT = indexByTicker("QUIT")!;
const now = Date.parse("2026-12-31T17:00:00Z");
const list = [1, 2].map((version) => ({ filename: `separations_202610_${version}`, publishDate: "2026-12-02T17:02:07.665Z", version, current: version === 2, month: "10", year: "2026" }));
const answers = (body: Buffer) => (async (url: string | URL | Request) => String(url).endsWith("/files/separations?current=true") ? Response.json(list)
  : String(url).endsWith("/files/separations/2026/10/2/download") ? new Response(new Uint8Array(body)) : new Response("", { status: 404 })) as typeof fetch;

await check("a month is counted again from OPM's current file: quits outside the Pentagon, whenever they took effect", async () => {
  assert.equal((await readPeriod(QUIT, "2026-10-01", { now, fetchImpl: answers(FILE) })).value, 1001);
});
await check("a month OPM has not posted is no count", async () => {
  assert.equal((await readPeriod(QUIT, "2026-11-01", { now, fetchImpl: answers(FILE) })).value, null);
});
await check("a file cut short is an error, never a lower count", async () => {
  const r = await readPeriod(QUIT, "2026-10-01", { now, fetchImpl: answers(FILE.subarray(0, -30)) });
  assert.equal(r.value, null);
  assert.equal(r.error, "opm_bad_parquet");
});
console.log(`${passed} passed`);
