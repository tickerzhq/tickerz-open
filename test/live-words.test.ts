/**
 * What the README, the skills and the desk displays say about Tickerz today agrees with the live index list this repo
 * mirrors (oracle/src/lib/indices/registry.ts): no retired index offered as live, no count of indexes that goes stale,
 * no Solana program called undeployed. Found by hand on Dec 29 2026; the first check puts those sentences back.
 * Plain asserts, no network. Run: node --import tsx test/live-words.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { INDICES, RETIRED_INDICES } from "../oracle/src/lib/indices/registry";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f: string) => readFileSync(path.join(root, f), "utf8");
let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok ${name}`);
}

type Index = (typeof INDICES)[number];
const live = new Map(INDICES.map((d) => [d.slug, d]));
const retired = RETIRED_INDICES.map((d) => d.ticker).filter((t) => !INDICES.some((d) => d.ticker === t));

/** What is out of date in a text, by paragraph: a paragraph with a year or "retired" in it records the past. */
function stale(text: string): string[] {
  const out: string[] = [];
  for (const p of text.split(/\n\s*\n|\n(?=[-|])/)) {
    if (/\bThere are \d+ (?:today|indexes)|\(\d+ today\)/.test(p)) out.push(`a count that goes stale: ${p.slice(0, 80)}`);
    if (/Solana program[^.]*devnet|mainnet address is reserved/.test(p)) out.push(`the program is on mainnet: ${p.slice(0, 80)}`);
    if (/retired|20\d\d/.test(p)) continue;
    if (/prediction market volume|launchpad fees/i.test(p)) out.push(`no live index counts this: ${p.slice(0, 80)}`);
    for (const t of retired) if (p.includes(`$${t}`)) out.push(`$${t} is retired: ${p.slice(0, 80)}`);
  }
  return out;
}

check("the sentences found stale on Dec 29 2026 are caught", () => {
  for (const s of [
    "Tickerz publishes indexes of what people actually do. There are 50 today, in nine families.",
    "Every live index (50 today) has its rule at an address.",
    "The oracle's Solana program runs on devnet; its mainnet address is reserved and not deployed yet.",
    "executive orders, memecoin launches and prediction market volume.",
    "- **one index** you pick: $LAYOFFS, $GIGS or $CPI.",
  ]) assert.equal(stale(s).length, 1, s);
  assert.deepEqual(stale("$GIGS and $WAGE were retired on Nov 12 2026."), []);
});

check("the skills, the display guide, the README and the methodology say nothing stale", () => {
  const files = [...readdirSync(path.join(root, "skills")).map((f) => `skills/${f}/SKILL.md`), "displays/README.md"];
  for (const f of files) assert.deepEqual(stale(read(f)), [], f);
  // These two keep the retired $GIGS and $WAGE counts as history, in sections of their own.
  for (const f of ["README.md", "METHODOLOGY.md"]) assert.deepEqual(stale(read(f)).filter((x) => !x.includes(" is retired: ")), [], f);
});

check("every index a display offers is live and formatted as the site formats it", () => {
  const star = read("displays/pixlet/tickerz.star");
  const yml = read("displays/trmnl/src/settings.yml");
  const picks = [...star.matchAll(/\("\$(\w+): [^"]*", "(\w+)"\)/g), ...yml.matchAll(/"\$(\w+): [^"]*": (\w+)/g)];
  assert.equal(picks.length, 20, "ten in each");
  for (const [, ticker, slug] of picks) assert.equal(live.get(slug ?? "")?.ticker, ticker, slug);

  const rules: [string, (d: Index) => boolean][] = [
    ["DOLLARS", (d) => d.format === "usd"],
    ["PERCENT", (d) => d.format === "percent"],
    ["MONTHLY", (d) => d.step === "month"],
    ["DAILY", (d) => d.step === 1],
  ];
  for (const [name, is] of rules) {
    const line = star.split("\n").find((l) => l.startsWith(`${name} = `)) ?? "";
    const tickers = [...line.matchAll(/"(\w+)"/g)].map((m) => m[1]);
    assert.ok(tickers.length > 0, name);
    for (const t of tickers) {
      const d = INDICES.find((x) => x.ticker === t);
      assert.ok(d && is(d), `${name} holds ${t}`);
    }
  }
});

console.log(`${passed} passed`);
