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
    // A change inside a string can leave text JSON.parse refuses (a lone backslash, half a character). The unit,
    // the publisher and the period's label are free text, and none is a number: the rest must still read as it was.
    let x: any;
    try { x = JSON.parse(bytes.toString("utf8")); } catch { x = was; const s = bytes.toString("latin1"), u = s.lastIndexOf('"unit":"'), e = s.lastIndexOf('","value":"'), b = s.indexOf('"publisher":"'); assert.ok((at > u && at < e) || (at > b && at < b + 60) || (at > s.indexOf('"period":"') && at < s.indexOf('","period_start"')), `byte ${at}`); }
    assert.deepEqual([f.value, f.periodStart, f.decimals, f.ruleHash, f.ticker], [BigInt(x.value), x.period_start, x.decimals, `0x${x.rule.hash}`, tickerBytes(x.ticker)], bytes.toString());
    read++;
  }
  assert.ok(refused > 300 && read > 50, `${refused} refused, ${read} read`);
});
