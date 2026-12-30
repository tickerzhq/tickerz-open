/** Writes ../settle-cases.json: questions, signed reports and what each pays. `npx tsx test/settle-make.ts` after a change. */
import { writeFileSync } from "node:fs";
import { questionId, type Question, type Settled } from "../settle";
import { type Envelope } from "../carry";
import { address, bare, finalOf, jobs, neutral, PUBLISHER, recounted, report, RULE, seal } from "./help";

const T = (s: string) => Date.parse(s) / 1000;
const MONTH = "2026-11-01T00:00:00Z", END = "2026-12-01T00:00:00Z", DEADLINE = "2026-12-20T00:00:00Z";
const ask = (o: Partial<Question> = {}): Question => ({ ticker: "TEST", rule: RULE, period_start: MONTH, period_end: END, above: "4", decimals: 0, deadline: DEADLINE, ...o });

const p = seal(report()), f = finalOf(p), next = "ee".repeat(32);
const corrected = (of: Envelope, o = {}) => seal(report({ status: "corrected", corrects: of.hash, value: "1", published_at: "2026-12-06T12:00:00.000Z", ...o }));
const tenths = seal(report({ decimals: 1, value: "41", unit: "percent" })), low = seal(report({ value: "-6000" })), shown = seal(report({ settleable: false }));
const moved = seal(report({ published_at: "2026-12-04T18:00:00.000Z", value: "3" })), forged = seal(report(), 3);
const hourly = seal(report({ cadence: "hour", published_at: "2026-12-04T15:10:12.000Z" })), large = seal(report({ value: "9007199254740993" }));
/** Another final report of the same number, dated a second later. The publisher's key alone can sign one. */
const twin = bare(finalOf(p, { published_at: "2026-12-05T15:10:13.000Z" }));
const swapped = { ...f, report: { ...f.report, value: "9" } } as Envelope;
/** Signed all right, but not written the one way a report is written. No reader takes one, whatever else it gets right. */
const odd = {
  a_value_written_minus_zero: corrected(f, { value: "-0" }), a_quote_in_its_unit: corrected(f, { unit: 'a "quoted" unit' }), a_line_break_in_its_unit: corrected(f, { unit: "things\n" }), a_day_that_does_not_exist: corrected(f, { published_at: "2026-11-31T12:00:00.000Z" }),
  thousandths_that_are_not_digits: corrected(f, { published_at: "2026-12-06T12:00:00.abcZ" }), a_signature_solana_refuses: ((c) => ({ ...c, signature: neutral(1, "tickerz-report-v1:", c.hash) }))(corrected(f)),
};
export const reports: Record<string, Envelope> = {
  ...Object.fromEntries(Object.entries(odd).map(([k, v]) => [`corrected_with_${k}`, v])), final_with_an_empty_recount: { ...f, final_cosignature: { by: address(2), signature: "" } }, final_with_a_recount_of_zeros: { ...f, final_cosignature: { by: address(2), signature: "1".repeat(64) } },
  corrected_with_the_last_byte_a_report_may_hold: corrected(f, { unit: "things\x7f" }), provisional: p, final: f, final_without_its_recount: bare(f), second_provisional: moved, second_final: finalOf(moved, { published_at: "2026-12-05T18:00:00.000Z" }), corrected: corrected(f), corrected_under_a_new_rule: corrected(f, { rule: { hash: next, version: 2 } }),
  corrected_before_the_recount: corrected(f, { published_at: "2026-12-05T18:00:00.000Z" }), false_final: bare(finalOf(p, { finalizes: "cd".repeat(32), value: "1" })), twin_final: twin, twin_final_with_the_provisional_recount: recounted(twin, p.hash), provisional_corrected: corrected(p, { published_at: "2026-12-04T18:00:00.000Z" }),
  before_its_period: seal(report({ published_at: "2026-10-31T00:00:00.000Z" })),
  corrected_a_day_later: corrected(f, { published_at: "2026-12-06T15:10:12.000Z" }), tenths, tenths_final: finalOf(tenths), low, low_final: finalOf(low), display_only: shown, display_only_final: finalOf(shown),
  final_with_another_value: recounted(finalOf(p, { value: "9" }), f.hash), signed_by_another_key: forged, changed_after_signing: swapped,
  final_with_a_false_recount: recounted(f, f.hash, 3), provisional_with_a_recount: recounted(p), hourly_final: finalOf(hourly, { published_at: "2026-12-04T17:10:12.000Z" }), hourly, large_final: finalOf(large), large,
  correction_of_another_number: corrected(f, { ticker: "OTHER" }), jobs_provisional: jobs.provisional, jobs_final: recounted(jobs.final),
};
const JOBS = { ticker: "JOBS", rule: (jobs.final.report.rule as { hash: string }).hash };

type Step = [name: string, at?: string];
type Case = { name: string; question: Question; seen: { report: string; at: number }[]; now: number; pays: Pick<Settled, "answer" | "why" | "fixed_at"> & { report: string | null }; keys?: "jobs" };
const FINAL: [string] = ["final"], FIXED = "2026-12-06T15:10:12Z";
const one = (name: string, steps: Step[], now: string, answer: Settled["answer"], why: Settled["why"], decided: string | null, fixed: string | null, q: Partial<Question> = {}, keys?: "jobs"): Case => ({
  name, question: ask(q), seen: steps.map(([r, at]) => ({ report: r, at: Math.floor(at ? T(at) : T(String(reports[r]!.report.published_at))) })), now: T(now),
  pays: { answer, why, report: decided && reports[decided]!.hash, fixed_at: fixed && T(fixed) }, ...(keys ? { keys } : {}),
} as Case);

export const cases: Case[] = [
  one("yes: the final number is above the line and its day is over", [["provisional"], FINAL], FIXED, "yes", "above", "final", FIXED),
  one("no: the number is below the line", [FINAL], FIXED, "no", "not_above", "final", FIXED, { above: "7" }),
  one("no: a number equal to the line is not above it", [FINAL], FIXED, "no", "not_above", "final", FIXED, { above: "5" }),
  one("yes: the real $JOBS number for November 2026, -6,000, is above -10,000", [["jobs_provisional"], ["jobs_final"]], "2026-12-06T15:10:13Z", "yes", "above", "jobs_final", "2026-12-06T15:10:13Z", { ...JOBS, above: "-10000" }, "jobs"),
  one("no: the real $JOBS number for November 2026, -6,000, is not above 0", [["jobs_final"]], "2026-12-06T15:10:13Z", "no", "not_above", "jobs_final", "2026-12-06T15:10:13Z", { ...JOBS, above: "0" }, "jobs"),
  one("no: a negative number below a negative line", [["low_final"]], FIXED, "no", "not_above", "low_final", FIXED, { above: "-5999" }),
  one("yes: 4.1 is above 4.0 when both have one decimal", [["tenths_final"]], FIXED, "yes", "above", "tenths_final", FIXED, { above: "4.0", decimals: 1 }),
  one("yes: a large number is compared to its last digit", [["large_final"]], FIXED, "yes", "above", "large_final", FIXED, { above: "9007199254740992" }),
  one("yes: an hourly number can be final after two hours", [["hourly_final"]], "2026-12-05T17:10:12Z", "yes", "above", "hourly_final", "2026-12-05T17:10:12Z"),
  one("open: nothing has come yet", [], "2026-12-03T00:00:00Z", "open", "waiting_for_the_number", null, null),
  one("open: a report that comes later is not looked at", [FINAL], "2026-12-05T15:10:11Z", "open", "waiting_for_the_number", null, null),
  one("open: a provisional number decides nothing", [["provisional"]], "2026-12-10T00:00:00Z", "open", "waiting_for_the_number", null, null),
  one("open: a final number without its recount decides nothing", [["final_without_its_recount"]], "2026-12-10T00:00:00Z", "open", "waiting_for_the_number", null, null),
  one("open: one second before the day for corrections is over", [FINAL], "2026-12-06T15:10:11Z", "open", "waiting_for_corrections", "final", FIXED),
  one("open: a number that came just before the deadline is waited for past it", [[...FINAL, "2026-12-19T23:59:59Z"]], "2026-12-20T12:00:00Z", "open", "waiting_for_corrections", "final", "2026-12-20T23:59:59Z"),
  one("yes: a number that came just before the deadline decides a day later", [[...FINAL, "2026-12-19T23:59:59Z"]], "2026-12-20T23:59:59Z", "yes", "above", "final", "2026-12-20T23:59:59Z"),
  one("yes: a recount that comes after its number starts the day", [["final_without_its_recount"], [...FINAL, "2026-12-08T00:00:00Z"]], "2026-12-09T00:00:00Z", "yes", "above", "final", "2026-12-09T00:00:00Z"),
  one("yes: a correction after the day changes nothing", [FINAL, ["corrected_a_day_later"]], "2026-12-30T00:00:00Z", "yes", "above", "final", FIXED),
  one("no: a second provisional number replaces the first", [["provisional"], ["second_provisional"], ["second_final"]], "2026-12-07T00:00:00Z", "no", "not_above", "second_final", "2026-12-06T18:00:00Z"),
  one("yes: a false final number the recount never signed keeps nothing out", [["provisional"], ["false_final"], [...FINAL, "2026-12-05T20:00:00Z"]], "2026-12-06T20:00:00Z", "yes", "above", "final", "2026-12-06T20:00:00Z"),
  one("void: another final report that came first does not keep the number or its correction out", [["twin_final"], [...FINAL, "2026-12-05T20:00:00Z"], ["corrected"]], DEADLINE, "void", "corrected_in_time", "final", DEADLINE),
  one("no: a final report of a replaced provisional number does not decide", [["provisional"], ["twin_final"], ["second_final"]], "2026-12-07T00:00:00Z", "no", "not_above", "second_final", "2026-12-06T18:00:00Z"),
  one("yes: a correction of the provisional number keeps nothing out", [["provisional"], ["provisional_corrected"], FINAL], FIXED, "yes", "above", "final", FIXED),
  one("open: a number corrected within the day never decides", [FINAL, ["corrected"]], "2026-12-10T00:00:00Z", "open", "corrected_in_time", "final", null),
  one("void: a number corrected within the day is void at the deadline", [FINAL, ["corrected"]], DEADLINE, "void", "corrected_in_time", "final", DEADLINE),
  one("void: a number corrected after the deadline, but within its day", [[...FINAL, "2026-12-19T23:59:59Z"], ["corrected", "2026-12-20T10:00:00Z"]], "2026-12-21T00:00:00Z", "void", "corrected_in_time", "final", "2026-12-20T10:00:00Z"),
  one("void: a correction that comes before the recount counts too", [["final_without_its_recount"], ["corrected_before_the_recount"], [...FINAL, "2026-12-05T20:00:00Z"]], DEADLINE, "void", "corrected_in_time", "final", DEADLINE),
  one("void: a correction under a new rule counts too", [FINAL, ["corrected_under_a_new_rule"]], DEADLINE, "void", "corrected_in_time", "final", DEADLINE),
  one("void: a correction with the byte 0x7f in its unit is a report too", [FINAL, ["corrected_with_the_last_byte_a_report_may_hold"]], DEADLINE, "void", "corrected_in_time", "final", DEADLINE),
  one("void: only a provisional number came", [["provisional"]], DEADLINE, "void", "no_recounted_number", null, DEADLINE),
  one("void: the number came at the deadline, not before it", [[...FINAL, DEADLINE]], "2026-12-30T00:00:00Z", "void", "came_late", "final", DEADLINE),
  one("void: the number is for display only", [["display_only_final"]], DEADLINE, "void", "not_settleable", "display_only_final", DEADLINE),
  one("void: the number has other decimals than the question", [["tenths_final"]], DEADLINE, "void", "other_decimals", "tenths_final", DEADLINE),
  one("void: the number was signed before the period ended", [FINAL], DEADLINE, "void", "signed_before_the_period_ended", "final", DEADLINE, { period_end: "2026-12-05T15:10:13Z" }),
  one("void: the question names another rule", [FINAL], DEADLINE, "void", "no_recounted_number", null, DEADLINE, { rule: next }),
  one("void: the question names another period", [FINAL], DEADLINE, "void", "no_recounted_number", null, DEADLINE, { period_start: "2026-10-01T00:00:00Z" }),
  one("refused: a report that says it was signed later than it came", [[...FINAL, "2026-12-05T15:10:11Z"]], DEADLINE, "void", "no_recounted_number", null, DEADLINE),
  one("refused: a report signed before its period began", [["before_its_period"], FINAL], FIXED, "yes", "above", "final", FIXED),
  one("refused: a correction that came before its number, which counts when it comes again", [["corrected"], [...FINAL, "2026-12-06T13:00:00Z"], ["corrected", "2026-12-06T14:00:00Z"]], DEADLINE, "void", "corrected_in_time", "final", DEADLINE),
  one("refused: a second recounted number for the period", [FINAL, ["second_final"]], "2026-12-07T00:00:00Z", "yes", "above", "final", FIXED),
  one("refused: a correction that names another number", [FINAL, ["correction_of_another_number"]], FIXED, "yes", "above", "final", FIXED),
  one("refused: a final report whose value the recount never signed", [["final_with_another_value"]], DEADLINE, "void", "no_recounted_number", null, DEADLINE),
  one("refused: the recount's signature on the provisional report, put on another final one", [["provisional"], ["twin_final_with_the_provisional_recount"]], DEADLINE, "void", "no_recounted_number", null, DEADLINE),
  one("refused: the recount's signature on a report that is not final", [["provisional_with_a_recount"]], DEADLINE, "void", "no_recounted_number", null, DEADLINE),
  one("refused: another final report does not bring back a corrected number", [["final_without_its_recount"], ["corrected_before_the_recount"], ["twin_final_with_the_provisional_recount", "2026-12-05T19:00:00Z"], [...FINAL, "2026-12-05T20:00:00Z"]], DEADLINE, "void", "corrected_in_time", "final", DEADLINE),
  one("refused: a report signed by another key", [["signed_by_another_key"]], DEADLINE, "void", "no_recounted_number", null, DEADLINE),
  one("refused: a recount signed by another key", [["final_with_a_false_recount"]], DEADLINE, "void", "no_recounted_number", null, DEADLINE),
  one("refused: a value changed after signing", [["changed_after_signing"]], DEADLINE, "void", "no_recounted_number", null, DEADLINE),
  one("refused: a correction that names a report nobody has seen", [["corrected"], [...FINAL, "2026-12-07T00:00:00Z"]], "2026-12-08T00:00:00Z", "yes", "above", "final", "2026-12-08T00:00:00Z"),
  ...Object.keys(odd).map((k) => one(`refused: a correction with ${k.replaceAll("_", " ")}`, [FINAL, [`corrected_with_${k}`, "2026-12-06T12:00:00Z"]], FIXED, "yes", "above", "final", FIXED)),
  ...["an_empty_recount", "a_recount_of_zeros"].map((k) => one(`refused: a final number with ${k.replaceAll("_", " ")}, and the correction that came before the real one`, [[`final_with_${k}`], ["corrected_before_the_recount"], [...FINAL, "2026-12-05T20:00:00Z"]], "2026-12-06T20:00:00Z", "yes", "above", "final", "2026-12-06T20:00:00Z")),
];

export const KEYS = { test: { publisher: address(1), recount: address(2) }, jobs: { publisher: PUBLISHER, recount: address(2) } };
export const file = {
  about: "What a yes or no question on a signed number pays. Each case gives a question, signed reports with the time each came (UTC seconds), and what it pays at `now`. A report that comes after `now` is not used. A final report carries the recount's signature on itself as `final_cosignature`. `cosignatures` are over the provisional report and decide nothing here. evm/settle.ts gives every field of `pays`. evm/src/TickerzResolver.sol gives the answer, and the report behind a yes or a no. In a case whose name starts with `refused`, one report must not be used, and `pays` still says the answer. A report counts only when it is written in one form: JSON with its keys sorted and no spaces, no backslash or control character outside `sources`, a value never written -0, and a time as 2026-12-05T15:10:12.246Z on a day that exists. Cases are signed with test keys. In the ones marked jobs the report is a real one, under Tickerz's own key. ../SECURITY.md says what each key signs.",
  keys: KEYS,
  reports,
  cases: cases.map((c) => ({ ...c, question_id: questionId(c.question) })),
};
export const text = `${JSON.stringify(file, null, 1)}\n`;
if (process.argv[1]?.endsWith("settle-make.ts")) writeFileSync(new URL("../settle-cases.json", import.meta.url), text);
