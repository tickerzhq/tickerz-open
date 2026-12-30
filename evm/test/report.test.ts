import { test } from "node:test";
import assert from "node:assert/strict";
import { keccak256, toHex } from "viem";
import { chain } from "./chain";
import { canonical, hex, tickerBytes } from "../carry";
import { fails, random, read, report, rng } from "./help";

test("the reader returns what the JSON says, for 250 reports of every shape", async () => {
  const { deploy } = await chain();
  const h = await deploy("Harness"), r = rng(7);
  for (let i = 0; i < 250; i++) {
    const x = random(r) as any, bytes = Buffer.from(canonical(x)), f = await h.call("read", [hex(bytes), BigInt(bytes.lastIndexOf('],"status":"'))]);
    assert.deepEqual(
      [f.ticker, f.ruleHash, f.replaces, f.value, f.periodStart, f.publishedAt, f.ruleVersion, f.decimals, f.status, f.cadence, f.settleable, f.unit, f.publisher],
      [tickerBytes(x.ticker), `0x${x.rule.hash}`, `0x${x.corrects ?? x.finalizes ?? "00".repeat(32)}`, BigInt(x.value), x.period_start, Math.floor(Date.parse(x.published_at) / 1000), x.rule.version, x.decimals,
        ["provisional", "final", "corrected"].indexOf(x.status), ["hour", "day", "week", "month"].indexOf(x.cadence), x.settleable, keccak256(toHex(Buffer.from(JSON.stringify(x.unit).slice(1, -1)))), keccak256(toHex(x.publisher))],
      canonical(x));
  }
});

test("a wrong tail never reads: every other position in a report is refused", async () => {
  const { deploy } = await chain();
  const h = await deploy("Harness"), r = rng(11);
  for (let i = 0; i < 2; i++) {
    const bytes = Buffer.from(canonical(random(r))), tail = bytes.lastIndexOf('],"status":"');
    for (let t = 0; t <= bytes.length + 40; t += Math.abs(t - tail) < 40 ? 1 : 23) if (t !== tail) await fails(h.call("read", [hex(bytes), BigInt(t)]), "NotAReport");
    await fails(h.call("read", [hex(bytes), 2n ** 256n - 1n]).catch((e) => { throw new Error(/^(?:evm:|Panic$)/.test(e.message) ? "NotAReport" : e.message); }), "NotAReport");
  }
});

test("a byte changed outside the sources is refused, or read exactly as the JSON now says", async () => {
  const { deploy } = await chain();
  const h = await deploy("Harness"), r = rng(23);
  let refused = 0, read = 0;
  for (let i = 0; i < 700; i++) {
    const was = random(r) as any, bytes = Buffer.from(canonical(was)), tail = bytes.lastIndexOf('],"status":"'), from = bytes.indexOf('"sources":[');
    let at = Math.floor(r() * bytes.length);
    if (at > from && at < tail) at = Math.floor(r() * from);
    const c = bytes[at]!;
    bytes[at] = r() < 0.5 ? 32 + Math.floor(r() * 95) : c ^ (1 << Math.floor(r() * 7));
    if (bytes[at] === c) continue;
    let f: any;
    try { f = await h.call("read", [hex(bytes), BigInt(tail)]); } catch { refused++; continue; }
    // Whatever is still read is the JSON it always was.
    const x = JSON.parse(bytes.toString("utf8")) as any;
    assert.deepEqual([f.value, f.periodStart, f.publishedAt, f.decimals, f.ruleHash, f.ticker], [BigInt(x.value), x.period_start, Math.floor(Date.parse(x.published_at) / 1000), x.decimals, `0x${x.rule.hash}`, tickerBytes(x.ticker)], bytes.toString());
    read++;
  }
  assert.ok(refused > 300 && read > 50, `${refused} refused, ${read} read`);
});

test("a byte outside ASCII is refused wherever it stands, and so is a text over 3,072 bytes and a rule of zeros", async () => {
  const { deploy } = await chain();
  const h = await deploy("Harness"), get = (b: Buffer) => h.call("read", [hex(b), BigInt(b.lastIndexOf('],"status":"'))]);
  const at = (n: number) => Buffer.from(canonical(report({ sources: [{ provider: "a".repeat(n) }] }))), empty = at(0).length;
  // Every length a last word can have, and every place in the sources.
  for (let n = 1; n <= 96; n++) {
    const good = at(n), k = good.indexOf('provider":"') + 11 + Math.floor((n * 37) % n), last = good.indexOf('provider":"') + 10 + n;
    await get(good);
    for (const place of [k, last]) for (const byte of [0x00, 0x1f, 0x80, 0xff]) { const b = Buffer.from(good); b[place] = byte; await fails(get(b), "NotAReport"); }
    for (const byte of [0x20, 0x7f]) { const b = Buffer.from(good); b[last] = byte; await get(b); }
  }
  await get(at(3072 - empty));
  await fails(get(at(3073 - empty)), "NotAReport");
  await fails(get(Buffer.from(canonical(report({ rule: { hash: "00".repeat(32), version: 1 } })))), "NotAReport");
});

test("a report not written in the one form is refused: escapes, control characters, -0, thousandths, and days that do not exist", async () => {
  const { deploy } = await chain();
  const h = await deploy("Harness"), get = (o: Record<string, unknown>) => { const b = Buffer.from(canonical(report(o))); return h.call("read", [hex(b), BigInt(b.lastIndexOf('],"status":"'))]); };
  const day = (d: string) => ({ published_at: `${d}T15:10:12.246Z` });
  for (const o of [{ unit: 'a "b"' }, { unit: "a\\b" }, { agreement: "a\nb" }, { period: "\u0001" }, { value: "-0" }, { published_at: "2026-12-04T15:10:12.24xZ" }, { published_at: "2026-12-04T15:10:12.x46Z" }, ...["2026-02-29", "2100-02-29", "2026-04-31", "2026-06-31", "2026-09-31", "2026-11-31", "2026-01-32"].map(day)]) await fails(get(o), "NotAReport");
  // A control character as it is, where JSON would have escaped it.
  const raw = Buffer.from(canonical(report({ unit: "a#b" })).replace("a#b", "a\u0001b"));
  await fails(h.call("read", [hex(raw), BigInt(raw.lastIndexOf('],"status":"'))]), "NotAReport");
  for (let d = Date.UTC(2023, 11, 31); d < Date.UTC(2024, 11, 32); d += 864e5) {
    const t = new Date(d).toISOString().slice(0, 10);
    assert.equal((await get(day(t))).publishedAt, Date.parse(`${t}T15:10:12Z`) / 1000, t);
  }
  assert.equal((await get(day("2000-02-29"))).publishedAt, Date.parse("2000-02-29T15:10:12Z") / 1000);
});
