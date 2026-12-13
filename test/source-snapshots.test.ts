import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { collect, countDates, refresh, sourceUrl, validate, verifyArchive } from "../scripts/source-snapshots";

let passed = 0;
async function test(label: string, fn: () => unknown) {
  await fn();
  console.log("ok " + label);
  passed++;
}

const day = "2026-03-01";
const now = () => new Date(day + "T02:00:00.000Z");
const first = "2025-12-31T00:00:00.000";
const last = "2026-02-28T23:59:59.999";
const fields = ["filingdate", "application_date", "bidpost"] as const;
function bytes(stamps: string[], field = "filingdate") {
  return Buffer.from(JSON.stringify(stamps.map(stamp => ({ [field]: stamp }))) + "\n");
}

const get: typeof fetch = async (input, options) => {
  assert.equal(options?.redirect, "error");
  const field = new URL(String(input)).searchParams.get("$select")!;
  return new Response(bytes([first, first, last], field), { headers: { "Content-Type": "application/json;charset=utf-8" } });
};

await test("only the three fixed origin and column pairs, with both date bounds", () => {
  for (const [i, code] of (["PERM", "STRPA", "ROBO"] as const).entries()) {
    const url = new URL(sourceUrl(code, day));
    assert.equal(url.origin, "https://" + (i < 2 ? "data.nola.gov" : "data.lacity.org"));
    assert.equal(url.pathname, "/resource/" + ["rcm3-fn58", "en36-xvxg", "hf3r-utnq"][i] + ".json");
    const f = fields[i];
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      $select: f, $where: `${f} >= '2025-12-31T00:00:00' AND ${f} < '2026-03-01T00:00:00'`, $order: f + " ASC", $limit: "50000",
    });
  }
  assert.throws(() => sourceUrl("unknown" as "PERM", day));
  assert.throws(() => sourceUrl("ROBO", "2026-02-30"));
});

await test("timestamps count once per row on the source calendar, including duplicates and gaps", async () => {
  const series = await collect(day, get, now);
  for (const [i, s] of series.entries()) {
    assert.deepEqual(s.points, [["2025-12-31", 2], ["2026-02-28", 1]]);
    assert.equal(s.rows, 3);
    assert.equal(s.readAt, now().toISOString());
    assert.equal(s.sourceSha256, createHash("sha256").update(bytes([first, first, last], fields[i])).digest("hex"));
  }
  validate({ version: 1, series }, day);
});

await test("refuse malformed or incomplete answers and every out-of-window date", () => {
  for (const bad of [
    bytes([]), bytes(new Array(50_000).fill(last)), bytes([last, first]), bytes(["2025-12-30T23:59:59.999"]),
    bytes(["2026-03-01T00:00:00.000"]), bytes(["2026-02-29T01:00:00.000"]), bytes([last + "Z"]),
    bytes([last], "bidpost"), Buffer.from('[{"filingdate":"' + last + '","extra":true}]'), Buffer.from("null"),
  ]) assert.throws(() => countDates("PERM", day, bad));
});

await test("reject HTTP errors, partial content, non-JSON and oversized replies", async () => {
  for (const reply of [new Response("", { status: 503 }), new Response("", { status: 206 }), new Response("[]"),
    new Response(" ".repeat(4 * 1024 * 1024 + 1), { headers: { "content-type": "application/json" } })]) {
    await assert.rejects(collect(day, async () => reply, now), /^Error: PERM:/);
  }
});

await test("verify the source, day, digest format, row total and point order", async () => {
  const series = await collect(day, get, now);
  const s = series[0];
  for (const patch of [
    { resource: "wrong" }, { code: "ROBO" as const }, { rows: 4 }, { sourceSha256: "bad" },
    { readAt: "2026-03-02T00:00:00.000Z" }, { points: [...s.points].reverse() }, { points: [] },
    { points: [s.points[0], s.points[0]] }, { points: [["2026-02-29", 3] as [string, number]] },
    { points: [["2026-03-01", 3] as [string, number]] }, { points: [["2026-02-28", -1] as [string, number]] },
  ]) assert.throws(() => validate({ version: 1, series: [{ ...s, ...patch }, ...series.slice(1)] }, day));
  assert.throws(() => validate({ version: 1, series: series.slice(1) }, day));
});

await test("one immutable file per UTC day, no new file on a failed third read or clock rollover", async () => {
  const folder = mkdtempSync(path.join(tmpdir(), "tickerz-snapshots-"));
  const read = (f: string) => readFileSync(path.join(folder, f + ".json"), "utf8");
  const tomorrow = () => new Date("2026-03-02T02:00:00.000Z");
  try {
    assert.ok(await refresh(folder, get, now));
    assert.equal(verifyArchive(folder), day);
    const original = read(day);
    assert.equal(read("latest"), original);
    assert.equal(await refresh(folder, async () => assert.fail("same day reread"), now), false);
    const onlyLast: typeof fetch = async (url) => Response.json([{ [new URL(String(url)).searchParams.get("$select")!]: last }]);
    const thirdFails: typeof fetch = async (url, opts) => String(url).includes("hf3r-utnq")
      ? new Response("", { status: 503 }) : onlyLast(url, opts);
    await assert.rejects(refresh(folder, thirdFails, tomorrow), /ROBO: Publisher HTTP 503/);
    let calls = 0;
    await assert.rejects(refresh(folder, onlyLast, () => ++calls === 4 ? new Date("2026-03-03T00:00:00Z") : tomorrow()), /midnight/);
    assert.equal(read("latest"), original);
    assert.equal(readdirSync(folder).length, 2);
    assert.ok(await refresh(folder, onlyLast, tomorrow));
    assert.equal(verifyArchive(folder), "2026-03-02");
    assert.equal(read(day), original);
    writeFileSync(path.join(folder, "latest.json"), original);
    assert.throws(() => verifyArchive(folder), /Latest differs/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

console.log(passed + " passed");
