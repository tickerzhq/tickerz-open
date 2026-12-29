import { test } from "node:test";
import assert from "node:assert/strict";
import { keccak256, toHex } from "viem";
import { chain } from "./chain";
import { canonical, hex, tickerBytes } from "../carry";
import { fails, random, read, rng } from "./help";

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
    // A change inside a string can leave text JSON.parse refuses (a lone backslash, half a character). That can only be
    // text no number is read from: the agreement, the period's label, the publisher, the unit, and the thousandths of
    // the time it was signed. The rest must still read as it was.
    let x: any;
    try { x = JSON.parse(bytes.toString("utf8")); } catch {
      x = was;
      const s = bytes.toString("latin1"), signed = s.indexOf('"published_at":"') + 16;
      const free = [[s.indexOf('"agreement":"') + 13, s.indexOf('","cadence"')], [s.indexOf('"period":"') + 10, s.indexOf('","period_start"')], [signed + 20, signed + 23], [s.indexOf('"publisher":"') + 13, s.indexOf('","rule"')], [s.lastIndexOf('"unit":"') + 8, s.lastIndexOf('","value":"')]] as const;
      assert.ok(free.some(([a, b]) => at >= a && at < b), `byte ${at}: ${s.slice(Math.max(0, at - 30), at + 10)}`);
    }
    assert.deepEqual([f.value, f.periodStart, f.decimals, f.ruleHash, f.ticker], [BigInt(x.value), x.period_start, x.decimals, `0x${x.rule.hash}`, tickerBytes(x.ticker)], bytes.toString());
    read++;
  }
  assert.ok(refused > 300 && read > 50, `${refused} refused, ${read} read`);
});
