// The number's view: following a ticker shows its value, period and status; with Read alone there is no field; a
// refusal says why.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, invalid } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { NumberKind, NumberView } from "../contract.ts";
import { messages } from "../messages.ts";
import numbersWeb from "../web.tsx";

const pi = ids.workspace("pi");
const number = ids.thing("n1", NumberKind);
const PRINT = {
	ticker: "JOBS",
	value: "-6000",
	unit: "jobs",
	period: "2026-11-01",
	cadence: "month",
	status: "final",
	hash: "fb",
	signedAt: "2026-12-05T15:10:13.852Z",
};

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns;
let refusing = false;
beforeEach(async () => {
	refusing = false;
	const shown = standInValue<{ reading?: typeof PRINT }>({});
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: number, kind: NumberKind.name, name: "Jobs", ticks: ["read", "write"] }],
			},
			serve: [
				standIn(NumberKind, ({ self }) => ({
					shown: () => shown.watch(self),
					follow: async () => {
						if (refusing) throw invalid("args", "refused", { message: messages.message("bad_signature") });
						shown.set({ reading: PRINT });
						return PRINT;
					},
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "tickerz.numbers", facet: numbersWeb }],
			address: `/w/${pi}/t/${number}?view=${NumberView}`,
		},
		context,
	);
	page.render(<Page />);
});
afterEach(() => page.close(context));

it("shows the number once followed, and no field with Read alone", async () => {
	await page.user.type(await page.screen.findByRole("textbox", { name: "Ticker" }), "JOBS");
	await page.user.click(page.screen.getByRole("button", { name: "Follow" }));
	await page.screen.findByText("-6,000 jobs");
	await page.screen.findByText("November 2026 · final");
	page.behavior.setTicks(number, ["read"]);
	await waitFor(() => assert.ok(page.screen.queryByRole("textbox", { name: "Ticker" }) === null));
	assert.deepEqual(page.errors, []);
});

it("says why a number was refused, and shows none", async () => {
	refusing = true;
	await page.user.type(await page.screen.findByRole("textbox", { name: "Ticker" }), "JOBS");
	await page.user.click(page.screen.getByRole("button", { name: "Follow" }));
	await page.screen.findByText(/signature does not match/);
	assert.equal(document.querySelector("[data-number-value]"), null);
});
