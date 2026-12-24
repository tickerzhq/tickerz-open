// The number kind on the server: what it shows, a value per thing that the base stores and retires with it. Only a
// reading whose signature checked is ever stored.
import { defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { NumberKind, Shown } from "./contract.ts";
import { messages } from "./messages.ts";
import { numbersPlugin } from "./plugin.ts";
import { readNumber } from "./receipt.ts";

const Kept = numbersPlugin.thingValue(NumberKind, "shown", { version: 1, schema: Shown, empty: {} });

export default defineFacet((host) => {
	thingServer(host, NumberKind, {
		values: [Kept],
		implement: ({ thing, self }) => {
			const kept = Kept.at(self, thing);
			return {
				shown: () => kept.value,
				follow: async ({ ticker }, ctx) => {
					const name = ticker.trim().replace(/^\$/, "").toUpperCase();
					// The alphabet a signed report allows. A dot joins two parts, so a name is never a path.
					if (name.length > 20 || !/^[A-Z0-9]+(\.[A-Z0-9]+)*$/.test(name)) {
						throw invalid("args", "tickerz: not a ticker", { message: messages.message("not_found") });
					}
					const read = await readNumber(name);
					if (!read.ok) {
						throw invalid("args", `tickerz: ${name}: ${read.reason}`, { message: messages.message(read.reason) });
					}
					await kept.update(() => ({ reading: read.reading }), ctx);
					return read.reading;
				},
			};
		},
	});
});
