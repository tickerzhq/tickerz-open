import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { cosign, signReport, type Report } from "../oracle/src/lib/oracle/report";
import { periodStartOf } from "../oracle/src/lib/oracle/solanaFeed";
import { base58Encode } from "../oracle/src/lib/solanaTx";
import { verifySettlement, type SettlementTrust } from "../src/verify-settlement";

function pair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pk = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const sk = privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32);
  return { address: base58Encode(pk), secret: base58Encode(Buffer.concat([sk, pk])) };
}
const publisher = pair(), witness = pair();
const trust: SettlementTrust = {
  publisher: publisher.address, cosigners: [witness.address], now: Date.parse("2026-02-10T00:00:00Z"),
  rule: { hash: "a".repeat(64), version: 1, rights: "clean", settleable: true },
};
const question = { ticker: "TEST", period: "2026-01-01", rule: trust.rule.hash, above: "-0.04" };
const sign = (report: Report) => signReport(report, publisher.secret, undefined, { pqSeed: null });

function fixture(initial: Partial<Report> = {}, last: Partial<Report> = {}) {
  const { ticker, period, rule, above } = question;
  const value = initial.value ?? "-3", cadence = initial.cadence ?? "month";
  const provisional = sign({
    schema: "tickerz-report/1", kind: "index", ticker, period, cadence,
    period_start: initial.period_start ?? periodStartOf(initial.period ?? period, cadence),
    value, decimals: 2, unit: "units", status: "provisional", corrects: null, finalizes: null,
    rule: { version: 1, hash: rule }, settleable: true, agreement: "official", publisher: publisher.address,
    sources: [{ provider: "example", value, fetched_at: "2026-02-02T01:00:00Z", snapshot_sha256: "b".repeat(64) }],
    published_at: "2026-02-02T02:00:00.000Z", ...initial,
  });
  const final = sign({
    ...provisional.report, status: "final", finalizes: provisional.hash, published_at: "2026-02-03T02:00:00.000Z", ...last,
  });
  final.cosignatures = [cosign(provisional.hash, witness.secret)];
  return {
    schema: "tickerz-use/1", ticker, recounted_in_public: true, rights: { status: "clean" },
    period_kind: cadence, week_ends_utc: cadence === "week" ? 6 : null,
    unit: "units", decimals: 2, rule: { hash: rule, version: 1, grade: "reference" },
    settlement: { eligible: true, blockers: [] as string[], operator: ">", tie: "no" },
    decision: {
      request: { period: provisional.report.period, rule, above }, state: "resolved", result: "yes",
      evidence: { provisional, final }, report_hash: final.hash, finalizes: provisional.hash,
      value_scaled: final.report.value, decimals: 2, published_at: final.report.published_at,
    },
  };
}

let passed = 0;
function check(label: string, run: () => void) {
  run();
  console.log("ok " + label);
  passed++;
}

check("recomputes strict thresholds, ties and integers beyond floating point precision", () => {
  for (const [value, above, answer] of [
    ["-3", "-0.04", "yes"], ["-3", "-0.03", "no"], ["-3", "-0.02", "no"],
    ["900719925474099307", "9007199254740993.06", "yes"], ["0", "0", "no"],
  ]) {
    const kit = fixture({ value });
    kit.decision.request.above = above;
    kit.decision.result = answer;
    assert.equal(verifySettlement(kit, { ...question, above }, trust), answer);
  }
});

check("rejects malformed thresholds and inconsistent question or answer fields", () => {
  for (const above of ["", "1e-3", "0.001", "00", " 2", "+1", "92233720368547758.08"]) {
    const kit = fixture();
    kit.decision.request.above = above;
    assert.throws(() => verifySettlement(kit, { ...question, above }, trust), /threshold|precision/);
  }
  const kit = fixture();
  for (const patch of [{ ticker: "OTHER" }, { period: "2026-02-01" }, { above: "-0.5" }, { rule: "c".repeat(64) }]) {
    assert.throws(() => verifySettlement(kit, { ...question, ...patch }, trust));
  }
  for (const patch of [{ state: "held" }, { result: "no" }, { report_hash: "wrong" }, { decimals: 1 }, { value_scaled: "-2" }]) {
    assert.throws(() => verifySettlement({ ...kit, decision: { ...kit.decision, ...patch } }, question, trust));
  }
  for (const bad of [null, {}, { ...kit, decision: null }, { ...kit, settlement: { ...kit.settlement, blockers: ["rule_pending"] } }]) {
    assert.throws(() => verifySettlement(bad, question, trust));
  }
});

check("requires the independent rule, publisher, original report and recount", () => {
  const kit = fixture();
  for (const patch of [
    { publisher: witness.address }, { cosigners: [] }, { rule: { ...trust.rule, settleable: false } },
    { rule: { ...trust.rule, rights: "blocked" } }, { rule: { ...trust.rule, version: 2 } },
    { decimals: 1 }, { cadence: "day" }, { unit: "dollars" }, { now: NaN },
  ]) assert.throws(() => verifySettlement(kit, question, { ...trust, ...patch }));
  const { provisional, final } = kit.decision.evidence;
  for (const sig of [cosign(final.hash, witness.secret), cosign(provisional.hash, publisher.secret)]) {
    final.cosignatures = [sig];
    assert.throws(() => verifySettlement(kit, question, { ...trust, cosigners: [publisher.address, witness.address] }), /independent/);
  }
  for (const field of ["provisional", "final"] as const) {
    const invalid = fixture();
    invalid.decision.evidence[field].signature.signature = "invalid";
    assert.throws(() => verifySettlement(invalid, question, trust), /bad_signature/);
  }
});

check("rejects even a correctly signed change of value, correction, record or early final", () => {
  for (const kit of [
    fixture({}, { value: "99" }), fixture({}, { corrects: "f".repeat(64), status: "corrected", finalizes: null }),
    fixture({ settleable: false }), fixture({ agreement: "record" }), fixture({ period_start: 7 }),
    fixture({ published_at: "2026-01-31T23:59:59.999Z" }),
    fixture({}, { published_at: "2026-02-03T01:59:59.999Z" }), fixture({}, { published_at: "2026-02-11T02:00:00Z" }),
  ]) assert.throws(() => verifySettlement(kit, question, trust));
});

check("checks the calendar and the expected weekday", () => {
  const week = fixture({ cadence: "week", period: "2026-01-03" });
  const q = { ...question, period: "2026-01-03" };
  assert.equal(verifySettlement(week, q, trust), "yes");
  assert.throws(() => verifySettlement(week, q, { ...trust, weekEndsUtc: 0 }), /bad_period/);
  assert.throws(() => verifySettlement(fixture({ cadence: "week" }), question, trust), /bad_period/);
  assert.throws(() => verifySettlement(fixture({ cadence: "month", period: q.period, period_start: 0 }), q, trust), /bad_period/);
  assert.equal(verifySettlement(fixture({ cadence: "day" }), question, trust), "yes");
});

console.log(passed + " passed");
