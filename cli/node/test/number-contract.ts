// Compile against the declarations a caller imports. No client or request is created.
import type { Tickerz } from "../dist/index.js";

type Answer = Awaited<ReturnType<Tickerz["getNumber"]>>;
type Started = Awaited<ReturnType<Tickerz["startNumber"]>>;
type Checked = Awaited<ReturnType<Tickerz["checkNumber"]>>;
type Signed = Awaited<ReturnType<Tickerz["listSignedNumbers"]>>["numbers"][number];

type Index = Awaited<ReturnType<Tickerz["getIndex"]>>;
type PlatformDay = Awaited<ReturnType<Tickerz["getIndexPlatforms"]>>["days"][number];

type OldStatus = "answered" | "withheld" | "no_period" | "no_ticker" | "started" | undefined;
type OldVerdict = "match" | "match_rounded" | "no_match" | "unverified" | undefined;
type OldSigned = "signed" | "recounted" | "final" | "corrected" | "disputed";
type OldVerification = OldSigned | "unknown" | "unsigned";

// Check both directions. Losing an old member or accepting an unhandled one fails compilation.
type Same<A, B> = [A] extends [B] ? [B] extends [A] ? true : false : false;
type Assert<T extends true> = T;
type Contract = [
  Assert<Same<Answer["status"], OldStatus | "which_index">>,
  Assert<Same<Started["status"], OldStatus | "which_index">>,
  Assert<Same<Checked["status"], "checked" | "which_index" | undefined>>,
  Assert<Same<Checked["verdict"], OldVerdict | null>>,
  Assert<Same<Signed["recount_status"], OldSigned | "late" | undefined>>,
  Assert<Same<NonNullable<Index["platforms"]>["platforms"][number]["share"], number>>,
  Assert<Same<PlatformDay["average"], number | null>>,
  Assert<Same<PlatformDay["platforms"][number]["in_average"], boolean>>,
  Assert<Same<NonNullable<Answer["verification"]>["recount_status"], OldVerification | "late">>,
  Assert<Same<NonNullable<Checked["verification"]>["recount_status"], OldVerification | "late">>,
];

// Old exhaustive assignments must still fail. Narrow before passing values to old handlers.
function migrate(answer: Answer, started: Started, check: Checked, row: Signed) {
  // @ts-expect-error getNumber can ask which index the caller meant.
  const oldAnswer: OldStatus = answer.status;
  // @ts-expect-error startNumber can return the same ambiguity.
  const oldStart: OldStatus = started.status;
  // @ts-expect-error checkNumber can explicitly withhold a verdict.
  const oldCheck: OldVerdict = check.verdict;
  // @ts-expect-error listSignedNumbers distinguishes a late recount.
  const oldRow: OldSigned | undefined = row.recount_status;

  for (const result of [answer, started]) {
    if (result.status === "which_index") continue; // Ask the caller to select a candidate.
    result.status satisfies OldStatus;
  }
  if (check.verdict !== null) check.verdict satisfies OldVerdict;
  if (row.recount_status !== "late") row.recount_status satisfies OldSigned | undefined;
  for (const verification of [answer.verification, check.verification]) {
    if (verification && verification.recount_status !== "late") {
      verification.recount_status satisfies OldVerification;
    }
  }
}
