// The number on the page: its value, period and status, and a ticker field for those who may choose.
import { Button, Heading, Input, Link, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	MonitoringIcon,
	type ThingViewProps,
	thingPage,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { NumberKind, NumberView } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, NumberKind, {
		title: messages.message("kindTitle"),
		icon: MonitoringIcon,
		views: [
			{ id: NumberView, title: messages.message("view"), area: "main", component: NumberScreen, read: ["shown"] },
		],
	});
	self.contribute(Translations, messages.translations);
});

/** "-6000" as "-6,000"; the decimals stay as signed. */
const grouped = (value: string) => value.replace(/\B(?=(\d{3})+(?!\d))(?<!\.\d*)/g, ",");

/** A month as "November 2026"; any other period as its date. */
const when = (period: string, cadence: string) =>
	new Intl.DateTimeFormat(document.documentElement.lang || "en", {
		timeZone: "UTC",
		year: "numeric",
		month: "long",
		...(cadence === "month" ? {} : { day: "numeric" }),
	}).format(new Date(`${period}T00:00:00Z`));

/** The report's status in the reader's language; one this version doesn't know, as signed. */
const status = (name: string, t: (key: "final" | "provisional" | "corrected") => string) =>
	name === "final" || name === "provisional" || name === "corrected" ? t(name) : name;

/** A number: what it shows for a reader, the ticker field for whoever may choose. */
function NumberScreen({ held }: ThingViewProps<typeof NumberKind, ["shown"]>) {
	const { reading } = held.data.shown;
	const write = held.can.write; // undefined without Write
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState<string>();
	const ticker = draft ?? reading?.ticker ?? "";
	return (
		<Stack gap="small">
			{reading === undefined ? (
				<Text>{t("empty")}</Text>
			) : (
				<>
					<Text>{`$${reading.ticker}`}</Text>
					<Heading level={2} size={1} data-number-value>
						{`${grouped(reading.value)} ${reading.unit}`}
					</Heading>
					<Text>{`${when(reading.period, reading.cadence)} · ${status(reading.status, t)}`}</Text>
					<Text>
						{t("checked")}{" "}
						<Link href={`https://tickerz.com/x/${reading.ticker.toLowerCase()}`} target="_blank" rel="noreferrer">
							{t("source")}
						</Link>
					</Text>
				</>
			)}
			{write !== undefined && (
				<Stack direction="row" gap="xSmall" align="center">
					<Input
						aria-label={t("ticker")}
						value={ticker}
						onChange={(event) => setDraft(event.currentTarget.value)}
					/>
					<Button
						pending={action.pending}
						disabled={ticker.trim() === ""}
						onClick={() => action.run((ctx) => write.follow({ ticker }, ctx))}
					>
						{t("follow")}
					</Button>
				</Stack>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}
