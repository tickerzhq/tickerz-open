// The number kind (`tickerz.numbers.number`): one Tickerz ticker and its newest signed number. Read sees it; Write picks
// the ticker, reads it again and includes Read. Data only: every facet imports it.
import { editor, type IdOf, method, obj, opt, participant, str, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { numbersPlugin } from "./plugin.ts";

/** A number's one view (`tickerz.numbers.number`). */
export const NumberView = numbersPlugin.view("number");

/** A ticker as people type it, without the dollar sign: JOBS. */
export const Ticker = str({ min: 1, max: 24 });

/** A signed number whose signature was checked (`receipt.ts`). */
export const ReadingShape = obj({
	ticker: str(),
	value: str(),
	unit: str(),
	period: str(),
	cadence: str(),
	status: str(),
	hash: str(),
	signedAt: str(),
});

/** What a number shows: nothing until a ticker is picked. */
export const Shown = obj({ reading: opt(ReadingShape) });

/** A number: what it shows, and a method that picks a ticker and reads it. */
export const NumberKind = numbersPlugin.thing("number", {
	version: 1,
	make: { atLeast: editor },
	state: { shown: Shown },
	methods: {
		/** Reads a ticker's newest signed number, checks its signature and keeps it. Refused, nothing changes. */
		follow: method(obj({ ticker: Ticker }), ReadingShape),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["shown"], atLeast: viewer },
		write: { label: messages.message("tickWrite"), gives: ["read", "follow"], atLeast: participant },
	},
});

/** A number's id. */
export type NumberId = IdOf<typeof NumberKind>;
export const NumberId = str<NumberId>();
