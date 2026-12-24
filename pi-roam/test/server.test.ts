// The number kind on the server: following a ticker keeps its checked number, a refused read changes nothing, and a
// Viewer reads it but can't choose.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, it, mock } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { NumberKind } from "../contract.ts";
import { numbersPlugin } from "../plugin.ts";
import numbersServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const JOBS = readFileSync(new URL("./jobs-receipt.json", import.meta.url), "utf8");

let k: KindServer<typeof NumberKind>;
let served = JOBS;
let asked: string[] = [];
beforeEach(async () => {
	served = JOBS;
	asked = [];
	mock.method(globalThis, "fetch", async (url: string | URL | Request) => {
		asked.push(String(url));
		return new Response(served);
	});
	k = await kindServer({ name: numbersPlugin.name, root: ROOT, server: numbersServer }, NumberKind, context);
});
afterEach(async () => {
	await k.close();
	mock.restoreAll();
});

it("follows a ticker, and keeps the number when a later read is refused", async () => {
	const ann = await k.person("Ann");
	const number = await k.thingIn(k.pi);
	await k.role(k.pi, number, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, number, async (ref, ctx) => {
		await until(ref.shown!, (s) => s.reading === undefined, within("empty", ctx));
		assert.equal((await ref.follow!({ ticker: "$jobs" }, ctx)).value, "-6000");
		await until(ref.shown!, (s) => s.reading?.ticker === "JOBS", within("the number", ctx));
		served = JOBS.replaceAll('"-6000"', '"6000"');
		await assert.rejects(ref.follow!({ ticker: "JOBS" }, ctx));
		await assert.rejects(ref.follow!({ ticker: "../board" }, ctx));
		assert.equal(ref.shown!.value.reading?.value, "-6000");
	});
});

it("asks for a dotted ticker, and never for a path", async () => {
	const ann = await k.person("Ann");
	const number = await k.thingIn(k.pi);
	await k.role(k.pi, number, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, number, async (ref, ctx) => {
		// The answer is JOBS's receipt, so both reads are refused; only the first may reach the API.
		await assert.rejects(ref.follow!({ ticker: "mints.grads" }, ctx));
		await assert.rejects(ref.follow!({ ticker: ".." }, ctx));
		assert.deepEqual(asked, ["https://tickerz.com/api/indices/mints.grads/receipt"]);
	});
});

it("lets a Viewer read it, not choose", async () => {
	const ann = await k.person("Ann");
	const number = await k.thingIn(k.pi);
	await k.role(k.pi, number, { kind: "person", person: ann.person }, "viewer");
	await k.holding(ann, k.pi, number, async (ref, ctx) => {
		assert.equal(ref.follow, undefined);
		await until(ref.shown!, (s) => s.reading === undefined, within("empty", ctx));
	});
});
