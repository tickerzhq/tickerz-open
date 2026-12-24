// The tools with an agent on a faux model: a script makes a number, follows a ticker and reads it back.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { after, afterEach, beforeEach, it, mock } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

// As Pi installs it: the plugin's folder without its dev dependencies, which hold Pi Roam's own plugins, and Pi loads no
// plugin that has another inside it.
const HERE = fileURLToPath(new URL("../", import.meta.url));
const PARENT = mkdtempSync(join(tmpdir(), "pi-tickerz-"));
const ROOT = join(PARENT, "tickerz-numbers");
cpSync(HERE, ROOT, { recursive: true, filter: (from) => !from.slice(HERE.length).split(sep).includes("node_modules") });
after(() => rmSync(PARENT, { recursive: true, force: true }));
const JOBS = readFileSync(new URL("./jobs-receipt.json", import.meta.url), "utf8");

let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	const real = globalThis.fetch;
	mock.method(globalThis, "fetch", (async (url, init) =>
		String(url).startsWith("https://tickerz.com/") ? new Response(JOBS) : real(url, init)) as typeof fetch);
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [ROOT] }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
		mock.restoreAll();
	}
});

it("makes a number, follows JOBS and reads it back", async () => {
	const code =
		'const { number } = await tools.tickerz__numbers__number__make({ name: "Jobs" }); ' +
		'await tools.tickerz__numbers__number__follow({ number, ticker: "JOBS" }); ' +
		"return await tools.tickerz__numbers__number__read({ number });";
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("What was the last jobs number?", context)).status, "done");
	const { text } = h.results()[0]!;
	const { reading } = JSON.parse(text.slice(text.indexOf("{")));
	assert.deepEqual([reading.value, reading.period, reading.status], ["-6000", "2026-11-01", "final"]);
});
