/**
 * A question pays the same here as in evm/settle.ts, the EVM contracts and the Lean model, on the same reports at the
 * same moments: every case in evm/settle-cases.json, and questions made at random.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { scaled, seconds, settle as answer, type Keys, type Question as Asked, type Seen } from "../../evm/settle";
import { KEYS, made } from "../../evm/test/settle-made";
import { rng } from "../../evm/test/signing";
import { carry, marketAddress, resolve, type Envelope, type Question } from "../carry.ts";
import { openAnyway, start } from "./chain.ts";
import { swapped } from "./keys.ts";

const file = JSON.parse(readFileSync(new URL("../../evm/settle-cases.json", import.meta.url), "utf8")) as { keys: Record<string, Keys>; reports: Record<string, Envelope>; cases: { name: string; keys?: string; question: Asked; seen: { report: string; at: number }[]; now: number; pays: { answer: string; report: string | null } }[] };
const built = new Map<string, Uint8Array>();
const program = (k: Keys) => { const at = JSON.stringify(k); if (!built.has(at)) built.set(at, swapped(k)); return built.get(at)!; };

/** What the compiled program and the vault say, after the same reports came at the same moments. */
async function onSolana(asked: Asked, seen: readonly Seen[], now: number, keys: Keys): Promise<{ answer: string; report: string | null }> {
  const q: Question = { ticker: asked.ticker, ruleHash: asked.rule, periodStart: seconds(asked.period_start), periodEnd: seconds(asked.period_end), above: scaled(asked.above, asked.decimals), decimals: asked.decimals, deadline: seconds(asked.deadline) };
  const c = await start(now, program(keys)), under = new Map<string, string>();
  assert.ok((await c.send([openAnyway(q, c.payer.address)])).ok);
  for (const s of [...seen].sort((a, b) => a.at - b.at)) {
    if (s.at > now) continue;
    c.setTime(s.at);
    const e = s.report as unknown as Envelope, rule = (e.report.corrects && under.get(e.report.corrects)) || e.report.rule.hash;
    let ixs;
    // carry.ts makes no transaction from a text that does not hash to what was signed.
    try { ixs = carry(e, c.payer.address, 0, rule === e.report.rule.hash ? undefined : rule); } catch { continue; }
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
