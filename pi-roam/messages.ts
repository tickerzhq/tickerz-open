// The plugin's texts people read: its ticks' labels, its kind's and view's titles, its form and its refusals.

import { numbersPlugin } from "./plugin.ts";

export const messages = numbersPlugin.messages({
	en: {
		kindTitle: "Number",
		view: "Number",
		tickRead: "Read",
		tickWrite: "Choose",
		ticker: "Ticker",
		follow: "Follow",
		empty: "Type a ticker, such as JOBS.",
		checked: "Signature checked on this Pi.",
		source: "See the index",
		final: "final",
		provisional: "provisional, can still change",
		corrected: "corrected",
		not_found: "Tickerz has no signed number for that ticker.",
		unavailable: "Tickerz did not answer. The number shown has not changed.",
		not_signed: "That number is not signed yet.",
		bad_signature: "The signature does not match, so the number was not taken.",
	},
	de: {
		kindTitle: "Zahl",
		view: "Zahl",
		tickRead: "Lesen",
		tickWrite: "Wählen",
		ticker: "Ticker",
		follow: "Folgen",
		empty: "Gib einen Ticker ein, zum Beispiel JOBS.",
		checked: "Signatur auf diesem Pi geprüft.",
		source: "Index ansehen",
		final: "endgültig",
		provisional: "vorläufig, kann sich noch ändern",
		corrected: "korrigiert",
		not_found: "Tickerz hat für diesen Ticker keine signierte Zahl.",
		unavailable: "Tickerz hat nicht geantwortet. Die angezeigte Zahl ist unverändert.",
		not_signed: "Diese Zahl ist noch nicht signiert.",
		bad_signature: "Die Signatur passt nicht, deshalb wurde die Zahl nicht übernommen.",
	},
});
