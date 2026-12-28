// Compare already normalized views. This example never reads a screen or makes a request.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { check } from "../../pi-roam/receipt.ts";
import { RULE_HASH } from "../../oracle/src/data/typeshi/jobs.count.ts";

const rules = {
  JOBS: { source: "CES0000000001", provider: "bls-api", unit: "jobs", signedUnit: "jobs", decimals: 0, hash: RULE_HASH },
  TARIFF: {
    source: "mts_table_4.current_month_gross_rcpt_amt", provider: "source", unit: "USD", signedUnit: "US dollars",
    decimals: 2, hash: "3c007214b91a1dcfebaef5c22c8810833b2d18eab6b0e22eb561ad7e9fd0cac6",
  },
};

type Receipt = {
  proof: { envelope: { report: {
    rule: { hash: string };
    decimals: number;
    value: string;
    sources: { provider: string; snapshot_sha256: string; value: string }[];
  } } };
  vintage?: { first_published?: { seal_day: string; seal_digest_sha256: string } };
};

const refuse = (reason: string) => ({ accepted: false, reason } as const);
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

function firstJobs(period: string, value: string, day: string, digest: string) {
  // For these two release days, compare the receipt to the independent local mirror.
  const file = period === "2026-10-01" ? "2026-11-07" : period === "2026-11-01" ? "2026-12-05" : null;
  if (!file || file !== day) return false;
  const seal = JSON.parse(readFileSync(new URL(`../../daily-proofs/${file}.json`, import.meta.url), "utf8"));
  if (seal.digest_sha256 !== digest || createHash("sha256").update(seal.canonical_json).digest("hex") !== digest) return false;
  const rows = JSON.parse(seal.canonical_json).rows.filter((r: Record<string, unknown>) => r.ticker === "JOBS" && r.period === period);
  return rows.length === 1 && rows[0].revisions === 0 && String(rows[0].value) === value;
}

export function compare(input: unknown, body: unknown) {
  if (!object(input) || Object.keys(input).sort().join() !== "source,views" || !object(input.views)) return refuse("input");
  const entries = Object.entries(input.views);
  if (!entries.length || entries.some(([k]) => !["table", "chart", "accessibility"].includes(k))) return refuse("views");
  const view = entries[0][1];
  if (!Array.isArray(view) || view.length !== 5 || !view.every(x => typeof x === "string")) return refuse("unreadable");
  if (entries.some(([, other]) => JSON.stringify(other) !== JSON.stringify(view))) return refuse("conflict");
  const [ticker, period, unit, value, vintage] = view;
  if (ticker !== "JOBS" && ticker !== "TARIFF") return refuse("ticker");
  const rule = rules[ticker];
  if (input.source !== rule.source || unit !== rule.unit) return refuse("source_or_unit");
  if (vintage !== "signed" && !(ticker === "JOBS" && vintage === "first")) return refuse("vintage");
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(period)) return refuse("period");
  const result = check(ticker, body);
  if (!result.ok) return refuse(result.reason);
  const r = result.reading;
  if (r.period !== period || r.cadence !== "month" || r.status !== "final" || r.unit !== rule.signedUnit) return refuse("report");
  // Read only the signed report for the number. The generic Treasury provider needs the exact rule hash too.
  const receipt = (body as { receipt: Receipt }).receipt;
  const report = receipt.proof.envelope.report;
  if (report.rule?.hash !== rule.hash || report.decimals !== rule.decimals) return refuse("rule");
  const read = report.sources?.find(s => s.provider === rule.provider && s.value === report.value);
  if (!read || !/^[a-f0-9]{64}$/.test(read.snapshot_sha256)) return refuse("source");
  const first = vintage === "first" ? receipt.vintage?.first_published : null;
  if (vintage === "first" && (!first || !firstJobs(period, r.value, first.seal_day, first.seal_digest_sha256))) return refuse("vintage");
  const accepted = value === r.value;
  return { accepted, reason: accepted ? "match" : "mismatch", ticker, period, unit, value: r.value, vintage,
    source: rule.source, snapshot: read.snapshot_sha256, hash: r.hash, rule: rule.hash, seal: first?.seal_digest_sha256 ?? null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = compare(JSON.parse(readFileSync(0, "utf8")), JSON.parse(readFileSync(process.argv[2], "utf8")));
    console.log(JSON.stringify(result));
    if (!result.accepted) process.exitCode = 1;
  } catch {
    console.log(JSON.stringify(refuse("unreadable_input_or_evidence")));
    process.exitCode = 2;
  }
}
