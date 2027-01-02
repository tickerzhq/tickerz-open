/**
 * Which indexes the Oracle recounts in public, and why the rest are not recounted (Dec 7 2026). Three things, apart:
 *
 *   - Signed: every index (run.ts; founder, Dec 7 2026: if Tickerz publishes the number, the oracle signs it). An index
 *     with no recount is signed from the record: the number as first published, from the daily seal (signRecords).
 *   - Recounted: the run reads the source again on its own and signs only when it gives the number as first
 *     published. Every index whose source's terms allow republishing (rights "clean" in rules.ts), plus $MINTS,
 *     counted from the chain: RECOUNTED.
 *   - Recounted in public and made final: tickerz-open counts it again and co-signs; then it is marked final. The
 *     indexes the public cosigner covers: PUBLIC_COSIGNED, every index in RECOUNTED (below).
 *   - Settleable: a market may settle on it. Only a recounted index, with clean rights, a grade above display, nothing
 *     about deaths or violence, no exclusion under OFF_SETTLEMENT or AWAITING_ANNOUNCEMENT, and no rule version still pending.
 *     rules.ts computes it.
 *
 * Three recount paths. BLS, the Labor Department claims file and the Solana signature count have their own code in
 * recount.ts (written first, Oct 7 2026). Every other recounted index goes through the generic path: recount.ts
 * readPeriod reads the source again through the registry's own reader for its kind (fetchers.ts readSource), with the
 * network recorded so the snapshot hash can be rebuilt, and takes the one period being signed. A new index of a kind
 * already read needs one line in RECOUNT, nothing else. A new kind needs a line in FAMILY, so the Oracle can say what
 * it reads.
 *
 * The rule (src/lib/__tests__/oracleCoverage.test.ts, and the add-index skill): every live index with clean rights is
 * in RECOUNT or BESPOKE, and every index that is not recounted is in NOT_RECOUNTED with the plain reason.
 *
 * This file is copied byte for byte to tickerz-open (oracle/src/lib/oracle/coverage.ts) with the rest of the recount;
 * scripts/oracle/open-sync.mts checks the copy. It imports the registry only.
 */
import { INDICES, type IndexDef } from "../indices/registry";

/** Indexes with their own recount code (recount.ts and run.ts): the four BLS series, $LAYOFFS and $MINTS. */
export const BESPOKE: readonly string[] = ["JOBS", "UNEMP", "CPI", "CORECPI", "LAYOFFS", "MINTS"];

export type RecountConfig = {
  /**
   * How long after Tickerz first captured a number it may still be signed, in days. Defaults by cadence: a day 3, a
   * week 10, a month 40. A first print older than this is left: the next period will be signed instead.
   */
  firstPrintDays?: number;
};

/**
 * The indexes the generic path recounts. One line each; the registry's fetch definition is the rest of the config.
 * Every one has clean rights in rules.ts (quoted clause, date read).
 */
export const RECOUNT: Readonly<Record<string, RecountConfig>> = {
  LONELY: {}, BROKE: {}, STRAPPED: {}, LASTCALL: {}, OD: {}, SHELTER: {}, SAD: {}, DARKWEB: {}, PWNED: {}, ZERODAY: {},
  BOOM: {}, COE: {}, ROADKILL: {}, POTHOLE: {}, JUNKER: {}, LEAF: {}, ICE: {}, EVICTED: {}, TAXMAN: {}, TENTS: {},
  EBT: {}, COYOTE: {}, TAG: {}, SPIN: {}, PARLAY: {}, KENO: {}, DUMP: {}, ROBOCAR: {}, STRAY: {}, BIGQUAKE: {},
  PPM: {}, KPSTORM: {}, TSA: {}, EO: {}, DEFENSE: {}, FORMD: {}, NEWBIZ: {}, LEMON: {}, RECALLED: {}, CLEARED: {},
  QFEAR: {}, AIFIRED: {}, RESTATED: {}, CHAPTER11: {}, DELIST: {}, GOINGCONCERN: {},
  GRID: {}, MWH: {}, QUEUE: {}, NAIRA: {}, REAIS: {},
  // The world batch (Dec 14 2026).
  TARIFF: {}, REFUNDS: {}, EUROCASH: {}, IRISHHOMES: {}, IRISHCARS: {}, IRISHMILK: {},
  ARGCPI: {}, UKJOBLESS: {}, GBONLINE: {}, NORHYDRO: {},
  // The ninth batch, joined Dec 16 2026. A $LATER week is first captured when it prints, so the week default holds.
  LATER: {}, NOHEAT: {},
  SCAMMED: {}, SHARK: {}, PARTY: {},
  // The strange numbers batch (Dec 24 2026).
  PAWN: {}, CHESS: {}, LONGDAY: {}, MORNING: {}, SUNSPOT: {}, STUCK: {},
  // The second strange numbers batch, the same day.
  DKTECH: {}, PLEDGE: {}, BEARS: {}, STROLL: {},
  // The third strange numbers batch, the same day.
  GIFT: {}, RESCUE: {}, WOBBLE: {},
  // City files can skip days. Two later reported dates may take more than three calendar days to land.
  PERM: { firstPrintDays: 7 }, STRPA: { firstPrintDays: 7 },
  JINGLE: {},
  BARF: {},
  HONK: {},
  BARKING: {},
  DRAGRACE: {},
  PLATES: {},
  SCOOTER: {},
  LOST: {},
  SHAFT: {},
  YAP: {},
  TIMBER: {},
  ROBOCALL: {},
  POKIES: {},
  PYRAMID: {},
  BLOOD: {},
  TOLL: {},
  HYDRANT: {},
  BIKELANE: {},
  DRIVEWAY: {},
  MOLD: {},
  SPLINT: {},
  BOLT: {},
  THRUM: {},
  FLAWS: {},
  AITRIALS: {},
  GLP1: {},
  DELVE: {},
  AIAGENTS: {},
  HUMANOID: {},
  PASSUP: {},
  SIGHTING: {},
  DESAL: {},
  JETNOISE: {},
  STING: {},
  LEFTBEHIND: {},
  REENTRY: {},
  DIBS: {},
  SNOWED: {},
  BARITONE: {},
  ROVER: {},
  WISH: {},
  STRAIT: {},
  BURNOFF: {},
  MODBOT: {},
  GALLON: {},
  LITRE: {},
  BENZINA: {},
  LOBBY: {},
  UNCLESAM: {},
  CLUNKER: {},
  MEASLES: {},
  WALKIE: {},
  QUIT: {},
  DISASTER: {},
  MODELS: {},
};

/**
 * The indexes the Oracle does not recount, each with the reason. Each is still published, and signed from the record
 * as first published; a recount, and with it finality, waits on the source owner's word. The clause is in rules.ts.
 */
export const NOT_RECOUNTED: Readonly<Record<string, string>> = {
  GOON: "Read from a copy of Google's table that states no licence of its own; needs the owner's word",
  AIGF: "Read from a copy of Google's table that states no licence of its own; needs the owner's word",
  DOTAI: "Read from a copy of Google's table that states no licence of its own; needs the owner's word",
  TILT: "The New York Gaming Commission names no licence and reserves all rights; needs its word",
  SURRENDER: "Two of its three city files state no licence; needs their word",
  UNDERWATER: "Maryland's file names no licence and its portal has no terms; needs the state's word",
  BITE: "Dallas's terms are a contract with the city and name no licence; needs the city's word",
  ROCKS: "JPL names no licence for its APIs and is not a US government work; needs JPL's word",
  FLYBY: "JPL names no licence for its APIs and is not a US government work; needs JPL's word",
  H100: "Four sellers' pricing pages grant no licence to reuse their prices, and DigitalOcean's policy bars scraping; needs their word",
  JAM: "TfL replaces each picture within minutes, so a look cannot be taken again, and its licence starts with a registration Tickerz has not made yet",
  AGENTPAY: "Counted once a day by Tickerz from Coinbase's copy of the chain; its terms do not say such counts may be published, so it needs Coinbase's word",
  AGENTRATE: "Counted once a day by Tickerz from Coinbase's copy of the chain; its terms do not say such counts may be published, so it needs Coinbase's word",
};

/**
 * Signed, never settled: indexes about deaths or violence (founder, Nov 11 2026: watch only, never called or bet on).
 * A filing tag also stays off settlement. It can apply to different events or repeat at later stages of one case.
 */
export const OFF_SETTLEMENT: Readonly<Record<string, string>> = {
  RESTATED: "Item 4.02 covers non-reliance notices, including audit and review issues. For reference only.",
  CHAPTER11: "Item 1.03 includes receiverships and updates on existing cases. For reference only.",
  DELIST: "Item 3.01 includes listing deficiencies and transfers. For reference only.",
  OD: "Counts deaths: signed, never settled",
  STRAPPED: "Counts gun checks: signed, never settled",
};

/**
 * Recounted from the day they join, but not offered for settlement until a rule version that makes them settleable is
 * announced on /methodology NOTICE_DAYS ahead (SETTLEMENT_CHANGES). Until that announcement there is no date to give.
 * An index that joins with clean rights and a grade above display goes here, by the day it joined. None waits: the 11 of
 * Dec 14 and 24 2026 were announced on Dec 29 2026, and $GALLON on Jan 1 2027.
 */
const JOINED_WAITING: Readonly<Record<string, readonly string[]>> = {};
export const AWAITING_ANNOUNCEMENT: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(JOINED_WAITING).flatMap(([day, tickers]) => tickers.map((t) => [t, `Joined ${day}. Offered for settlement only after a rule change announced 14 days ahead.`])),
);

/** Days between the announcement of a rule change on /methodology and the day it applies (docs/Methodology.md, Rule changes). */
export const NOTICE_DAYS = 14;
/** The day a change announced on `day` applies: NOTICE_DAYS later, never typed. */
export const appliesAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + NOTICE_DAYS * 864e5).toISOString().slice(0, 10);

/**
 * Rule changes that turn settlement on, with the day /methodology first shows each: the day it merges, so move it if it
 * merges later. Rule version 2 of these indexes changes settleable and nothing else, and holds for periods that start on
 * or after the day it applies (rules.ts ruleForPeriod): a week or month already running keeps version 1.
 *
 * `comments` is what was said about it and the answer, shown on /methodology, with the day that merges. Null waits, and
 * so does an empty summary. The change of Dec 8 2026 was made before the code asked for one and published none.
 * scripts/settlement-dates.mts, run by the signoff and again before the merge, refuses any day but today's and an index
 * added to an older notice.
 */
export type SettlementChange = { announced: string; tickers: readonly string[]; comments: { published: string; summary: string } | null | "none_published" };
export const SETTLEMENT_CHANGES: readonly SettlementChange[] = [
  { announced: "2026-12-08", comments: "none_published", tickers: ["LONELY", "LASTCALL", "SHELTER", "SAD", "ZERODAY", "COE", "LEAF", "EBT", "SPIN", "PARLAY", "KENO", "BIGQUAKE", "PPM", "KPSTORM", "TSA", "EO", "DEFENSE", "FORMD", "NEWBIZ", "LEMON", "RECALLED", "CLEARED", "GRID", "MWH", "QUEUE"] },
  { announced: "2026-12-29", comments: null, tickers: ["TARIFF", "REFUNDS", "EUROCASH", "IRISHHOMES", "IRISHCARS", "IRISHMILK", "ARGCPI", "UKJOBLESS", "GBONLINE", "NORHYDRO", "PAWN"] },
  { announced: "2027-01-01", comments: null, tickers: ["GALLON", "LITRE", "BENZINA", "TOLL", "POKIES", "BLOOD", "STUCK", "WOBBLE", "ICE", "LONGDAY", "SUNSPOT"] },
];
/**
 * Indexes whose change also raises the grade, from display to reference: version 2 says reference, version 1 keeps
 * display. Each is read or counted from the publisher's own public record, it would take real money, real people or
 * nature itself to move one, and the newest finished one was signed and recounted in public on the day of the
 * announcement (final for all but $ICE, which is daily). They were held back because the publisher can correct a number
 * later. That never changed what a report says: it carries the number as first published, the way $JOBS and $CPI settle.
 *
 * What stays display can be moved cheaply (a complaint line, a web form, one company's filing), is estimated or counted
 * by one camera, is too new to judge, or comes from a source that does not always answer.
 */
export const GRADE_RAISED: readonly string[] = ["LITRE", "BENZINA", "TOLL", "POKIES", "BLOOD", "STUCK", "WOBBLE", "ICE", "LONGDAY", "SUNSPOT"];
/** The grade on `day` (today when left out): the registry's, and reference once a raise applies. Every surface that shows a grade reads this. */
export const gradeOn = (def: Pick<IndexDef, "ticker" | "settlement">, day = new Date().toISOString().slice(0, 10), from = SETTLEABLE_FROM): IndexDef["settlement"]["grade"] =>
  GRADE_RAISED.includes(def.ticker) && (from[def.ticker] ?? "9999") <= day ? "reference" : def.settlement.grade;
/**
 * The day a settlement change applies from, or null while it waits for its summary of comments. Never before NOTICE_DAYS
 * have passed, and never before the day after the summary is out: a summary written late must not reach back to a period
 * already signed under version 1.
 */
export function changeFrom(c: SettlementChange): string | null {
  const noticed = appliesAfter(c.announced);
  if (c.comments === "none_published") return noticed;
  if (!c.comments?.summary.trim()) return null;
  const answered = new Date(Date.parse(`${c.comments.published}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
  return answered > noticed ? answered : noticed;
}
/** The day rule version 2 applies from, for each index of a change whose comments are answered. */
export const settleableFrom = (changes: readonly SettlementChange[]): Readonly<Record<string, string>> =>
  Object.fromEntries(changes.flatMap((c) => { const from = changeFrom(c); return from ? c.tickers.map((t) => [t, from]) : []; }));
export const SETTLEABLE_FROM = settleableFrom(SETTLEMENT_CHANGES);
/** The same by date, oldest first, so a sentence that names these indexes gives each date its own. */
export const settleableGroups = (from: Readonly<Record<string, string>> = SETTLEABLE_FROM): [string, string[]][] =>
  [...Map.groupBy(Object.entries(from), ([, day]) => day)].map(([day, es]): [string, string[]] => [day, es.map(([t]) => t)]).sort((a, b) => a[0].localeCompare(b[0]));
/** Announced and not in force on `day` (today when left out), with the first day each can apply. */
export const settleablePending = (day = new Date().toISOString().slice(0, 10), changes = SETTLEMENT_CHANGES): Readonly<Record<string, string>> =>
  Object.fromEntries(changes.filter((c) => (changeFrom(c) ?? "9999") > day).flatMap((c) => c.tickers.map((t) => [t, changeFrom(c) ?? appliesAfter(c.announced)])));
/** Whether an index's announced change still waits for the summary of comments: until it is out, its date is the earliest day, not the day. */
export const waitsForComments = (ticker: string, changes = SETTLEMENT_CHANGES): boolean => changes.some((c) => changeFrom(c) === null && c.tickers.includes(ticker));

/**
 * How many days back the public recount goes for a Solana count ($MINTS). Older days stay provisional: they are not
 * counted again, and recountDue.ts does not call them late. Nothing on chain is lost; this bounds the work.
 */
export const CHAIN_LOOKBACK_DAYS = 35;
/** Whether a Solana period (its UTC day) is still inside the recount's reach. */
export const chainInReach = (period: string, now: number) => now - Date.parse(`${period}T00:00:00Z`) <= CHAIN_LOOKBACK_DAYS * 864e5;

/** Every index the Oracle run reads again from its source before it signs, in registry order. */
export const RECOUNTED: readonly string[] = INDICES.map((d) => d.ticker).filter((t) => BESPOKE.includes(t) || t in RECOUNT);

export const isRecounted = (ticker: string) => RECOUNTED.includes(ticker);

/** Joined here before their readers were copied into tickerz-open. A line leaves once that copy is on its main. */
const NOT_YET_IN_OPEN: readonly string[] = [];

/**
 * Read again by the run and signed, but never co-signed: the source refuses the machine the public recount runs on,
 * and no other official copy of the number exists. The reason each carries where it is shown as not recounted in public.
 * $STRAPPED: fbi.gov answered 403 to all 12 recount runs on file from Dec 13 to 24 2026 (GitHub's runners; the job runs more than once a day), and 200 to the
 * oracle run. The FBI publishes the month/year table as that PDF only. Nothing goes around a refusal; when the source
 * answers the recount again, the line here goes and the index is co-signed like the rest.
 */
export const PUBLIC_RECOUNT_REFUSED: Readonly<Record<string, string>> = {
  STRAPPED: "Read again before it is signed; the FBI's site refuses the public recount, so it is not made final",
  MODELS: "Read again before it is signed; OpenRouter answers only an account key, so the public recount cannot ask it and it is not made final",
};

/**
 * The indexes the public recount in tickerz-open (oracle/scripts/cosign.ts) counts again and co-signs: every index in
 * RECOUNTED whose source answers it (not in PUBLIC_RECOUNT_REFUSED), since the copy of this recount (scripts/oracle/open-sync.mts --write) merged there on Dec 8 2026. Every
 * reader-facing and agent-facing line reads this list, never a count typed into copy (oracleCoverage.test.ts pins it).
 */
export const PUBLIC_COSIGNED: readonly string[] = RECOUNTED.filter((t) => !(t in PUBLIC_RECOUNT_REFUSED) && !NOT_YET_IN_OPEN.includes(t));

export const isPublicRecounted = (ticker: string) => PUBLIC_COSIGNED.includes(ticker);

/** Read again by the run and signed; their public recount starts once the tickerz-open cosigner covers them. */
export const PUBLIC_RECOUNT_WAITING: readonly string[] = RECOUNTED.filter((t) => !PUBLIC_COSIGNED.includes(t) && !(t in PUBLIC_RECOUNT_REFUSED));

/** The line each waiting index carries where it is not yet recounted in public (list_feeds not_recounted_reason). */
export const PUBLIC_RECOUNT_WAIT_LINE = "Read again from the source before it is signed; its public recount starts once the recount in tickerz-open covers it";

/** Kept off settlement whatever its rights and grade. */
export const offSettlement = (def: Pick<IndexDef, "ticker" | "harm">) => Boolean(def.harm) || def.ticker in OFF_SETTLEMENT || def.ticker in AWAITING_ANNOUNCEMENT;

/** Who publishes the source, by source kind, so the Oracle can say what its recount reads. */
export type Family = "portal" | "agency" | "science" | "publisher" | "chain" | "senses";
export const FAMILY: Readonly<Partial<Record<IndexDef["fetch"]["kind"], Family>>> = {
  socrata_months: "portal", socrata_wide: "portal", typeshi_rows: "portal", nyc_shelter: "portal", ny_snap: "portal", tx_bars: "portal",
  cdc_overdose: "portal", cdc_mental_health: "portal", cdc_nndss_weekly: "portal",
  dsa_day: "agency", cfpb_weekly: "agency", cfpb_monthly: "agency", cisa_kev: "agency", nics: "agency", census_lonely: "agency", tsa_checkpoint: "agency", fr_executive_orders: "agency",
  noaa_co2_monthly: "science", nsidc_extent: "science", gfz_kp_storms: "science", gcat_reentries: "science", usgs_quake_months: "science",
  edgar_8k_item: "agency", edgar_text: "agency",
  usaspending_defense: "agency", edgar_form_d: "agency", census_bfs_weekly: "agency", cpsc_recalls: "agency", fda_clearances: "agency", eia_grid_weekly: "agency", eia_gasoline_weekly: "agency", dgec_petrol_weekly: "agency", mase_petrol_weekly: "agency",
  dam_hubs: "publisher", ercot_gis_queue: "publisher", h100_list: "publisher",
  tor_onions: "publisher", hibp: "publisher", statcan_vector: "publisher", sg_coe: "publisher",
  evm_fx_fix: "chain",
  fiscal_month: "agency", ecb_month: "agency", cso_month: "agency", ssb_month: "agency", ons_month: "agency", indec_cpi: "agency",
  sg_pawn: "agency", lichess_games: "publisher", usno_lod: "science", elexon_morning: "publisher", swpc_sunspots: "science",
  energinet_tech: "publisher", my_pledges: "agency", jp_bears: "agency", zurich_passes: "portal",
  count_months: "publisher", count_days: "agency", nhtsa_complaints: "agency", fcc_radio_licenses: "agency", opm_quits: "agency", fema_declarations: "agency",
  senses_day: "senses",
  gift_months: "agency", lfb_animals: "portal", neso_frequency: "publisher",
  qld_pokies: "agency", inah_zone: "agency", my_blood: "agency", openrouter_tokens: "publisher",
};

/** How the generic recount checks an index, in words for the feed list. */
export const FAMILY_WORDS: Readonly<Record<Family, string>> = {
  portal: "Official: the open data portal, read again, must match",
  agency: "Official: the agency's own file, read again, must match",
  science: "Official: the science agency's file, read again, must match",
  publisher: "One publisher: its own file, read again, must match",
  senses: "Counted by Tickerz in a public job from the instrument's own files. The check confirms the site shows that job's line, not that the job counted right",
  chain: "Counted from the chain: the swaps, read again from a public node, must give the same number",
};

const DAYS_BY_STEP = (step: IndexDef["step"]) => (step === "month" ? 40 : step === 7 ? 10 : 3);

/** Days after its first capture a number of this index may still be signed. */
export const firstPrintDays = (def: Pick<IndexDef, "ticker" | "step">) => RECOUNT[def.ticker]?.firstPrintDays ?? DAYS_BY_STEP(def.step);
