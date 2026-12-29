// A signed number counted again from the source's kept answers (npm run replay), with no network.
// Run: node --import tsx test/evidence-replay.test.ts
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { indexByTicker } from "../oracle/src/lib/indices/registry";
import { evidenceFile, recorder, replayReport } from "../oracle/src/lib/oracle/evidence";
import { readPeriod, snapshotHash } from "../oracle/src/lib/oracle/recount";
import type { Report, ReportEnvelope } from "../oracle/src/lib/oracle/report";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0;
const ok = (cond: unknown, msg: string) => { assert.ok(cond, msg); passed++; };
const same = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); passed++; };

// $TENTS asks San Francisco and Seattle. These answers have the portals' shape and made-up counts.
const tents = indexByTicker("TENTS");
assert.ok(tents);
const cities = (async (url: string) => {
  const u = decodeURIComponent(String(url)).replaceAll("+", " "), sf = new URL(url).hostname === "data.sf.gov";
  const from = (/(?:requested_datetime|createddate) >= '([\d-]+)T/.exec(u) ?? [])[1];
  const n = sf ? "3711" : "6711";
  const rows = u.includes("count(*)") ? [{ m: `${from}T00:00:00.000`, n, i: n }] : [{ [sf ? "requested_datetime" : "createddate"]: `${from}T00:00:47.000` }];
  return new Response(JSON.stringify(rows), { status: 200, headers: { "content-type": "application/json" } });
}) as unknown as typeof fetch;
const now = Date.parse("2026-12-15T15:10:00Z"), period = "2026-11-01";
const rec = recorder(cities);
const read = await readPeriod(tents, period, { now, fetchImpl: rec.fetch });
assert.equal(read.value, 10422);
const sha = snapshotHash(read.bytes);
const source = { license: "Public domain", license_url: "https://example.org/terms", attribution: "Example" };
const made = await evidenceFile(tents, { period, provider: "source", value: 10422, now: new Date(now).toISOString(), snapshot_sha256: sha, source }, rec.kept(), {});
assert.ok("file" in made, JSON.stringify(made));

const report = (change: Partial<Report["sources"][number]> = {}, p = period): Pick<Report, "period" | "decimals" | "sources"> =>
  ({ period: p, decimals: 0, sources: [{ provider: "source", value: "10422", snapshot_sha256: sha, fetched_at: "2026-12-15T15:10:00Z", ...change }] });
const run = async (r = report(), bytes: Uint8Array = made.file, listed = [{ snapshot_sha256: r.sources[0]?.snapshot_sha256 ?? "", file: "kept" }]) =>
  (await replayReport(tents, r, listed, async () => bytes)).map((x) => (x.ok ? "match" : `${x.ok} ${x.why}`));

same(await run(), ["match"], "the kept answers give the signed number and hash");
same(await run(report({ value: "10423" })), ["false value"], "the signed number decides");
same(await run(report({ snapshot_sha256: "0".repeat(64) })), ["false hash"], "the signed hash decides");
same(await run(report({}, "2026-10-01")), ["false other_period"], "a file for another month is no proof");
ok((await run(report(), made.file.slice(0, 60)))[0]?.startsWith("false "), "a cut file is a mismatch");
same(await run(report(), made.file, []), ["null No file is listed for this read."], "no file is not a match");

// The command itself, on a real signed report whose read came before files were kept, then on one changed by a digit.
const signed = JSON.parse(readFileSync(path.join(root, "test/fixtures/report-jobs-2026-11-01.json"), "utf8")) as ReportEnvelope;
async function command(env: ReportEnvelope) {
  const server = createServer((req, res) => {
    const body = req.url?.includes("/evidence") ? { sources: env.report.sources.map((s) => ({ snapshot_sha256: s.snapshot_sha256, why: "Read before files were kept." })) } : env;
    res.setHeader("content-type", "application/json").end(JSON.stringify(body));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const child = spawn(process.execPath, ["--import", "tsx", "oracle/scripts/replay.ts", "JOBS", "2026-11-01"], { cwd: root, env: { ...process.env, TICKERZ_BASE: base } });
  let out = "";
  child.stdout.on("data", (b: Buffer) => { out += b.toString(); });
  child.stderr.on("data", (b: Buffer) => { out += b.toString(); });
  const code = await new Promise<number | null>((done) => child.on("close", done));
  server.close();
  return { code, out };
}
const none = await command(signed);
same(none.code, 2, none.out);
ok(none.out.includes("publisher signature valid") && none.out.includes("This is not a mismatch"), none.out);
const altered = await command({ ...signed, report: { ...signed.report, value: `${signed.report.value}0` } });
same(altered.code, 1, altered.out);
ok(altered.out.includes("NO MATCH"), altered.out);

console.log(`${passed} passed`);
