/**
 * A question pays the same here as in evm/settle.ts, the EVM contracts and the Lean model, on the same reports at the
 * same moments: every case in evm/settle-cases.json, and questions made at random.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { scaled, seconds, settle as answer, type Keys, type Question as Asked, type Seen } from "../../evm/settle";
import { KEYS, made, START } from "../../evm/test/settle-made";
import { recounted as countedBy, report, rng, RULE, seal } from "../../evm/test/signing";
import { PROGRAM, carry as withKeys, marketAddress, newestAddress, periodAddress, resolve, type Envelope, type Question } from "../carry.ts";
import { openAnyway, period, place, start, type Chain } from "./chain.ts";
import { swapped } from "./keys.ts";

const file = JSON.parse(readFileSync(new URL("../../evm/settle-cases.json", import.meta.url), "utf8")) as { keys: Record<string, Keys>; reports: Record<string, Envelope>; cases: { name: string; keys?: string; question: Asked; seen: { report: string; at: number }[]; now: number; pays: { answer: string; report: string | null } }[] };
const built = new Map<string, Uint8Array>();
const carry = (e: Envelope, payer: string, keys = KEYS, under?: string) => withKeys(e, payer, 0, under, keys);
const program = (k: Keys) => { const at = JSON.stringify(k); if (!built.has(at)) built.set(at, swapped(k)); return built.get(at)!; };

/** What the compiled program and the vault say, after the same reports came at the same moments. */
async function onSolana(asked: Asked, seen: readonly Seen[], now: number, keys: Keys, before?: (c: Chain) => void): Promise<{ answer: string; report: string | null }> {
  const q: Question = { ticker: asked.ticker, ruleHash: asked.rule, periodStart: seconds(asked.period_start), periodEnd: seconds(asked.period_end), above: scaled(asked.above, asked.decimals), decimals: asked.decimals, deadline: seconds(asked.deadline) };
  const c = await start(now, program(keys)), under = new Map<string, string>();
  before?.(c);
  assert.ok((await c.send([openAnyway(q, c.payer.address)])).ok);
  for (const s of [...seen].sort((a, b) => a.at - b.at)) {
    if (s.at > now) continue;
    c.setTime(s.at);
    const e = s.report as unknown as Envelope, rule = (e.report.corrects && under.get(e.report.corrects)) || e.report.rule.hash;
    let ixs;
    // carry.ts makes no transaction from a text that does not hash to what was signed.
    try { ixs = carry(e, c.payer.address, keys, rule === e.report.rule.hash ? undefined : rule); } catch { continue; }
    if ((await c.send(ixs)).ok) under.set(e.hash, rule);
  }
  c.setTime(now);
  const r = await c.send([resolve(q)]);
  if (!r.ok) { assert.match(r.why, /NotReady/); return { answer: "open", report: null }; }
  const d = c.data(marketAddress(q))!, [yes, no] = [d.readUInt32LE(76), d.readUInt32LE(80)];
  // The program's own event ends with the hash of the report it stood on.
  const event = r.logs.filter((l) => l.startsWith("Program data: ")).map((l) => Buffer.from(l.slice(14), "base64")).find((b) => b.length === 8 + 32 + 32 + 4 + 4 + 32)!;
  return yes && no ? { answer: "void", report: null } : { answer: yes ? "yes" : "no", report: event.toString("hex", event.length - 32) };
}

test("every shared case pays what it says", async () => {
  assert.ok(file.cases.length >= 40);
  for (const c of file.cases) {
    const seen = c.seen.map((s) => ({ report: file.reports[s.report] as unknown as Seen["report"], at: s.at }));
    assert.deepEqual(await onSolana(c.question, seen, c.now, file.keys[c.keys ?? "test"]!), { answer: c.pays.answer, report: /yes|no/.test(c.pays.answer) ? c.pays.report : null }, c.name);
  }
});

test("on questions made at random, the program and evm/settle.ts never disagree", async () => {
  const r = rng(73), tally: Record<string, number> = {};
  for (let i = 0; i < Number(process.env.ROUNDS ?? 400); i++) {
    const { q, seen, moments } = made(r), now = moments[Math.floor(r() * moments.length)]!, mine = answer(q, seen, now, KEYS);
    assert.deepEqual(await onSolana(q, seen, now, KEYS), { answer: mine.answer, report: /yes|no/.test(mine.answer) ? mine.report : null }, `round ${i}: ${mine.why}`);
    tally[mine.answer] = (tally[mine.answer] ?? 0) + 1;
  }
  console.log(`  ${JSON.stringify(tally)}`);
  assert.deepEqual(Object.keys(tally).sort(), ["no", "open", "void", "yes"]);
});

test("a period someone filled with 1,000 false numbers settles every question as evm/settle.ts does, which has no limit", async () => {
  const FROM = START - 5000, k = { ticker: "TEST", ruleHash: RULE, periodStart: 1793491200 }, at = [periodAddress(k), newestAddress(k)];
  const flood: Seen[] = Array.from({ length: 1000 }, (_, i) => ({ report: seal(report({ value: String(i), published_at: new Date((FROM + i) * 1000).toISOString() })), at: FROM + i }));
  const c = await start(FROM, program(KEYS));
  for (const s of flood) { c.setTime(s.at); assert.ok((await c.send(carry(s.report as unknown as Envelope, c.payer.address))).ok); }
  const kept = at.map((a) => new Uint8Array(c.data(a)!)), filled = (to: Chain) => at.forEach((a, i) => place(to, a, PROGRAM, kept[i]!));
  assert.equal(period(Buffer.from(kept[0]!)).length, 1000);
  // Another provisional number, the final one, its correction and a correction of that, then the recount: in every order they can come.
  const p = seal(report({ value: "7", published_at: new Date(START * 1000).toISOString() })), final = (extra = {}) => seal(report({ status: "final", finalizes: p.hash, published_at: new Date((START + 86_400) * 1000).toISOString(), ...extra }));
  const f = final(), real = countedBy(f), fix = (of: Envelope | Seen["report"], h: number) => seal(report({ status: "corrected", corrects: of.hash, value: "1", published_at: new Date((START + 86_400 + h * 3600) * 1000).toISOString() }));
  const c1 = fix(f, 1), c2 = fix(c1, 2), late = seal(report({ value: "8", published_at: new Date((START + 90_000) * 1000).toISOString() })), wrong = fix(p, 0), lie = final({ value: "3" });
  const T = START + 86_400, H = 3600, step = (...x: [Seen["report"], number][]): Seen[] => x.map(([r, h]) => ({ report: r, at: T + h * H }));
  const q: Asked = { ticker: "TEST", rule: RULE, period_start: "2026-11-01T00:00:00Z", period_end: "2026-12-01T00:00:00Z", above: "4", decimals: 0, deadline: new Date((T + 72 * H) * 1000).toISOString().replace(".000Z", "Z") };
  const all: [string, Seen[]][] = [
    ["void", step([f, 0], [c1, 1], [real, 3])], ["void", step([p, -20], [f, 0], [c1, 1], [c2, 2], [real, 3])], ["void", step([real, 0], [c1, 1], [c2, 2])], ["yes", step([f, 0], [real, 3])],
    ["yes", step([late, 2], [f, 3], [c1, 4], [real, 5])], ["yes", step([p, -20], [wrong, 0], [f, 1], [c1, 2], [real, 3])], ["yes", step([lie, 0], [f, 1], [c1, 2], [real, 3])], ["void", step([lie, 0], [real, 3], [c1, 4])],
  ];
  const r = rng(29), tally: Record<string, number> = {};
  for (let i = 0; i < all.length + Number(process.env.ROUNDS ?? 400) / 4; i++) {
    const mine = i < all.length ? { q, seen: all[i]![1], moments: [T + 73 * H] } : made(r), now = mine.moments[Math.floor(r() * mine.moments.length)]!, said = answer(mine.q, [...flood, ...mine.seen], now, KEYS);
    if (i < all.length) assert.equal(said.answer, all[i]![0], `order ${i + 1}`);
    assert.deepEqual(await onSolana(mine.q, mine.seen, now, KEYS, filled), { answer: said.answer, report: /yes|no/.test(said.answer) ? said.report : null }, `round ${i}: ${said.why}`);
    tally[said.answer] = (tally[said.answer] ?? 0) + 1;
  }
  console.log(`  ${JSON.stringify(tally)}`);
  assert.deepEqual(Object.keys(tally).sort(), ["no", "open", "void", "yes"]);
});
