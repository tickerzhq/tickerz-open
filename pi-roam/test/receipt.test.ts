// The check on a real answer from tickerz.com ($JOBS, November 2026, saved 2026-12-24): it passes as served, and any
// change to the number, the signer or the ticker is refused.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { check, decimal, readNumber } from "../receipt.ts";

const saved = () => JSON.parse(readFileSync(new URL("./jobs-receipt.json", import.meta.url), "utf8"));

it("takes the number as signed", () => {
	const read = check("JOBS", saved());
	assert.ok(read.ok);
	assert.deepEqual(
		[read.reading.value, read.reading.unit, read.reading.period, read.reading.status],
		["-6000", "jobs", "2026-11-01", "final"],
	);
});

it("refuses a changed number, a changed hash, another signer and another ticker", () => {
	const refused = { ok: false, reason: "bad_signature" };
	const changed = (part: "report" | "signature" | undefined, change: Record<string, string>) => {
		const body = saved();
		const { envelope } = body.receipt.proof;
		Object.assign(part === undefined ? envelope : envelope[part], change);
		return check("JOBS", body);
	};
	assert.deepEqual(changed("report", { value: "6000" }), refused);
	assert.deepEqual(changed(undefined, { hash: "0".repeat(64) }), refused);
	assert.deepEqual(changed("signature", { by: "11111111111111111111111111111111" }), refused);
	const { signature } = saved().receipt.proof.envelope.signature;
	assert.deepEqual(changed("signature", { signature: `2${signature.slice(1)}` }), refused);
	assert.deepEqual(check("CPI", saved()), refused);
	assert.deepEqual(check("JOBS", { receipt: null }), { ok: false, reason: "not_signed" });
});

it("ignores a value around the report: only the signed one is shown", () => {
	const body = saved();
	body.receipt.value.scaled = "999";
	const read = check("JOBS", body);
	assert.ok(read.ok && read.reading.value === "-6000");
});

it("says why a read failed", async () => {
	const answers = (status: number) => (async () => new Response("{}", { status })) as typeof fetch;
	assert.deepEqual(await readNumber("NOPE", answers(404)), { ok: false, reason: "not_found" });
	assert.deepEqual(await readNumber("JOBS", answers(503)), { ok: false, reason: "unavailable" });
	const down = (async () => {
		throw new Error("no network");
	}) as typeof fetch;
	assert.deepEqual(await readNumber("JOBS", down), { ok: false, reason: "unavailable" });
});

it("places the decimal point without floating point", () => {
	assert.deepEqual(
		[decimal("42", 1), decimal("-5", 2), decimal("0", 1), decimal("7", 0)],
		["4.2", "-0.05", "0.0", "7"],
	);
});
