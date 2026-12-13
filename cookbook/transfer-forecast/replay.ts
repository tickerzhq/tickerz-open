// A local agent can test a published decision on its own counts. No input data leaves this process.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const pin = "7cfb738fa9c0e99a102c3508e1c45e0b475abe5f7d13159234f92deba3558d4e";
const hash = (raw: Uint8Array) => createHash("sha256").update(raw).digest("hex");
type Point = [string, number];
type Fit = { n: number; base: number; blend: number };
type Source = { domain: string; ticker: string; history_sha256: string; fit: { weekday: Fit; weekend: Fit } };
type Packet = { sources: Source[]; test: [string, string]; lagDays: number };
const day = (date: string) => new Date(date + "T00:00:00Z").getUTCDay();

export function vote(sources: Source[], exclude: string, kind: "weekday" | "weekend") {
  const totals = new Map<string, number>();
  for (const source of sources) {
    const row = source.fit[kind];
    if (source.domain === exclude || row.n < 8) continue;
    totals.set(source.domain, (totals.get(source.domain) ?? 0) + Math.sign(row.base - row.blend));
  }
  const yes = [...totals.values()].filter(n => n > 0).length;
  const no = [...totals.values()].filter(n => n < 0).length;
  return { yes, no, method: yes >= 3 && yes > no ? "blend" : "base" };
}

function quantiles(values: number[]) {
  values.sort((a, b) => a - b);
  return [1, 5, 9].map(k => values[Math.ceil(k * values.length / 10) - 1]);
}

// Sum of three pinball losses divided by three and multiplied by 60.
function loss(value: number, q: number[]) {
  return [1, 5, 9].reduce((sum, k, i) => {
    const delta = 2 * (value - q[i]);
    return sum + Math.max(k * delta, (k - 10) * delta);
  }, 0);
}

export function replay(packet: Packet, history: { publisher: string; points: Point[] }) {
  const url = new URL(history.publisher);
  assert(url.protocol === "https:", "Supply the publisher's HTTPS URL");
  const host = url.hostname.replace(/\.$/, "");
  const weekday = vote(packet.sources, host, "weekday");
  const weekend = vote(packet.sources, host, "weekend");
  const score = { n: 0, base: 0, alwaysBlend: 0, transfer: 0 };
  let last = "";
  const prior: Point[] = [];
  assert(Array.isArray(history.points), "Expected dated counts");
  for (const [date, value] of history.points) {
    assert(typeof date === "string" && /^\d{4}-\d\d-\d\d$/.test(date) && date > last &&
      new Date(date).toISOString().slice(0, 10) === date, "Use real dates in strictly increasing order");
    assert(Number.isSafeInteger(value) && value > 0 && value <= 50000, "Expected positive daily counts up to 50000");
    last = date;
    if (date >= packet.test[0] && date < packet.test[1]) {
      const past = prior.filter(([p]) => Date.parse(p) <= Date.parse(date) - packet.lagDays * 86400000);
      const same = past.filter(([p]) => day(p) === day(date)).slice(-8);
      if (past.length >= 28 && same.length >= 4) {
        const base = quantiles(past.slice(-28).map(p => p[1]));
        const calendar = quantiles(same.map(p => p[1]));
        const blend = base.map((x, i) => (x + calendar[i]) / 2);
        const policy = [0, 6].includes(day(date)) ? weekend : weekday;
        score.n++;
        score.base += loss(value, base);
        score.alwaysBlend += loss(value, blend);
        score.transfer += loss(value, policy.method === "blend" ? blend : base);
      }
    }
    prior.push([date, value]);
  }
  assert(score.n, "No test days with 28 older counts and four matching weekdays after the lag");
  return { excluded: host, weekday, weekend, score,
    reductionPercent: score.base ? 100 * (1 - score.transfer / score.base) : null };
}

async function get(url: string) {
  const res = await fetch(url, { headers: { "user-agent": "tickerz-agent/transfer-cookbook" }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return Buffer.from(await res.arrayBuffer());
}

async function main() {
  const [file, savedPacket] = process.argv.slice(2);
  const bytes = savedPacket ? readFileSync(savedPacket) : await get("https://labs.tickerz.com/transfer.json");
  assert.equal(hash(bytes), pin, "The Labs packet changed. Review it before comparing results.");
  const packet: Packet = JSON.parse(bytes.toString());
  const raw = file ? readFileSync(file) : await get("https://tickerz.com/rules/mvp/history.json");
  const digest = hash(raw);
  const matched = packet.sources.find(s => s.history_sha256 === digest)?.ticker;
  if (!file) assert.equal(matched, "MVP", "The example history changed");
  const result = replay(packet, JSON.parse(raw.toString()));
  console.log(JSON.stringify({ packet: pin, history: digest, matched: matched ?? null, test: packet.test, ...result }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => { console.error(err.message); process.exitCode = 1; });
}
