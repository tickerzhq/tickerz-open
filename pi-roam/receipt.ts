// A Tickerz receipt read and checked: the report's hash is rebuilt from its canonical JSON and the Ed25519 signature is
// checked against the Tickerz publisher key pinned here, so a changed number is refused, whoever served it.
// The format: https://oracle.tickerz.com and the header of the report ("tickerz-report/1").
import { createHash, createPublicKey, verify } from "node:crypto";

/** The key every Tickerz report is signed with. */
export const PUBLISHER = "HCTmBYfjrJyenusT99huGVMVDcvhKznyb2ha18gqjVjE";
const API = "https://tickerz.com/api/indices";
const SIGNED_PREFIX = "tickerz-report-v1:";
const SPKI_ED25519 = Buffer.from("302a300506032b6570032100", "hex");
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** A checked number, as the thing keeps it. */
export interface Reading {
	ticker: string;
	/** The value in the unit's own scale, e.g. "-6000" or "4.2". */
	value: string;
	unit: string;
	/** The period's date as the report has it, YYYY-MM-DD: a month's first day, the day a week is named by. */
	period: string;
	cadence: string;
	/** provisional, final or corrected. */
	status: string;
	/** The report's SHA-256, which the signature covers. */
	hash: string;
	/** When the report was signed. */
	signedAt: string;
}

/** Why a number was not taken. */
export type Refusal = "not_found" | "unavailable" | "not_signed" | "bad_signature";
export type Read = { ok: true; reading: Reading } | { ok: false; reason: Refusal };

/** Canonical JSON: keys sorted at every depth, no whitespace, whole numbers only. */
export function canonicalJson(v: unknown): string {
	if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
	if (v !== null && typeof v === "object") {
		const entries = Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${canonicalJson(x)}`).join(",")}}`;
	}
	if (typeof v === "number" && !Number.isSafeInteger(v)) throw new Error("not a whole number");
	return JSON.stringify(v);
}

function base58(text: string): Buffer {
	let n = 0n;
	for (const c of text) {
		const digit = BASE58.indexOf(c);
		if (digit < 0) throw new Error("not base58");
		n = n * 58n + BigInt(digit);
	}
	const hex = n === 0n ? "" : n.toString(16);
	const zeros = text.length - text.replace(/^1+/, "").length;
	return Buffer.concat([Buffer.alloc(zeros), Buffer.from(hex.length % 2 === 0 ? hex : `0${hex}`, "hex")]);
}

/** A scaled whole number as a decimal, without floating point: "42" at 1 decimal is "4.2". */
export function decimal(scaled: string, decimals: number): string {
	if (decimals === 0) return scaled;
	const sign = scaled.startsWith("-") ? "-" : "";
	const digits = scaled.replace("-", "").padStart(decimals + 1, "0");
	return `${sign}${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

/** What the API answered, checked for `ticker`. Every field shown comes from the signed report, none from around it. */
export function check(ticker: string, body: unknown): Read {
	try {
		const { report, hash, signature } = (body as Answer).receipt.proof.envelope;
		const digest = createHash("sha256").update(canonicalJson(report)).digest();
		if (digest.toString("hex") !== hash) return { ok: false, reason: "bad_signature" };
		if (signature.by !== PUBLISHER || report.publisher !== PUBLISHER || report.ticker !== ticker) {
			return { ok: false, reason: "bad_signature" };
		}
		const key = createPublicKey({
			key: Buffer.concat([SPKI_ED25519, base58(PUBLISHER)]),
			format: "der",
			type: "spki",
		});
		const signed = Buffer.concat([Buffer.from(SIGNED_PREFIX), digest]);
		if (!verify(null, signed, key, base58(signature.signature))) return { ok: false, reason: "bad_signature" };
		return {
			ok: true,
			reading: {
				ticker,
				value: decimal(report.value, report.decimals),
				unit: report.unit,
				period: report.period,
				cadence: report.cadence,
				status: report.status,
				hash,
				signedAt: report.published_at,
			},
		};
	} catch {
		return { ok: false, reason: "not_signed" }; // no signed report where one belongs
	}
}

/** The newest signed number for a ticker, checked. */
export async function readNumber(ticker: string, get: typeof fetch = fetch): Promise<Read> {
	try {
		const res = await get(`${API}/${ticker.toLowerCase()}/receipt`, {
			headers: { "User-Agent": "tickerz-pi-roam/0.1" },
			signal: AbortSignal.timeout(15_000),
		});
		if (res.status === 404) return { ok: false, reason: "not_found" };
		if (!res.ok) return { ok: false, reason: "unavailable" };
		return check(ticker, await res.json());
	} catch {
		return { ok: false, reason: "unavailable" };
	}
}

interface Answer {
	receipt: {
		proof: {
			envelope: {
				hash: string;
				signature: { by: string; signature: string };
				report: {
					ticker: string;
					value: string;
					decimals: number;
					unit: string;
					period: string;
					cadence: string;
					status: string;
					publisher: string;
					published_at: string;
				};
			};
		};
	};
}
