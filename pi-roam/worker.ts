// The number kind's tools for a session's agents: `make` a number in the session or a place, `follow` a ticker (reads
// and checks its newest signed number), `read` what a number shows.
import { agentTool, defineFacet, obj, opt, str, Workspace, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	MAKER_NOTE,
	makeAsAgents,
	type SessionObjects,
	thingTools,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { NumberId, NumberKind, ReadingShape, Shown, Ticker } from "./contract.ts";

const NUMBER_FROM = `\`number\` from ${agentTool(Workspace.name, "things")} or a make's answer`;

export default defineFacet((_host, self) => {
	thingTools(self, NumberKind, {
		description: "Public numbers from Tickerz, each with a signature checked in this Pi.",
		tools: ({ here }) => [make(here), follow(), read()],
	});
});

function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		description:
			`Makes a number in your session, or in a place (${WORKSPACE_FROM}). It is empty until \`follow\`. ` +
			`Answers \`{ number }\`. ${MAKER_NOTE}`,
		parameters: obj({ workspace: opt(WorkspaceId), name: str({ min: 1, max: 200 }) }),
		structuredOutputSchema: obj({ number: NumberId }),
		execute: async ({ workspace, name }, _api, context) =>
			answered({
				number: await chord((ctx) => makeAsAgents(here, workspace, NumberKind, { name, input: {} }, ctx), context),
			}),
	});
}

function follow() {
	return defineTool({
		name: "follow",
		description:
			`Reads a Tickerz \`ticker\` (JOBS, CPI) into a number you may change (${NUMBER_FROM}). Answers its newest ` +
			"signed value. Quote `value` with `unit`, `period` and `status`: a provisional number can still change.",
		parameters: obj({ number: NumberId, ticker: Ticker }),
		structuredOutputSchema: ReadingShape,
		execute: async ({ number, ticker }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(NumberKind, number, "write", ctx)).follow({ ticker }, ctx),
					context,
				),
			),
	});
}

function read() {
	return defineTool({
		name: "read",
		description: `Reads what a number shows (${NUMBER_FROM}). No \`reading\`: no ticker picked yet.`,
		parameters: obj({ number: NumberId }),
		structuredOutputSchema: Shown,
		replay: "safe",
		execute: async ({ number }, _api, context) =>
			answered(
				await chord(async (ctx) => (await getThingWith(NumberKind, number, "read", ctx)).shown.value, context),
			),
	});
}
