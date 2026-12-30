// The complaints file behind $CLUNKER (oracle/src/lib/indices/complaints.ts), read by the recount as the cosigner reads
// it, from a zip made here. No network.
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { indexByTicker } from "../oracle/src/lib/indices/registry.ts";
import { readPeriod, snapshotHash } from "../oracle/src/lib/oracle/recount.ts";

let passed = 0;
const check = async (name: string, fn: () => Promise<void>) => { await fn(); passed++; console.log(`ok ${name}`); };

const row = (number: string, day: string) => `${Array.from({ length: 51 }, (_, i) => (i === 1 ? number : i === 16 ? day.replaceAll("-", "") : "x")).join("\t")}\r\n`;
function zip(text: string, size = text.length): Buffer {
  const name = Buffer.from("complaints.txt"), packed = deflateRawSync(Buffer.from(text, "latin1"));
  const local = Buffer.alloc(30), dir = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(name.length, 26);
  dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(packed.length, 20); dir.writeUInt32LE(size, 24); dir.writeUInt16LE(name.length, 28);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 10); end.writeUInt32LE(local.length + name.length + packed.length, 16);
  return Buffer.concat([local, name, packed, dir, name, end]);
}
const CLUNKER = indexByTicker("CLUNKER")!;
const now = Date.parse("2026-12-30T17:00:00Z");
const answers = (name: string, body: Buffer) => (async (url: string | URL | Request) => String(url).endsWith(`_${name}.zip`) ? new Response(new Uint8Array(body)) : new Response("", { status: 404 })) as typeof fetch;

const file = zip(row("7", "2026-12-20") + row("7", "2026-12-20") + row("8", "2026-12-20") + row("9", "2026-12-28"));

await check("a day is counted again by complaint number, and the hash is the file's", async () => {
  const r = await readPeriod(CLUNKER, "2026-12-20", { now, fetchImpl: answers("2025-2026", file) });
  assert.equal(r.value, 2);
  assert.equal(snapshotHash(r.bytes), snapshotHash(file));
});
await check("a day with nothing seven days after it is no count", async () => {
  assert.equal((await readPeriod(CLUNKER, "2026-12-28", { now, fetchImpl: answers("2025-2026", file) })).value, null);
});
await check("in January the file still has last year's name until the new one is there", async () => {
  const r = await readPeriod(CLUNKER, "2026-12-20", { now: Date.parse("2027-01-02T17:00:00Z"), fetchImpl: answers("2025-2026", file) });
  assert.equal(r.value, 2);
});
await check("a short file is an error, never a lower count", async () => {
  const r = await readPeriod(CLUNKER, "2026-12-20", { now, fetchImpl: answers("2025-2026", zip(row("7", "2026-12-20") + row("9", "2026-12-28"), 99_999)) });
  assert.equal(r.value, null);
  assert.equal(r.error, "complaints_cut_short");
});
console.log(`${passed} passed`);
