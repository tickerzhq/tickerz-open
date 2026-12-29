/**
 * Everything gets a ticker. The indices Tickerz computes from public data, one definition each.
 *
 * Pure data. Its one import is the level formatters (format.ts, which has none), so pages, client components, API
 * routes, the cron and the tests share one list.
 * A definition says what the number counts, where it comes from, how late the source is, how long a period is,
 * which baseline scores it, whether calls are taken on it, and which listed stocks and tokens it touches.
 *
 * The see-only rule, locked 2026-09-23: see-only for deaths and violent crime; everything people choose to do can be
 * called. The harm flag implements it: an index that counts harm to people (crime, deaths, overdoses) sets
 * harm, is published (SEE) and never called (PREDICT). $OD carries it (November 11 2026). The test in
 * src/lib/__tests__/indices.test.ts holds that predict is off wherever harm is set, however fast the source is, and
 * that any index whose text mentions crime, deaths or overdoses carries the flag. No index on suicide, and no index
 * or call on a specific person.
 *
 * The ticker set was locked on 2026-09-23. The AI race ticker was named MODELS the same day, after a collision check:
 * the AGI placeholder is Alamos Gold on the NYSE and a token of size; MODELS was retired on 2026-10-06 (its Hugging
 * Face source is not clean for settlement). On 2026-10-01 the three indexes read from
 * Wikipedia pageviews (GOON, SINGLE, TILT) were removed: lookups of an article settle nothing. YESNO, prediction
 * market volume, took TILT's place (ODDS is a Pacer ETF, BETS a Nasdaq listing) until it was retired on 2026-12-27.
 */

import type { Scale } from "./format";

export type SourceKind =
  | { kind: "socrata"; domain: string; dataset: string; dateField: string; where?: string }
  | { kind: "typeshi_rows"; rule: import("./tockRows").TockRowRule; historyBefore: string }
  /**
   * $MODBOT (src/lib/indices/dsa.ts): the average platform's share of a day's decisions made fully by machines, from the
   * European Commission's DSA Transparency Database. from: the first day of the average; the total and each platform's
   * own counts go back to September 25 2023. Days before historyBefore, and a day repaired after a later one was on file, are loaded as history.
   */
  | { kind: "dsa_day"; from: string; historyBefore: string }
  | { kind: "hf_trending"; limit: number }
  /** $TRENCHES and $YESNO, retired Dec 27 2026 with their readers. The kinds stay because RETIRED_INDICES carries them and their hashed rules name them. */
  | { kind: "defillama_fees"; slugs: string[] }
  | { kind: "defillama_volume"; slugs: string[] }
  | { kind: "dol_claims" }
  /**
   * Successful transactions on a Solana account, counted per UTC day from the chain over the public JSON RPC, read
   * forward from a stored cursor (chain_cursors). `graduations` is a second account counted the same way into the
   * companion series.
   */
  | { kind: "solana_sigs"; account: string; graduations?: string }
  /**
   * Settled x402 agent payments on Base: $GIGS (paid calls) and $WAGE (the payer-balanced median price of a paid
   * call). Retired Nov 12 2026 and their reader removed Nov 18 2026 (the branch claude/archive-machines-dogez-2026-11-18
   * has it); the kind stays because RETIRED_INDICES carries it and their hashed rules name it. No live index reads it.
   */
  | { kind: "base_x402"; series: "gigs" | "wage" }
  /**
   * One series from the Bureau of Labor Statistics public API v1. All BLS indexes are read in one POST
   * (src/lib/indices/bls.ts). change_x1000: the month's difference in a level published in thousands, times 1,000.
   * level: the published figure at one decimal. pct_mom_1dp: the percent change from the previous month's published index.
   * release: the news release that carries the series (blsSchedule.ts): the Employment Situation or the Consumer Price Index.
   */
  | { kind: "bls"; series: string; transform: "change_x1000" | "level" | "pct_mom_1dp"; release: "empsit" | "cpi" }
  /**
   * The human indexes (src/lib/indices/human.ts), one reader each.
   * crux_top: sites of one kind among Chrome's `top` most visited origins, from the monthly Chrome UX Report list.
   * ny_sports: New York mobile sports wagering handle by week, from the Gaming Commission's workbook.
   * cfpb_weekly: complaints on one product filed with the CFPB, by Sunday to Saturday week; with `companies`, the
   * complaints against those companies whatever the product (Dec 7 2026, $LATER); with `products`, any of several
   * products, each "Product" or "Product•Sub-product" as the API reads them (Dec 16 2026, $SHARK).
   * cfpb_monthly: complaints on one product and issue filed with the CFPB, by calendar month, a month `lagDays` after it
   * ends (Dec 16 2026, $SCAMMED).
   * nics: FBI firearm background checks by month, from the FBI's PDF table.
   * tx_bars: Texas mixed beverage gross receipts by month. cdc_overdose: CDC provisional overdose deaths, 12 months
   * ending. cdc_mental_health: mental health emergency visits per 100,000 visits. nyc_shelter: New York City's
   * nightly shelter census. census_lonely: adults who feel lonely always or usually, per survey cycle.
   */
  | { kind: "crux_top"; list: "adult" | "companion" | "dotai"; scope: "global"; top: 1000 | 10000 }
  | { kind: "ny_sports" }
  | { kind: "cfpb_weekly"; product: string; companies?: undefined; products?: undefined }
  | { kind: "cfpb_weekly"; product?: undefined; companies: readonly string[]; products?: undefined }
  | { kind: "cfpb_weekly"; product?: undefined; companies?: undefined; products: readonly string[] }
  | { kind: "cfpb_monthly"; product: string; issue: string; from: string; lagDays: number }
  | { kind: "nics" }
  | { kind: "tx_bars" }
  | { kind: "cdc_overdose" }
  | { kind: "cdc_mental_health" }
  | { kind: "nyc_shelter" }
  | { kind: "census_lonely" }
  | { kind: "tor_onions" }
  | { kind: "hibp" }
  | { kind: "cisa_kev" }
  | { kind: "sg_coe"; category: string }
  | { kind: "statcan_vector"; vector: number; from: string }
  | { kind: "ny_snap"; from: string }
  | { kind: "socrata_wide"; domain: string; dataset: string; dateField: string; where: string; columns: string[]; from: string }
  | { kind: "nsidc_extent" }
  | { kind: "jpl_neo_first_obs"; from: string; lagDays: number }
  | { kind: "jpl_close_approaches"; from: string; lagDays: number; distAu: number }
  | { kind: "usgs_quake_months"; from: string; lagDays: number; minMagnitude: number; backfillMonths?: number }
  /**
   * Any API that answers how many records it holds between two dates (countMonths.ts, Dec 25 2026): the question, where
   * the total sits and how fast it may be asked are all here, so a new source is an entry and no code.
   */
  | ({ kind: "count_months" } & import("./countMonths").CountMonths)
  | { kind: "noaa_co2_monthly"; from: string }
  | { kind: "gfz_kp_storms"; from: string }
  /** $REENTRY: objects in Jonathan McDowell's space catalog whose orbit decayed, by month of descent (space.ts). */
  | { kind: "gcat_reentries"; from: string; lagDays: number }
  | { kind: "socrata_months"; sources: { domain: string; dataset: string; dateField: string; where: string; sum?: string; rows?: number; everyDay?: { key: string; values: string[] }; updated?: true; zeroMonths?: string[]; emptyIsZero?: true; monthly?: true; except?: { where: string; before: string }; distinct?: string; record?: RowRecord }[]; from?: string; lagDays: number; backfillMonths?: number; recheck?: { from: string; before: string }; /** Each month is the total of this many months, ending with it (IndexDef.yearTotal). */ months?: 12 }
  /**
   * The eighth batch (federal.ts), two numbers Kalshi lists weekly markets on. tsa_checkpoint: TSA's daily
   * checkpoint numbers, averaged Monday to Sunday. fr_executive_orders: numbered executive orders by signing date,
   * Sunday to Saturday, a week printed `settleDays` after it ends.
   */
  | { kind: "tsa_checkpoint"; from: string }
  | { kind: "fr_executive_orders"; from: string; settleDays: number }
  /** The energy family (energy.ts, Dec 7 2026). eia_grid_weekly: the Lower 48's daily electricity demand, a week's average. */
  | { kind: "eia_grid_weekly"; from: string }
  /** Fuel prices (fuel.ts, Dec 29 2026). EIA's average price of regular gasoline each Monday, and the French ministry's of SP95-E10 petrol each Friday. */
  | { kind: "eia_gasoline_weekly"; from: string }
  | { kind: "dgec_petrol_weekly"; from: string }
  | { kind: "mase_petrol_weekly"; from: string }
  /** Government money (spending.ts, Dec 7 2026). usaspending_defense: the Defense Department's contract obligations per month. */
  | { kind: "usaspending_defense"; from: string; lagDays: number }
  /** The industry family (industry.ts, Dec 7 2026). cpsc_recalls: recalls the CPSC announced, per month of the recall date. */
  | { kind: "cpsc_recalls"; from: string; lagDays: number }
  /** The health family (health.ts, Dec 7 2026). fda_clearances: openFDA's 510(k) and De Novo decisions per month. */
  | { kind: "fda_clearances"; from: string }
  /**
   * The startups family (startups.ts, Dec 7 2026). edgar_form_d: new Form D notices by Date Filed, Sunday to Saturday,
   * from EDGAR's quarterly form index. census_bfs_weekly: business applications, all of them, by the Census Bureau's
   * Sunday to Saturday week.
   */
  | { kind: "edgar_form_d"; from: string }
  | { kind: "census_bfs_weekly"; from: string }
  /**
   * The ninth batch (edgar.ts), filings with the SEC read through EDGAR full-text search. edgar_8k_item: 8-Ks filed
   * Sunday to Saturday that tag `item`. edgar_text: filings whose text matches a fixed phrase rule. A week prints
   * once `settleDays` whole UTC days have passed after its Saturday (settle 1: the Monday, as edgarWeeks computes it).
   */
  | { kind: "edgar_8k_item"; item: string; from: string; settleDays: number }
  | ({ kind: "edgar_text"; from: string; settleDays: number } & EdgarTextRule)
  /**
   * The power batch (power.ts), Dec 7 2026. dam_hubs: the day-ahead price at ERCOT's `ercot` hubs and CAISO's `caiso`
   * node, each hub's mean of its hourly prices, then the simple mean of the hubs. ercot_gis_queue: the median days that
   * large generation projects still waiting in ERCOT's monthly interconnection report have waited, months from `from`.
   */
  | { kind: "dam_hubs"; ercot: string[]; caiso: string }
  | { kind: "ercot_gis_queue"; from: string }
  /**
   * The tenth batch (compute.ts): the posted on demand list price of one NVIDIA H100 GPU for one hour, the median of
   * the sellers read on the day (three core sellers, a fourth only to make three), keyed by the UTC day of the read.
   */
  | { kind: "h100_list" }
  /**
   * The world batch (world.ts, Dec 14 2026). fiscal_month: a US Treasury Fiscal Data series of one statement record a
   * month. ecb_month: one monthly series key on the ECB Data
   * Portal. cso_month: one series of a CSO Ireland PxStat cube, every dimension but the month fixed by code.
   */
  | ({ kind: "fiscal_month" } & import("./world").FiscalMonth)
  | { kind: "ecb_month"; flow: string; key: string; from: string }
  | { kind: "cso_month"; table: string; fixed: Record<string, string>; scale?: number; decimals: number; from: string }
  /** The second world batch (Dec 14 2026): Statistics Norway PxWeb v2, one ONS time series, INDEC's CPI file. */
  | { kind: "ssb_month"; table: string; fixed: Record<string, string>; scale?: number; decimals: number; from: string }
  | { kind: "ons_month"; path: string; cdid: string; decimals: number; from: string }
  | { kind: "indec_cpi"; code: string; region: string; decimals: number; from: string }
  /**
   * The strange numbers batch (strange.ts, Dec 24 2026), one reader each. sg_pawn: pledges received at Singapore's
   * pawnshops. lichess_games: rated standard games in each Lichess export. usno_lod: the month's mean length of day past
   * 24 hours. elexon_morning: the median weekday minute Britain's electricity demand is halfway up its morning climb, a
   * month `lagDays` after it ends. swpc_sunspots: NOAA's own monthly mean sunspot number.
   */
  | { kind: "sg_pawn"; from: string }
  | { kind: "lichess_games"; from: string; lagDays: number }
  | { kind: "usno_lod"; from: string }
  | { kind: "elexon_morning"; from: string; lagDays: number }
  | { kind: "swpc_sunspots"; from: string; lagDays: number }
  /**
   * The second strange numbers batch (traces.ts, Dec 24 2026), one reader each. energinet_tech: average megawatts
   * used by Denmark's telecom and IT companies. my_pledges: organ donor pledges in Malaysia. jp_bears: bear sightings in Japan, from a PDF. zurich_passes: passes at
   * one counter on Zurich's Bahnhofstrasse.
   */
  | { kind: "energinet_tech"; from: string; lagDays: number }
  | { kind: "my_pledges"; from: string; lagDays: number }
  | { kind: "jp_bears"; from: string }
  | { kind: "zurich_passes"; from: string; lagDays: number }
  /**
   * The third strange numbers batch (oddities.ts, Dec 24 2026), one reader each. gift_months: gifts to reduce the US
   * public debt. lfb_animals: animal call-outs of the London Fire
   * Brigade, from a workbook. neso_frequency: seconds Britain's grid frequency was out of range.
   */
  | { kind: "gift_months"; from: string }
  | { kind: "lfb_animals"; from: string }
  | { kind: "neso_frequency"; from: string }
  /** Two ledgers (ledgers.ts, Dec 25 2026). qld_pokies: money lost on slot machines in Queensland. inah_zone: visitors to one site in Mexico, by its key. */
  | { kind: "qld_pokies"; from: string }
  | { kind: "inah_zone"; key: string; from: string }
  /** Blood donations at Malaysia's 22 main sites (ledgers.ts). */
  | { kind: "my_blood"; from: string; lagDays: number }
  /**
   * The senses (senses.ts, Dec 25 2026): a count Tickerz makes in its public repository, tickerz-open, from something
   * that is not a number: a satellite's files, a seismometer, cameras, a microphone. One CSV with one line a day, or one a month dated its first day.
   */
  | { kind: "senses_day"; file: "bolt" | "hum" | "london" | "snow" | "whale-months" | "rover-months" | "meteors" | "hormuz-months" | "flares-months"; column: string; /** Days after a period ends before the job writes its line, where the source needs them. */ settleDays?: number }
  /**
   * The stablecoin FX batch (fx.ts): a stablecoin FX fix, local currency per US dollar for a UTC day, counted by Tickerz from
   * the Swap events of the listed public pools. `decimals` is the rounding of the printed number.
   */
  | ({ kind: "evm_fx_fix"; decimals: number } & FxRule);

/**
 * What keeps a thing from counting twice in an index that counts a source's rows. `id` is the source's own column (or
 * columns together) that names each record once: a read where one repeats is refused, unless the index's own text counts
 * different ids. `repeats` says in a sentence why repeats are counted all the same. `why` says why a row is the thing
 * counted, where no id is read. integrity.ts recordGap names an index that declares none, and rowRecords.test.ts fails on it.
 */
export type RowRecord = { id: string | readonly string[]; repeats?: string } | { why: string };

export type FxChain = "celo" | "polygon";
/** One pool a stablecoin FX fix reads (fx.ts). `usd` is which token, 0 or 1, is the dollar stablecoin. */
export type FxPool = { chain: FxChain; address: string; pair: string; usd: 0 | 1; decimals0: number; decimals1: number };
/** A stablecoin FX fix's rule (fx.ts says exactly how it is applied). */
export type FxRule = { currency: string; from: string; pools: readonly FxPool[]; minUsd: number; minSwaps: number };

/** A phrase rule over EDGAR full-text search (edgar.ts textQueries and countText say exactly how it is applied). */
export type EdgarTextRule = {
  forms: string[];
  /** Phrases a document must contain, one query each; a filing matched by any of them counts. Empty: no such phrase. */
  anchors: string[];
  /** A document must contain at least one of these. */
  any: string[];
  /** A document containing any of these is left out. */
  none: string[];
  /** Only documents of these types count: "8-K" or "EX-99", which takes "EX-99.1" too. Empty: every document. */
  docTypes: string[];
  /** Filers with any of these SIC codes are left out. */
  excludeSic: string[];
  /** Count distinct companies (the primary filer's CIK) or distinct filings. */
  per: "company" | "filing";
};

/**
 * How far a venue can lean on an index, in the founder's words, for the Resolution section and the API.
 * candidate: could settle a listed contract once the open item in why is cleared. reference: a public series a venue
 * can read itself; Tickerz adds the score and the record. display: for reading only; the inputs are cheap to move.
 */
export type SettlementGrade = "candidate" | "reference" | "display";

export type Settlement = {
  grade: SettlementGrade;
  /** Why this grade, in one or two plain sentences. */
  why: string;
  /** The cost to move one day's reading, in plain words. */
  manipulation: string;
  /** What happens when the source is late (the period stays open) or never lands (void). */
  fallback: string;
  /** The unit and the rounding. */
  precision: string;
  /** The rulebook the words belong to. */
  version: string;
};

export const RULEBOOK_VERSION = "Rulebook v0.2, 2026-10-04";
/** $WAGE's own dated rule change on top of the rulebook (issue #693). Keep the date equal to WAGE_RULE_V2_FROM in machines.ts. */
/**
 * $YESNO's rule from the Oct 6 2026 print: a day waits until both venues have the day after it. DefiLlama served
 * Polymarket's newest day while it was still filling in, so the numbers first published for Oct 2 and Oct 3 came out 14
 * and 18 percent low and were revised up the next day. Made before signed rules had versions, and signed as version 1.
 */
export const YESNO_RULE_VERSION = `${RULEBOOK_VERSION}, $YESNO rule v2 from 2026-10-06`;
export const WAGE_RULE_VERSION = `${RULEBOOK_VERSION}, $WAGE rule v2 from 2026-10-05`;

/**
 * The ninth batch's shared rule (edgar.ts). Version 1 from Dec 7 2026: a change to a phrase list, a form, the week or
 * the settle day is a new version, never an edit of this one.
 */
export const EDGAR_RULE_VERSION = `${RULEBOOK_VERSION}, EDGAR rule v1 from 2026-12-07`;
const EDGAR_FROM = "2025-01-05";
const EDGAR_SETTLE_DAYS = 1;
const EDGAR_WINDOW = 1100;
const EDGAR_CADENCE = "Weekly. EDGAR posts filings as they are accepted; a week prints the Monday after it ends.";
const EDGAR_SOURCE = {
  name: "US Securities and Exchange Commission, EDGAR full-text search",
  url: "https://www.sec.gov/edgar/search/",
  terms: "US government work. The SEC's site policy: information presented on sec.gov is considered public information and may be copied or further distributed without the SEC's permission. Read within the SEC's fair access limit of 10 requests a second, with a declared User-Agent.",
  termsUrl: "https://www.sec.gov/about/privacy-information",
  attribution: "Source: US Securities and Exchange Commission, EDGAR.",
};
const EDGAR_FALLBACK = "A week prints the Monday after it ends, once EDGAR full-text search returns every page of it exactly once; a week whose pages do not all come back stays open and is read again on the next run. A filing EDGAR indexes late raises the week, and the record keeps the revision beside the number as it was published. A week that can never be read is void.";
const EDGAR_ITEM_SETTLEMENT: Settlement = {
  grade: "reference",
  why: "",
  manipulation: "Not practical. A company would have to file a report with the SEC that it is legally bound to be true; one filing moves the count by one.",
  fallback: EDGAR_FALLBACK,
  precision: "Whole filings, each accession number once, by EDGAR filing date, Sunday to Saturday.",
  version: EDGAR_RULE_VERSION,
};
/** $QFEAR: one of these anywhere in a 10-Q or 10-K. */
export const QFEAR_PHRASES = ["quantum computing", "quantum computer", "quantum computers"];
/** $AIFIRED: one of these beside "artificial intelligence" or "AI" in the same document. */
export const AIFIRED_LAYOFF_PHRASES = ["layoff", "layoffs", "laid off", "lay off", "reduction in force", "reductions in force", "workforce reduction", "workforce reductions", "reduction in workforce", "reduction of workforce", "reduction in our workforce", "reduction of our workforce", "reduction in its workforce", "reduction of its workforce", "headcount reduction", "headcount reductions", "job cuts"];
/** $GOINGCONCERN: "going concern" and one of these. */
export const GOINGCONCERN_DOUBT_PHRASES = ["conditions raise substantial doubt", "factors raise substantial doubt", "matters raise substantial doubt", "circumstances raise substantial doubt", "uncertainties raise substantial doubt", "raises substantial doubt", "substantial doubt exists", "there is substantial doubt", "plans in regard to these matters"];
/** $GOINGCONCERN: none of these, which say the doubt was alleviated or is absent. */
export const GOINGCONCERN_NOT_PHRASES = ["has been alleviated", "have been alleviated", "was alleviated", "were alleviated", "alleviated the substantial doubt", "alleviated substantial doubt", "no longer exists", "no substantial doubt", "not raise substantial doubt", "no longer raise substantial doubt", "substantial doubt does not exist", "substantial doubt did not exist"];

/**
 * The stablecoin FX batch's shared rule (fx.ts): version 1 from Dec 7 2026, version 2 from Dec 26 2026, which leaves
 * out a pool whose price broke during the day. A change to a pool list, a floor, the outlier gap or the swing is a new
 * version, never an edit of this one; the words of version 1 are in oracle/rules.ts RULE_CORRECTIONS.
 */
export const FX_RULE_VERSION = `${RULEBOOK_VERSION}, stablecoin FX rule v2 from 2026-12-26`;
/** $NAIRA reads one pool: no other public pool trades cNGN against a dollar stablecoin in size (checked Dec 7 2026). */
export const NAIRA_POOLS: readonly FxPool[] = [
  // Celo, Uniswap v3, 0.01% fee. token0 USDT (6 decimals), token1 cNGN (6).
  { chain: "celo", address: "0x6519d56Eb0A69FC0338657784c783B169b8f7d32", pair: "cNGN / USDT on Celo", usd: 0, decimals0: 6, decimals1: 6 },
];
/** $REAIS reads three pools of two issuers' real tokens (BRLA and BRZ). */
export const REAIS_POOLS: readonly FxPool[] = [
  // Polygon, Uniswap v3, 0.05% fee. token0 USDC (6), token1 BRLA (18).
  { chain: "polygon", address: "0x0E7754127dEDd4097be750825Dbb4669bc32c956", pair: "BRLA / USDC on Polygon", usd: 0, decimals0: 6, decimals1: 18 },
  // Polygon, Uniswap v3, 0.05% fee. token0 BRZ (18), token1 USDT0 (6).
  { chain: "polygon", address: "0x4Af62a93775C093Af3e32949EF23C9a323d20817", pair: "BRZ / USDT0 on Polygon", usd: 1, decimals0: 18, decimals1: 6 },
  // Celo, Uniswap v3. token0 USDT (6), token1 BRLA (18).
  { chain: "celo", address: "0x14E577e42d45Fd2200A9B0e31D87Fe826467111a", pair: "BRLA / USDT on Celo", usd: 0, decimals0: 6, decimals1: 18 },
];
const FX_FROM = "2026-11-01";
const FX_SOURCE_TERMS = "Public chain data read by Tickerz over public JSON RPC (Celo's Forno and PublicNode). No exchange's market data and no vendor dataset. The fix is Tickerz's own and is licensed by Tickerz.";
const FX_FALLBACK = "A day prints once the chain is half an hour past its end, read once and never revised: chain data does not change. A day whose pools trade less than the floor has no fix and is never filled in. If the chain cannot be read, the day stays open and is read on a later run; a day that can never be read is void.";
const FX_CADENCE = "Daily, from the chain. A UTC day prints within hours of its end.";

/**
 * A complete $GIGS or $WAGE day is marked thin when sampled payers are under this share of the
 * median of the earlier complete days, at most THIN_LOOKBACK_DAYS of them. Fewer than
 * THIN_MIN_HISTORY earlier days is not marked. The level stays. The share is fixed before the
 * days it marks. Evidence: docs/GIGS Thin Day Rule 2026-10-04.md.
 */
export const THIN_PRIOR_SHARE = 0.7;
export const THIN_LOOKBACK_DAYS = 28;
export const THIN_MIN_HISTORY = 14;

const THIN_PRECISION = `A day is marked thin when sampled paying wallets are under ${Math.round(THIN_PRIOR_SHARE * 100)}% of the median of the ${THIN_LOOKBACK_DAYS} complete days before it, once ${THIN_MIN_HISTORY} earlier days are on file, and the level still prints.`;

export type IndexDef = {
  /** Without the $. Upper case. The key in index_levels, unless `store` names another. */
  ticker: string;
  /**
   * The key this index's rows are stored and sealed under, when the ticker was used before by a retired index whose
   * rows are still on the record. $GOON and $TILT were Wikipedia page view counts until October 1 2026; their new
   * readings live under GOON.CRUX and TILT.NY, so the old rows are never read as history or as a first print of
   * the new index. Everything outside the store (pages, the API, the Arena) uses the ticker.
   */
  store?: string;
  /**
   * The first day this definition applies, set with `store`. Anything stored before it under this ticker (a frozen
   * Close row, an Arena question) belongs to the retired index and is never shown as this one.
   */
  since?: string;
  /**
   * A human index: what people do that nobody files under finance. These lead the board and the homepage list
   * (founder, November 11 2026: "this was always the main thing").
   */
  lead?: true;
  /** One or two dry sentences on why the number is on the board, for its page. No numbers: those come from the record. */
  why?: string;
  /** The weekday a weekly index's week ends on, 0 Sunday to 6 Saturday, when it is not Saturday. */
  weekEnds?: number;
  /** A weekly number that is one day's, the day it is named by ($GALLON's Monday): the six days before it are the last number's. */
  oneDay?: true;
  /**
   * Exclude from the daily Close: a series with irregular source dates, or a second count from a file the Close already
   * carries a row for ($LATER, Dec 16 2026: $BROKE is the CFPB complaint file's row).
   */
  close?: false;
  /** Each month's number covers three months and is dated to the middle one, as the ONS dates its unemployment rate. */
  threeMonths?: true;
  /** The URL segment: /x/{slug}. */
  slug: string;
  name: string;
  /** One line: what the number counts. Plain, no adjectives. */
  counts: string;
  /**
   * The level is a price or a rate (dollars a GPU hour, naira per dollar), not a count of things in the period, so the
   * Close gives it no per-hour rate.
   */
  price?: true;
  /**
   * The named parts of a composite, in the order the source is read, for the fact grid. Set only where the counts
   * line does not already name them: a reader, or a venue writing a rulebook, must be able to see what is added up.
   */
  constituents?: string[];
  /** The unit after the number, singular and plural. */
  unit: [string, string];
  format: "count" | "usd" | "percent";
  /** Decimals a count is shown and stored to, when it is not whole: $PPM, parts per million to two places. A dollar level under $1,000 sets it to show cents: $H100. */
  decimals?: number;
  source: {
    name: string;
    /** The page a reader can check. */
    url: string;
    /** License or terms, as short as the source allows. */
    terms: string;
    /** The terms page, when the terms line names one. */
    termsUrl?: string;
    /** Text a source requires beside its data, verbatim, or the notice its terms ask for. */
    attribution?: string;
    /**
     * Set when the source's terms license display to people on tickerz.com but not passing the data on. The API
     * then serves the score without the levels, and says why in these words. No index uses it now.
     */
    withheld?: string;
  };
  fetch: SourceKind;
  /** How the source publishes, in words, for the source line. */
  cadence: string;
  /**
   * Days per period. 1: one row per UTC day (or the city's own date). 7: one row per week, keyed by the Saturday
   * the week ends on, the way the Department of Labor reports claims. "month": one row per calendar month, keyed
   * by the first of that month, YYYY-MM-01.
   */
  step: 1 | 7 | "month";
  /**
   * Baseline the score reads against. daily: the prior 30 days, 14 minimum (the Terminal's rule).
   * weekday: the same weekday in the prior 8 weeks, 5 minimum, for series with a weekly shape (a Saturday is
   * compared with Saturdays), the way stocks are scored against the same point in the session.
   * weekly: the prior 26 weeks, 14 minimum, for a series of one number per week.
   * monthly: the prior 24 months, 12 minimum, for a series of one number per month.
   */
  baseline: "daily" | "weekday" | "weekly" | "monthly";
  /**
   * The newest dates in the source that are still filling in and are left out. Chicago's newest two dates are
   * partial (records land over about a week), NYC 311's newest date is partial, DefiLlama returns complete days.
   */
  trailingPartial: number;
  /**
   * A publisher that adds rows to past days for weeks. days: how long after a day its rises are written and reported
   * instead of held (integrity.ts, guardIntegrity); a fall, a rise on an older day and a rise past the largest count
   * on file are still held. id: the column that names each record once. A read where any repeats is refused, so rows
   * loaded twice are never counted as late ones.
   */
  lateRows?: { days: number; id: string };
  /** Its record, for an index that counts rows (RowRecord). A Socrata month count declares one on each source, and lateRows.id is one. */
  record?: RowRecord;
  /**
   * Live sources are read every hour and keep one row per UTC day: the highest reading of the day. The current
   * day is shown as "so far today" and scored only once the day is over. A chain count (solana_sigs) is a running
   * count that only rises, so its highest reading is the count so far.
   */
  live: boolean;
  /** The level is the day-over-day difference of the reading, not the reading itself. No index uses it now. */
  diff?: boolean;
  /**
   * Set where the level is itself a rate or a change: a percent, or a month's gain that can be a loss. A percent
   * change of such a number misleads (0.1 to 0.4 percent would read "up 300%", and -10,000 to 133,000 jobs "down
   * 1,430%"), so none is shown, and the move the score reads is the difference from the period before, in the
   * index's own unit. The four Bureau of Labor Statistics indexes set it.
   */
  moves?: "difference";
  /**
   * The smallest spread the score reads its baseline with, in the index's own unit, for a series that sits near nothing
   * for months. Only with moves: "difference", where the level and the move share that unit.
   */
  minSpread?: number;
  /** What the level's zero means, where a percent of the level says nothing true (format.ts Scale): a clock time, or a level that goes below zero. */
  scale?: Scale;
  /** The largest revision printed without a check, in the index's own unit, where a share of the level is the wrong bar (integrity.ts, revisionFlag). */
  reviseHold?: number;
  /**
   * A monthly index with a strong season (fireworks in July, potholes in March): its score compares a month with
   * what that calendar month usually is, from its own earlier history, so a normal July is not called unusual every
   * year. Set where the Nov 13 2026 study found a season at p < 1e-4 and a swing of 30% or more (tickerz-kit
   * Research/index-stats-2026-11-13). The number printed is never changed, only the score beside it.
   */
  seasonal?: true;
  /**
   * Each month is the count of the 12 months ending with it (Dec 26 2026), for a count that is zero for half the year:
   * requests to clear dibs come only with snow. A month of its own would be 0 in July and unusual every January. A total
   * of 12 months has every season in it once, and from spring to fall it is last winter's count. Two totals side by side
   * share 11 months, so one is only ever compared with the same month of earlier years, which shares none: its change,
   * its score (scoring.ts) and, with `seasonal`, its usual. Its fetch says `months: 12`.
   */
  yearTotal?: true;
  /** Read at most once in this many hours (a large file that changes weekly). */
  everyHours?: number;
  /** Rows to have on file before `everyHours` applies: a source read one period a run is read hourly until then. */
  fillTo?: number;
  /** Days of history read on each run. The first run is the backfill. */
  window: number;
  /**
   * Hold back, and report, any new or revised period above this multiple of the trailing median (the same weekday
   * on a weekday baseline). For a series where a doubling means a bad file, not a busy day. No index sets it now;
   * a fees or claims file may need it later.
   */
  guard?: number;
  /**
   * How far past every number on file a new one may go before it is held for review, as a multiple either way
   * (integrity.ts farFlag). Absent: FAR_TIMES. Set lower for an exchange rate, where half as much again in a day is news.
   */
  farTimes?: number;
  /** Counts harm to people: violent crime, or deaths. Published, never called. */
  harm?: true;
  /**
   * Calls are taken on a period that has not started when calls close (predict.ts). A daily index: every day, on
   * tomorrow, closing at 00:00 UTC. A weekly index: every week, on the week after this one, closing at 00:00 UTC on
   * the Sunday it begins. No part of the period called is public while calls are open, whatever the source: a live
   * source's reading of the day only goes up, and the claims file lands about ten days after each week. A daily source
   * that lands days late is SEE and listed names only. A count of harm to people is never called.
   */
  predict: { on: true } | { on: false; why: string };
  /**
   * A source that needs a key: the environment variable that holds it, named only (TICKERZ.md section 6). Where it is
   * unset the run does not ask the source and says so (report.read: "source_key_not_set"), never an error, and the
   * reader never falls back to a shared demo key. pending: the key is not set in production yet, so the index stays
   * out of the Close (close.ts, inClose) and takes no calls until the PR that follows the key removes it and turns
   * predict on. No index needs one since Dec 14 2026; $GRID waited on EIA_API_KEY from Dec 8 to Dec 14.
   */
  sourceKey?: { env: string; pending?: true };
  /**
   * Listed stocks and tokens in the same business. Linked when they are on the Terminal, plain text otherwise. No
   * link between an index and these prices has been measured.
   */
  linked: string[];
  /**
   * A second series stored beside the level under its own key in index_levels (not an index of its own: not scored,
   * never called), printed as one line under the level and sealed with it.
   */
  companion?: { ticker: string; label: string; /** Set when it is a count and the level is not. */ format?: "count" };
  /** The page a venue can paste into a rulebook: grade, cost to move, fallback, precision (Resolution on /x/{slug}). */
  settlement: Settlement;
};

const CRUX_SOURCE = {
  url: "https://developer.chrome.com/docs/crux/methodology",
  terms: "Chrome UX Report data is licensed by Google under Creative Commons Attribution 4.0. Tickerz reads the public copy of Google's table at github.com/zakird/crux-top-lists and counts with its own published list (version 1).",
  termsUrl: "https://developer.chrome.com/docs/crux/methodology",
  attribution: "Contains data from the Chrome UX Report by Google, licensed under CC BY 4.0.",
};
/** The City of Chicago's data terms ask every derivative use to carry this notice. */
export const CHICAGO_DISCLAIMER =
  "This site provides applications using data that has been modified for use from its original source, www.cityofchicago.org, the official website of the City of Chicago. The City of Chicago makes no claims as to the content, accuracy, timeliness, or completeness of any of the data provided at this site. The data provided at this site is subject to change at any time. It is understood that the data provided at this site is being used at one's own risk.";

const MONTHLY_CALLS_OFF = { on: false as const, why: "Calls open when the Arena takes monthly rounds." };


const MACHINE_SOURCE = {
  name: "Base mainnet, USDC signed transfers settled by x402 facilitators",
  url: "https://www.x402.org/",
  terms: "Public chain data read by Tickerz over Base's public JSON RPC. No vendor dataset. The facilitator list is from Merit-Systems/x402scan (MIT License). The count is Tickerz's own and is licensed by Tickerz.",
};

const MACHINE_METHOD =
  "Every USDC signed transfer (EIP-3009) on Base is counted from the chain; one transaction in sixteen, chosen by the low byte of keccak256(tx hash, block hash), is read in full. A payment counts when one of the 128 x402 facilitator wallets on the list settled it. A payer paying itself is left out.";

/** SEC filings share the weekly reader and appear together in the Filings family. */
const EDGAR_INDICES: IndexDef[] = [
  // Ordered by the evidence of interest found on Dec 7 2026 (the ninth batch in the source contracts).
  {
    ticker: "QFEAR",
    slug: "qfear",
    lead: true,
    name: "Companies mentioning quantum computing",
    counts: `Companies whose quarterly report (10-Q) or annual report (10-K) filed with the SEC in the week, Sunday to Saturday, contains the phrase quantum computing, quantum computer or quantum computers anywhere in the report or its exhibits, ignoring case, as EDGAR full-text search finds it. Each company counts once a week; amended reports do not count. A mention is not a warning: companies that build quantum computers count the same as banks and bitcoin funds naming it as a risk. Reports cluster in earnings season, so a week reads against the same week a year earlier. Counted from January 2025.`,
    why: "Banks and bitcoin funds now name quantum computing as a risk to the encryption they rely on, and the reports they file say how far that worry has spread.",
    unit: ["company", "companies"],
    format: "count",
    source: EDGAR_SOURCE,
    fetch: { kind: "edgar_text", from: EDGAR_FROM, settleDays: EDGAR_SETTLE_DAYS, forms: ["10-K", "10-Q"], anchors: [], any: QFEAR_PHRASES, none: [], docTypes: [], excludeSic: [], per: "company" },
    cadence: EDGAR_CADENCE,
    step: 7,
    baseline: "weekly",
    record: { id: "ciks" },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: EDGAR_WINDOW,
    predict: { on: true },
    linked: ["IONQ", "RGTI", "QBTS", "IBM"],
    settlement: {
      grade: "display",
      why: "A count of reports whose words match a fixed phrase rule, read from the SEC's own search index. Anyone can run the same search, but the search index, not a field the company sets, decides what matches. Shown, not settled on.",
      manipulation: "Cheap: a company can add the phrase to its next report. One report moves the count by one.",
      fallback: EDGAR_FALLBACK,
      precision: "Whole companies, each primary filer's SEC number (CIK) once a week, by EDGAR filing date, Sunday to Saturday.",
      version: EDGAR_RULE_VERSION,
    },
  },
  {
    ticker: "AIFIRED",
    slug: "aifired",
    lead: true,
    name: "8-Ks that mention AI and layoffs together",
    counts: `Current reports (8-K) filed with the SEC in the week, Sunday to Saturday, whose main document or a press release exhibit (EX-99) mentions artificial intelligence or AI and also a layoff: layoff, laid off, lay off, reduction in force, workforce reduction, reduction in workforce, headcount reduction or job cuts, in the forms the rule lists, ignoring case. It counts filings that mention both in the same document. It does not say the AI caused the cut. Amended reports do not count; each filing counts once. Counted from January 2025.`,
    why: "The count shows how often companies discuss AI and job cuts in the same document. It cannot establish why a company cut jobs.",
    unit: ["filing", "filings"],
    format: "count",
    source: EDGAR_SOURCE,
    fetch: { kind: "edgar_text", from: EDGAR_FROM, settleDays: EDGAR_SETTLE_DAYS, forms: ["8-K"], anchors: ["artificial intelligence", "AI"], any: AIFIRED_LAYOFF_PHRASES, none: [], docTypes: ["8-K", "EX-99"], excludeSic: [], per: "filing" },
    cadence: EDGAR_CADENCE,
    step: 7,
    baseline: "weekly",
    record: { id: "adsh" },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: EDGAR_WINDOW,
    predict: { on: true },
    linked: [],
    settlement: {
      grade: "display",
      why: "A count of filings whose words match a fixed phrase rule, checked by hand on a random sample (the source contract has the result). A mention of both is not a cause, and a few hits use the words another way. Shown, not settled on.",
      manipulation: "Cheap: a company can put both words in a press release. One filing moves the count by one.",
      fallback: EDGAR_FALLBACK,
      precision: "Whole filings, each accession number once, by EDGAR filing date, Sunday to Saturday.",
      version: EDGAR_RULE_VERSION,
    },
  },
  {
    ticker: "RESTATED",
    slug: "restated",
    lead: true,
    name: "Filings warning against reliance on past results",
    counts: `Current reports (8-K) filed with the SEC in the week, Sunday to Saturday, that the company tags Item 4.02: a warning against relying on prior financial statements, an audit report or a completed interim review. Each filing counts once; amended reports (8-K/A) do not count. The item is the company's own tag, read from EDGAR. Counted from January 2025.`,
    why: "These warnings tell investors to check the earlier figures before relying on them.",
    unit: ["filing", "filings"],
    format: "count",
    moves: "difference",
    source: EDGAR_SOURCE,
    fetch: { kind: "edgar_8k_item", item: "4.02", from: EDGAR_FROM, settleDays: EDGAR_SETTLE_DAYS },
    cadence: EDGAR_CADENCE,
    step: 7,
    baseline: "weekly",
    record: { id: "adsh" },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: EDGAR_WINDOW,
    predict: { on: true },
    linked: [],
    settlement: { ...EDGAR_ITEM_SETTLEMENT, why: "The SEC records the item number on each filing. The count covers those tags, which can describe several stages of the same event. For reference only." },
  },
  {
    ticker: "CHAPTER11",
    slug: "chapter11",
    lead: true,
    name: "Bankruptcy or receivership filings",
    counts: `Current reports (8-K) filed with the SEC in the week, Sunday to Saturday, that the company tags Item 1.03, bankruptcy or receivership: a filing under Chapter 11 or Chapter 7, a receiver appointed, or a court acting on a plan, so one case can be reported more than once. Each filing counts once; amended reports (8-K/A) do not count. The item is the company's own tag, read from EDGAR. Counted from January 2025.`,
    why: "Item 1.03 lets readers follow bankruptcy and receivership reports, including updates on earlier cases.",
    unit: ["filing", "filings"],
    format: "count",
    moves: "difference",
    source: EDGAR_SOURCE,
    fetch: { kind: "edgar_8k_item", item: "1.03", from: EDGAR_FROM, settleDays: EDGAR_SETTLE_DAYS },
    cadence: EDGAR_CADENCE,
    step: 7,
    baseline: "weekly",
    record: { id: "adsh" },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: EDGAR_WINDOW,
    predict: { on: true },
    linked: [],
    settlement: { ...EDGAR_ITEM_SETTLEMENT, why: "The SEC records the item number on each filing. The count covers those tags, which can describe several stages of the same event. For reference only." },
  },
  {
    ticker: "DELIST",
    slug: "delist",
    lead: true,
    name: "Exchange listing notices filed",
    counts: `Current reports (8-K) filed with the SEC in the week, Sunday to Saturday, that the company tags Item 3.01: notice that it has failed a stock exchange's listing rule, has been told it will be delisted, or is moving or ending its listing. Each filing counts once; amended reports (8-K/A) do not count. The item is the company's own tag, read from EDGAR. Counted from January 2025.`,
    why: "Item 3.01 covers notices about listing deficiencies, transfers and delistings. A company can report a notice and stay listed.",
    unit: ["filing", "filings"],
    format: "count",
    source: EDGAR_SOURCE,
    fetch: { kind: "edgar_8k_item", item: "3.01", from: EDGAR_FROM, settleDays: EDGAR_SETTLE_DAYS },
    cadence: EDGAR_CADENCE,
    step: 7,
    baseline: "weekly",
    record: { id: "adsh" },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: EDGAR_WINDOW,
    predict: { on: true },
    linked: [],
    settlement: { ...EDGAR_ITEM_SETTLEMENT, why: "The SEC records the item number on each filing. The count covers those tags, which can describe several stages of the same event. For reference only." },
  },
  {
    ticker: "GOINGCONCERN",
    slug: "goingconcern",
    lead: true,
    name: "Companies mentioning going concern doubts",
    counts: `Companies whose quarterly report (10-Q) or annual report (10-K) filed with the SEC in the week, Sunday to Saturday, contains going concern and a statement of substantial doubt (conditions raise substantial doubt, raises substantial doubt, there is substantial doubt, plans in regard to these matters and the other forms the rule lists), and none of the phrases that say the doubt was alleviated or does not exist. Blank-check companies (SIC 6770) are left out: nearly all of them carry the doubt until they merge. Each company counts once a week; amended reports do not count. Counted from January 2025.`,
    why: "These phrases can flag doubts about a company’s ability to keep operating. A matching disclosure can also describe past risks.",
    unit: ["company", "companies"],
    format: "count",
    source: EDGAR_SOURCE,
    fetch: { kind: "edgar_text", from: EDGAR_FROM, settleDays: EDGAR_SETTLE_DAYS, forms: ["10-K", "10-Q"], anchors: ["going concern"], any: GOINGCONCERN_DOUBT_PHRASES, none: GOINGCONCERN_NOT_PHRASES, docTypes: [], excludeSic: ["6770"], per: "company" },
    cadence: EDGAR_CADENCE,
    step: 7,
    baseline: "weekly",
    record: { id: "ciks" },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: EDGAR_WINDOW,
    predict: { on: true },
    linked: [],
    settlement: {
      grade: "display",
      why: "A count of reports whose words match a fixed phrase rule, checked by hand on a random sample (the source contract has the result). A few hits state the doubt in a way the rule cannot read. Shown, not settled on.",
      manipulation: "Hard to move up: a company would have to tell the SEC it doubts its own survival. Easy to move down by rewording the doubt.",
      fallback: EDGAR_FALLBACK,
      precision: "Whole companies, each primary filer's SEC number (CIK) once a week, by EDGAR filing date, Sunday to Saturday.",
      version: EDGAR_RULE_VERSION,
    },
  },
];

export const INDICES: IndexDef[] = [
  // The human indexes lead (founder, November 11 2026). An index has to be true, sourced and plainly explained to be
  // shown. Whether a market may settle on it is the settlement label on each, never a reason to leave one out.
  {
    // The name is the founder's from September 2026. The first $GOON read Wikipedia page views and was removed on
    // October 1 2026; this one counts sites, and stores under its own key.
    ticker: "GOON",
    store: "GOON.CRUX",
    since: "2026-11-12",
    slug: "goon",
    lead: true,
    name: "Porn sites in the web's top 1,000",
    counts: "Porn sites among the 1,000 most visited websites in Chrome, worldwide, per month. Counted by Tickerz from Google's Chrome UX Report list with a published list of name patterns. A site is an origin, so pt.pornhub.com and www.pornhub.com are two. The patterns miss sites with clean names, so the count is a floor. Escort and dating sites are not counted.",
    why: "Everyone uses it and nobody counts it. Google publishes the list of the web's biggest sites every month. Tickerz counts how much of it is porn.",
    unit: ["site", "sites"],
    format: "count",
    source: { name: "Google, Chrome UX Report, the 1,000 most visited origins worldwide", ...CRUX_SOURCE },
    fetch: { kind: "crux_top", list: "adult", scope: "global", top: 1000 },
    cadence: "Monthly. Chrome publishes a month in the second week of the next.",
    step: "month",
    baseline: "monthly",
    record: { why: "Chrome's list has one row per origin, and this index counts origins." },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Counted by Tickerz from a public Google list with Tickerz's own name patterns. The patterns are a judgment, the list comes in rank buckets, and the file is read from a public copy of Google's table. Shown, not settled on.",
      manipulation: "Hard. Moving the count means putting another site among the 1,000 most visited in Chrome.",
      fallback: "Chrome publishes a month in the second week of the next. Until the file is up the month stays open. A month that never lands is void.",
      precision: "Whole sites (origins) in the top 1,000 bucket, counted with list version 1. A change to the list is a new version.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "LONELY",
    slug: "lonely",
    lead: true,
    name: "Lonely adults in the US",
    counts: "US adults who say they feel lonely always or usually, as the Census Bureau's Household Trends and Outlook Pulse Survey estimates it. One number per survey cycle that asks the question, keyed by the month the cycle was fielded. The March 2026 table reports always and usually apart and they are added here. The July 2026 table reports them together.",
    why: "Loneliness does not show up in a jobs report. The Census Bureau asks about it anyway. This is the answer.",
    unit: ["adult", "adults"],
    format: "count",
    source: {
      name: "US Census Bureau, Household Trends and Outlook Pulse Survey, Health Table 3a",
      url: "https://www.census.gov/programs-surveys/household-pulse-survey/data/tables.html",
      terms: "US government work, public domain. The Census Bureau marks the series experimental.",
    },
    fetch: { kind: "census_lonely" },
    cadence: "A few times a year. A table lands about seven weeks after the survey is fielded.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2200,
    predict: { on: false, why: "The survey asks every few months, on no fixed day. There is nothing to call yet." },
    linked: [],
    settlement: {
      grade: "reference",
      why: "A federal survey estimate anyone can read. The Census Bureau marks it experimental and changed the table between the two 2026 cycles, so the cycles may not compare cleanly.",
      manipulation: "Not practical. Moving a cycle means changing answers to a Census Bureau survey.",
      fallback: "A cycle stays open until its table is published, about seven weeks after it is fielded. A cycle that does not ask the question has no number. A cycle that is never published is void.",
      precision: "Whole adults, the survey's weighted estimate, as the table prints the Total row.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    // The first $TILT read Wikipedia page views of betting sites and was removed on October 1 2026. This one is
    // money bet, from the regulator's own file, and stores under its own key.
    ticker: "TILT",
    store: "TILT.NY",
    since: "2026-11-12",
    slug: "tilt",
    lead: true,
    name: "New York online sports betting",
    counts: "Dollars bet on mobile sportsbooks in New York State per week, as the licensed operators report handle to the New York State Gaming Commission. The week ends Sunday.",
    why: "The most honest weekly read on how much one state is willing to lose from the couch.",
    unit: ["dollar", "dollars"],
    format: "usd",
    source: {
      name: "New York State Gaming Commission, statewide mobile sports wagering weekly report",
      url: "https://gaming.ny.gov/revenue-reports",
      terms: "Figures reported to a state regulator. The Commission states no licence for the file. Tickerz prints its own number and links the file.",
    },
    fetch: { kind: "ny_sports" },
    cadence: "Weekly. The file lands about five days after the week ends.",
    step: 7,
    weekEnds: 0,
    baseline: "weekly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2200,
    predict: { on: true },
    linked: ["DKNG", "FLUT", "MGM", "CZR"],
    settlement: {
      grade: "candidate",
      why: "Handle is reported by licensed operators to the regulator and published every week. Not for settlement yet: the Commission states no licence for reuse of the file.",
      manipulation: "Expensive. Adding a dollar of handle means betting a dollar with a licensed sportsbook.",
      fallback: "The file lands about five days after the week ends. Until the week is in it, the week stays open. A week that never lands is void.",
      precision: "US dollars of handle, summed across operators as the Commission reports the week, to the cent.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "BROKE",
    slug: "broke",
    lead: true,
    name: "Debt collection complaints in the US",
    counts: "Complaints about debt collection that people file with the Consumer Financial Protection Bureau, per week. Counted by Tickerz from the Bureau's public complaint database by the day each complaint was received. The week runs Sunday to Saturday. A complaint is published once the company answers or after 15 days, so a week prints three weeks after it ends and can still rise.",
    why: "Nobody calls the government about a debt collector on a good week.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "Consumer Financial Protection Bureau, Consumer Complaint Database, product Debt collection",
      url: "https://www.consumerfinance.gov/data-research/consumer-complaints/",
      terms: "Public domain (CC0), as the database's own API states.",
    },
    fetch: { kind: "cfpb_weekly", product: "Debt collection" },
    cadence: "Weekly, three weeks late. The database updates daily.",
    step: 7,
    baseline: "weekly",
    // The newest three weeks are still filling in: complaints are published after the company answers, or 15 days.
    trailingPartial: 3,
    live: false,
    everyHours: 24,
    window: 700,
    predict: { on: false, why: "A week keeps filling in after it prints, so there is no clean number to call yet." },
    linked: ["ECPG", "PRAA"],
    settlement: {
      grade: "display",
      why: "Counted in full from a public domain database, but a week keeps rising as late complaints are published, and anyone can file a complaint. Shown, not settled on.",
      manipulation: "Cheap in small numbers: a complaint is a web form. Moving a week by much means filing them by the hundred, under a name, with a federal agency.",
      fallback: "A week prints three weeks after it ends. If the database says its data is stale, the week stays open. A week that cannot be read is void.",
      precision: "Whole complaints received Sunday to Saturday, product Debt collection, as the database counts them on the day it is read.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "STRAPPED",
    slug: "strapped",
    lead: true,
    name: "Gun background checks",
    counts: "Firearm background checks started through the FBI's instant check system (NICS) per month, nationwide. A check is not a sale: the FBI says a one to one link to guns sold cannot be made.",
    why: "Americans do not tell pollsters when they are nervous. They fill in a Form 4473.",
    unit: ["check", "checks"],
    format: "count",
    source: {
      name: "FBI, NICS Firearm Checks: Month/Year",
      url: "https://www.fbi.gov/file-repository/cjis/nics_firearm_checks_-_month_year.pdf",
      terms: "US government work, public domain.",
    },
    fetch: { kind: "nics" },
    cadence: "Monthly. The FBI posts a month in the first days of the next.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2200,
    predict: MONTHLY_CALLS_OFF,
    linked: ["SWBI", "RGR"],
    settlement: {
      grade: "reference",
      why: "The FBI publishes the count and a venue can read it. Tickerz adds the score and the record, not the number.",
      manipulation: "Not practical. Moving a month means starting background checks at licensed dealers by the hundred thousand.",
      fallback: "A month that is not in the FBI's table stays open. A month the FBI never publishes is void.",
      precision: "Whole checks, as the FBI's table prints the month. A year's row is read only when its months add up to its own total.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "LASTCALL",
    slug: "lastcall",
    lead: true,
    name: "Texas bar and restaurant alcohol sales",
    counts: "What bars and restaurants in Texas took in on liquor, beer and wine per month, in dollars: the gross receipts every mixed beverage permit holder reports to the Texas Comptroller. A month prints once nearly all of its reports are in, about six weeks after it ends.",
    why: "One state, every bar, on the public record. The closest thing America has to a national bar tab.",
    unit: ["dollar", "dollars"],
    format: "usd",
    source: {
      name: "Texas Comptroller of Public Accounts, Mixed Beverage Gross Receipts",
      url: "https://data.texas.gov/dataset/Mixed-Beverage-Gross-Receipts/naix-2893",
      terms: "Public information. The Comptroller's policy says information on its sites is public domain and may be copied and used as permitted by law.",
      termsUrl: "https://comptroller.texas.gov/about/policies/privacy.php",
    },
    fetch: { kind: "tx_bars" },
    cadence: "Monthly, about six weeks late.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2200,
    predict: MONTHLY_CALLS_OFF,
    linked: ["STZ", "TAP", "DEO"],
    settlement: {
      grade: "reference",
      why: "A tax record. Every permit holder reports its receipts to the state and the state publishes each report. A venue can add them up itself.",
      manipulation: "Not practical. Moving a month means filing false tax reports with the Texas Comptroller.",
      fallback: "A month stays open until its report count reaches 95% of the median of the three months before it. Late reports revise it, and the revision is shown beside the number as first published. A month that never lands is void.",
      precision: "US dollars of total receipts, summed across every report for the month, rounded to the dollar.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    // See only: a count of deaths. Published, never called (the founder's rule of September 23 2026).
    ticker: "OD",
    slug: "od",
    lead: true,
    harm: true,
    name: "US overdose deaths",
    counts: "Drug overdose deaths in the United States in the 12 months ending each month, as the CDC's National Center for Health Statistics counts them from death certificates. Provisional: the newest months are incomplete and the CDC revises them upward.",
    unit: ["death", "deaths"],
    format: "count",
    source: {
      name: "CDC, National Center for Health Statistics, Provisional Drug Overdose Death Counts",
      url: "https://www.cdc.gov/nchs/nvss/vsrr/drug-overdose-data.htm",
      terms: "US government work, public domain.",
    },
    fetch: { kind: "cdc_overdose" },
    cadence: "Monthly, about four months late.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2200,
    predict: { on: false, why: "A count of deaths. Published, never called." },
    linked: [],
    settlement: {
      grade: "reference",
      why: "A federal count from death certificates. See only: Tickerz publishes it and takes no call on it.",
      manipulation: "Not possible. The count is of death certificates filed with the states.",
      fallback: "A month that has not been published stays open. The CDC revises recent months as certificates arrive, and the revision is shown beside the number as first published. A month the CDC never publishes is void.",
      precision: "Whole deaths in the 12 months ending the month, the reported count, not the CDC's model estimate.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "AIGF",
    slug: "aigf",
    lead: true,
    name: "AI companion sites",
    counts: "Chatbot companion sites among the 10,000 most visited websites in Chrome, worldwide, per month: sites whose product is a character that will be your friend or your partner. Counted by Tickerz from Google's Chrome UX Report list against a published list of sites. A site with several addresses counts once.",
    why: "The loneliness number you can count every month: how many of the web's biggest sites are a chatbot that will be your friend.",
    unit: ["site", "sites"],
    format: "count",
    source: { name: "Google, Chrome UX Report, the 10,000 most visited origins worldwide", ...CRUX_SOURCE },
    fetch: { kind: "crux_top", list: "companion", scope: "global", top: 10000 },
    cadence: "Monthly. Chrome publishes a month in the second week of the next.",
    step: "month",
    baseline: "monthly",
    record: { why: "A site counts once, however many of its origins are on Chrome's list." },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Counted by Tickerz from a public Google list against Tickerz's own list of companion sites. The list is a judgment and the number is small, so it moves in steps. Shown, not settled on.",
      manipulation: "Hard. Moving the count means putting another companion site among the 10,000 most visited in Chrome.",
      fallback: "Chrome publishes a month in the second week of the next. Until the file is up the month stays open. A month that never lands is void.",
      precision: "Whole sites with at least one origin in the top 10,000 bucket, counted with list version 1.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "SHELTER",
    slug: "shelter",
    lead: true,
    name: "People in New York City shelters",
    counts: "People who slept in a New York City Department of Homeless Services shelter each night, adults and children, as the city reports it the next day. One city, the largest shelter system in the country.",
    why: "The country's biggest shelter system counts heads every night and posts it by morning. Almost nobody looks.",
    unit: ["person", "people"],
    format: "count",
    source: {
      name: "NYC Open Data, Department of Homeless Services, DHS Daily Report",
      url: "https://data.cityofnewyork.us/Social-Services/DHS-Daily-Report/k46n-sa2m",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: { kind: "nyc_shelter" },
    cadence: "Daily, one day late",
    step: 1,
    baseline: "daily",
    trailingPartial: 0,
    live: false,
    window: 130,
    predict: { on: true },
    linked: [],
    settlement: {
      grade: "reference",
      why: "A city agency's own nightly count, published as open data. A venue can read it directly.",
      manipulation: "Not practical. The count is of people in city shelters, taken by the agency that runs them.",
      fallback: "The city posts a night the next day. Until it lands the day stays open. A night that never lands is void.",
      precision: "Whole people, the city's total individuals in shelter for the night.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "SAD",
    slug: "sad",
    lead: true,
    name: "Mental health ER visits",
    counts: "Emergency department visits for any mental health condition per 100,000 emergency visits in the United States, per month, all ages, from the CDC's National Syndromic Surveillance Program.",
    why: "Where the mental health conversation ends up when it goes badly: the emergency room.",
    unit: ["visit per 100,000", "visits per 100,000"],
    format: "count",
    source: {
      name: "CDC, National Syndromic Surveillance Program, mental health related emergency department visits",
      url: "https://data.cdc.gov/d/eze9-ahe5",
      terms: "US government work, public domain.",
    },
    fetch: { kind: "cdc_mental_health" },
    cadence: "Monthly, about a month late.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "A federal surveillance series anyone can read. It is a rate among emergency visits at the hospitals that report, not a count of people.",
      manipulation: "Not practical. Moving a month means changing what hospitals report to the CDC.",
      fallback: "A month that has not been published stays open. A month the CDC never publishes is void.",
      precision: "Visits per 100,000 emergency department visits, whole number, as the CDC publishes the month.",
      version: RULEBOOK_VERSION,
    },
  },
  // The second batch (Nov 12 2026), from tickerz-kit Research/fringe-deep-2026-11-12 and folk-indicators-2026-11-12.
  {
    ticker: "SURRENDER",
    slug: "surrender",
    lead: true,
    name: "Pets given up at city shelters",
    counts: "Animals their owners handed over to three city shelters in a month: Austin, Dallas and Montgomery County, Maryland, added together, from each city's own intake records. Austin: intake sources Owner Surrender, ACO - Owner Surrender and Ambulance - Owner Surrender. Dallas: intake type OWNER SURRENDER. Montgomery County: intake type OWNER SUR. Owner requests to put an animal down (Montgomery EUTH REQ, Dallas DISPOS REQ) are not counted. Counted from June 2025, the first full month all three publish.",
    why: "People give up the dog when the rent goes up. The shelters write it down.",
    unit: ["animal", "animals"],
    format: "count",
    source: {
      name: "Austin Animal Center intakes, Dallas Animal Services intakes and Montgomery County MD animal intakes, owner surrender rows",
      url: "https://data.austintexas.gov/d/pyqf-r2dc",
      terms: "City open data portals. Montgomery County marks its file public domain. Austin and Dallas state no licence on these files.",
    },
    fetch: {
      kind: "socrata_months",
      from: "2025-06-01",
      lagDays: 7,
      sources: [
        { domain: "data.austintexas.gov", dataset: "pyqf-r2dc", record: { id: "id" }, dateField: "source_date", where: "source_name in ('Owner Surrender', 'ACO - Owner Surrender', 'Ambulance - Owner Surrender')" },
        { domain: "www.dallasopendata.com", dataset: "uyte-zi7f", record: { id: "impound_number" }, dateField: "intake_date", where: "intake_type='OWNER SURRENDER'" },
        { domain: "data.montgomerycountymd.gov", dataset: "kme5-zqck", record: { id: "impound" }, dateField: "in_date", where: "in_type='OWNER SUR'" },
      ],
    },
    cadence: "Monthly. The cities post intakes within days; a month prints seven days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Three cities, not the country, and two of the three files carry no licence. Shown, not settled on.",
      manipulation: "Hard. Moving a month means handing animals to a shelter by the dozen.",
      fallback: "A month prints only when all three cities have rows in it. If one city stops posting, the month stays open. A month a city never posts is void.",
      precision: "Whole animals with the named owner surrender values in each file, by intake date, summed.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "DARKWEB",
    slug: "darkweb",
    lead: true,
    name: "Live dark web sites",
    counts: "Onion services (version 3) seen on the Tor network each day, as the Tor Project estimates it from the share of the network that reports. A site is counted once whether it is a market, a forum or a mirror.",
    why: "Nobody keeps a list of the dark web. The Tor network counts it anyway, and the count swings by a hundred thousand in a week.",
    unit: ["onion service", "onion services"],
    format: "count",
    source: {
      name: "Tor Project, Tor Metrics, unique .onion addresses (version 3 only)",
      url: "https://metrics.torproject.org/hidserv-dir-v3-onions-seen.html",
      terms: "Tor Metrics data is under a CC0 no copyright declaration.",
      termsUrl: "https://metrics.torproject.org/about.html",
    },
    fetch: { kind: "tor_onions" },
    cadence: "Daily, two or three days late",
    step: 1,
    baseline: "daily",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2200,
    predict: { on: false, why: "Tor publishes a day two or three days after it ends, so a call would close after part of the day was public." },
    linked: [],
    settlement: {
      grade: "display",
      why: "An estimate the Tor Project scales up from the share of the network that reports, not a count. Shown, not settled on.",
      manipulation: "Cheap for a few thousand. Standing up onion services costs little, and a botnet can add many.",
      fallback: "Tor posts a day when enough of the network has reported; until then the day stays open. A day it never posts is void.",
      precision: "Whole onion services, Tor's daily estimate as published.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "PWNED",
    slug: "pwned",
    lead: true,
    name: "Accounts added to known breaches",
    counts: "Accounts in the data breaches Have I Been Pwned loaded in a month, by the month it loaded them, from each breach's account count. Breaches it marks as fabricated are left out. An old breach found late counts in the month it was loaded.",
    why: "Two accounts for every person on Earth are already in a known breach. The pile grows every month.",
    unit: ["account", "accounts"],
    format: "count",
    source: {
      name: "Have I Been Pwned, all breaches in the system",
      url: "https://haveibeenpwned.com/PwnedWebsites",
      terms: "Creative Commons Attribution 4.0. Have I Been Pwned must be named as the source.",
      termsUrl: "https://haveibeenpwned.com/API/v3",
      attribution: "Breach data from Have I Been Pwned, licensed under CC BY 4.0.",
    },
    fetch: { kind: "hibp" },
    cadence: "Monthly, from a list that changes whenever a breach is loaded.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 5000,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "One service decides when to load a breach, so a month measures its work as much as the world's leaks. Shown, not settled on.",
      manipulation: "Not practical from outside. The service verifies a breach before loading it.",
      fallback: "A month stays open until it ends and the list is read. A month with nothing loaded is 0. A month the list can never be read for is void.",
      precision: "Whole accounts, the sum of each breach's account count as the service lists it, by the month it was added.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "ZERODAY",
    slug: "zeroday",
    lead: true,
    name: "Software flaws under active attack",
    counts: "Software flaws the US Cybersecurity and Infrastructure Security Agency added in a month to its catalog of flaws attackers are known to be using. Counted from December 2021, the first full month after the catalog's first load.",
    why: "The government's own list of doors already being kicked in.",
    unit: ["flaw", "flaws"],
    format: "count",
    source: {
      name: "CISA, Known Exploited Vulnerabilities catalog",
      url: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
      terms: "US government work, public domain.",
    },
    fetch: { kind: "cisa_kev" },
    cadence: "Monthly. CISA adds entries any day; a month prints once it has ended.",
    step: "month",
    baseline: "monthly",
    record: { id: "cveID" },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "A federal agency's own catalog, read in full. A venue can count it directly. CISA has removed an entry when its CVE was withdrawn, which lowers a month already printed; the record keeps the revision.",
      manipulation: "Not practical. An entry is added by CISA after it confirms attacks.",
      fallback: "A month stays open until it ends and the catalog is read. A month with no entries is 0. A month the catalog can never be read for is void.",
      precision: "Whole catalog entries whose date added falls in the month.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "BOOM",
    slug: "boom",
    lead: true,
    name: "Fireworks complaints in New York",
    counts: "Illegal fireworks complaints made to New York City's 311 line in a month, by the date each was made.",
    why: "Every July New York calls the city about fireworks seven thousand times. The rest of the year it never quite stops.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, complaint type Illegal Fireworks",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: {
      kind: "socrata_months",
      lagDays: 4,
      sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "complaint_type='Illegal Fireworks'" }],
    },
    cadence: "Monthly. 311 posts complaints a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Complaints, not fireworks: anyone can call 311, and one loud night brings hundreds of calls. Shown, not settled on.",
      manipulation: "Cheap in small numbers. A complaint is a phone call or a web form.",
      fallback: "A month prints four days after it ends. If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints of type Illegal Fireworks, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "COE",
    slug: "coe",
    lead: true,
    name: "Price of the right to own a car in Singapore",
    counts: "The premium of a Category A Certificate of Entitlement (smaller cars) at the month's second bidding: what a buyer in Singapore pays for the paper that lets them own a car for ten years, before the car.",
    why: "The same piece of paper cost S$20,501 in January 2010.",
    unit: ["Singapore dollar", "Singapore dollars"],
    format: "count",
    source: {
      name: "Land Transport Authority, COE bidding results, on data.gov.sg",
      url: "https://data.gov.sg/datasets/d_69b3380ad7e51aff3a7dcc84eba52b8a/view",
      terms: "Singapore Open Data Licence 1.0: commercial use allowed with a notice naming the source and the licence.",
      termsUrl: "https://data.gov.sg/open-data-licence",
      attribution: "Contains information from COE Bidding Results / Prices from data.gov.sg, made available under the terms of the Singapore Open Data Licence version 1.0.",
    },
    fetch: { kind: "sg_coe", category: "Category A" },
    cadence: "Twice a month. The month prints with its second bidding.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 6200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "The government's own auction result, published the day of the bidding and never revised.",
      manipulation: "Very expensive. Moving the price means winning COEs in a sealed bid against the whole market.",
      fallback: "A month prints when its second bidding is out. Until then it stays open. A month with no second bidding is void.",
      precision: "Whole Singapore dollars, the Category A premium of the month's second bidding exercise.",
      version: RULEBOOK_VERSION,
    },
  },
  // The third batch (Nov 12 2026), from tickerz-kit Research/fringe-deep-2026-11-12 and folk-indicators-2026-11-12.
  {
    ticker: "ROADKILL",
    slug: "roadkill",
    lead: true,
    name: "Dead animals Chicago asks the city to pick up",
    counts: "Requests made to Chicago's 311 service in a month to pick up a dead animal (service code SGQ, Dead Animal Pick-Up Request), by the date each was made. Every request counts, duplicates included. Dead birds have their own code and are not counted. Counted from April 2019: the city's 311 file has eight such requests in December 2018, none in January 2019 and few until March.",
    why: "Chicago asks the city to come and get a dead animal about two thousand times a month in late summer.",
    unit: ["request", "requests"],
    format: "count",
    source: {
      name: "City of Chicago, 311 Service Requests, service code SGQ",
      url: "https://data.cityofchicago.org/d/v6vf-nfxy",
      terms: "City of Chicago Data Terms of Use: derivative use is allowed with the city's disclaimer on the page.",
      termsUrl: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
      attribution: CHICAGO_DISCLAIMER,
    },
    fetch: {
      kind: "socrata_months",
      from: "2019-04-01",
      lagDays: 3,
      backfillMonths: 12,
      sources: [{ domain: "data.cityofchicago.org", dataset: "v6vf-nfxy", record: { id: "sr_number" }, dateField: "created_date", where: "sr_short_code='SGQ'" }],
    },
    cadence: "Monthly. 311 posts requests within a day; a month prints three days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2900,
    predict: { on: false, why: "It counts dead animals. Tickerz takes no calls on deaths, so this stays watch only when the Arena takes monthly rounds." },
    linked: [],
    settlement: {
      grade: "display",
      why: "Requests, not animals: one carcass can bring several calls, and most go unreported. Shown, not settled on.",
      manipulation: "Cheap in small numbers. A request is a phone call or a web form.",
      fallback: "A month prints three days after it ends. If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole requests with service code SGQ, by created date, Chicago time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "POTHOLE",
    slug: "pothole",
    lead: true,
    name: "Pothole complaints in Chicago",
    counts: "Pothole complaints made to Chicago's 311 service in a month, streets and alleys together (service codes PHF, Pothole in Street Complaint, and PHB, Alley Pothole Complaint), by the date each was made. Every complaint counts, duplicates included. Counted from February 2019, the first month the file holds pothole complaints at their usual volume: a few hundred a month in late 2018, 1,406 in January 2019, 9,950 in February.",
    why: "Chicago filed 16,350 pothole complaints in March 2019, the month the ground thawed.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "City of Chicago, 311 Service Requests, service codes PHF and PHB",
      url: "https://data.cityofchicago.org/d/v6vf-nfxy",
      terms: "City of Chicago Data Terms of Use: derivative use is allowed with the city's disclaimer on the page.",
      termsUrl: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
      attribution: CHICAGO_DISCLAIMER,
    },
    fetch: {
      kind: "socrata_months",
      from: "2019-02-01",
      lagDays: 3,
      backfillMonths: 12,
      sources: [{ domain: "data.cityofchicago.org", dataset: "v6vf-nfxy", record: { id: "sr_number" }, dateField: "created_date", where: "sr_short_code in ('PHF', 'PHB')" }],
    },
    cadence: "Monthly. 311 posts complaints within a day; a month prints three days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Complaints, not holes: one bad block brings many calls. Shown, not settled on.",
      manipulation: "Cheap in small numbers. A complaint is a phone call or a web form.",
      fallback: "A month prints three days after it ends. If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with service code PHF or PHB, by created date, Chicago time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "JUNKER",
    slug: "junker",
    lead: true,
    name: "Abandoned cars reported in New York",
    counts: "Complaints made to New York City's 311 line in a month about a car left on the street, both types the city takes (Abandoned Vehicle and Derelict Vehicles), by the date each was made. Counted from January 2020, the first month of the city's current 311 file.",
    why: "New Yorkers report a car somebody walked away from about three hundred times a day.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, complaint types Abandoned Vehicle and Derelict Vehicles",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: {
      kind: "socrata_months",
      from: "2020-01-01",
      lagDays: 4,
      backfillMonths: 6,
      sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "complaint_type in ('Abandoned Vehicle', 'Derelict Vehicles')" }],
    },
    cadence: "Monthly. 311 posts complaints a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2600,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Complaints, not cars: one car can bring several calls. Shown, not settled on.",
      manipulation: "Cheap in small numbers. A complaint is a phone call or a web form.",
      fallback: "A month prints four days after it ends. If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints of the two types, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "LEAF",
    slug: "leaf",
    lead: true,
    name: "What Canada spends at legal weed stores",
    counts: "Total sales of Canada's cannabis retailers in a month, in Canadian dollars, not seasonally adjusted, as Statistics Canada estimates them in its monthly retail trade survey (table 20-10-0056-01, vector 1446859541). Counted from November 2018, the first full month after legal sales began on October 17 2018.",
    why: "Canada's legal weed stores sold C$42 million in their first two weeks. Now it is about half a billion a month.",
    unit: ["Canadian dollar", "Canadian dollars"],
    format: "count",
    source: {
      name: "Statistics Canada, table 20-10-0056-01, Canada, cannabis retailers, total retail sales, unadjusted",
      url: "https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=2010005601",
      terms: "Statistics Canada Open Licence: use, publish and sell, with a source notice.",
      termsUrl: "https://www.statcan.gc.ca/en/terms-conditions/open-licence",
      attribution: "Source: Statistics Canada, Table 20-10-0056-01, Monthly retail trade sales by province and territory, adapted by Tickerz. This does not constitute an endorsement by Statistics Canada of this product.",
    },
    fetch: { kind: "statcan_vector", vector: 1446859541, from: "2018-11-01" },
    cadence: "Monthly, about seven weeks after the month ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2950,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "A national statistics agency's own estimate, published on a schedule. It revises recent months; the record keeps each revision.",
      manipulation: "Not practical. Moving a month means moving a country's weed sales.",
      fallback: "A month prints when Statistics Canada publishes it. A month it marks unavailable or too unreliable to publish stays open. A month it never publishes is void.",
      precision: "Whole Canadian dollars: the published figure in thousands, times 1,000.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "ICE",
    slug: "ice",
    lead: true,
    name: "Arctic sea ice",
    counts: "The area of the Arctic Ocean covered by at least 15% sea ice each day, in square kilometres, as the US National Snow and Ice Data Center measures it from satellites (Sea Ice Index, version 4, daily file). A day with part of the area missing is left out.",
    why: "The ice at the top of the world, measured from orbit every day since 1987 and every other day before that.",
    unit: ["square kilometre", "square kilometres"],
    format: "count",
    source: {
      name: "National Snow and Ice Data Center, Sea Ice Index version 4 (G02135), Northern Hemisphere daily extent",
      url: "https://nsidc.org/data/g02135/versions/4",
      terms: "Free to use. NSIDC asks every user to cite the data set.",
      termsUrl: "https://nsidc.org/data/g02135/versions/4",
      attribution: "Fetterer, F., Knowles, K., Meier, W. N., Savoie, M., Windnagel, A. K. and others. Sea Ice Index, Version 4 (G02135). NSIDC: National Snow and Ice Data Center. doi:10.7265/a98x-0f50.",
    },
    fetch: { kind: "nsidc_extent" },
    cadence: "Daily, one day late",
    step: 1,
    baseline: "daily",
    trailingPartial: 0,
    live: false,
    // Twice a day, 06:40 and 18:40 UTC. NSIDC posts a day the next afternoon UTC (Dec 14 2026: 16:03), so a read
    // once a day at 06:40 printed each day two days late, not the one day the cadence says.
    everyHours: 12,
    window: 2200,
    predict: { on: false, why: "The newest days come from near real time processing that NSIDC can redo, so a call could settle on a number that later moves." },
    linked: [],
    settlement: {
      grade: "display",
      why: "The newest days are near real time and can be reprocessed, which moves a day already printed; the record keeps the revision. Shown, not settled on.",
      manipulation: "Not possible. It is the Arctic.",
      fallback: "A day prints when NSIDC posts it. A day with missing area stays open. A day NSIDC never posts is void.",
      precision: "Whole square kilometres: the published extent in millions of square kilometres, three decimals, times 1,000,000.",
      version: RULEBOOK_VERSION,
    },
  },
  // The fourth batch (Nov 13 2026).
  {
    ticker: "EVICTED",
    slug: "evicted",
    lead: true,
    name: "Evictions carried out in New York City",
    counts: "Residential evictions New York City marshals carried out in a month, by the date each was carried out, as the city's Department of Investigation lists them. Commercial evictions are left out. A month with none is a true zero: during the pandemic ban on evictions, from April 2020, the city's file has whole months without one. Counted from January 2017, the first month of the city's file.",
    why: "New York City marshals put about fourteen hundred households a month out of their homes in 2026.",
    unit: ["eviction", "evictions"],
    format: "count",
    source: {
      name: "NYC Open Data, Evictions (Department of Investigation), residential only",
      url: "https://data.cityofnewyork.us/d/6z8x-wfk4",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: {
      kind: "socrata_months",
      from: "2017-01-01",
      lagDays: 14,
      sources: [{ domain: "data.cityofnewyork.us", dataset: "6z8x-wfk4", record: { id: ["court_index_number", "docket_number", "executed_date"], repeats: "The city's file lists some evictions twice: 138 extra rows in 25 of the months since 2017, none in October or November 2026 (read Dec 29 2026). The rule counts every row." }, dateField: "executed_date", where: "residential_commercial_ind in('Residential','R')", emptyIsZero: true }], // the city codes residential rows R as well as Residential since Sep 2026. The file has no record id: the case, the docket and the day name a row
    },
    cadence: "Monthly. The city updates its list every week or two; a month prints fourteen days after it ends, and the two newest months are read again every day, so a late report shows as a revision.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "The city's list of what marshals reported carrying out; a late report can add to a month already printed, and the record keeps the revision. Shown, not settled on.",
      manipulation: "Not practical. An eviction needs a court order and a marshal.",
      fallback: "A month prints fourteen days after it ends. If the list has nothing for the month, it stays open. A month the city never lists is void.",
      precision: "Whole residential evictions, by executed date.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "TAXMAN",
    slug: "taxman",
    lead: true,
    name: "Tax warrants New York State files",
    counts: "Tax warrants New York State's Department of Taxation and Finance filed in a month, by the date each was filed. A warrant is the state's legal claim on a person's or a business's property for a tax debt that went unpaid. The state's file adds a second row when a warrant is paid off or vacated; only the row that adds a warrant is counted, so a month already printed does not grow as old warrants close. Counted from December 2025: the state's file starts in July 2025 and its volume climbs through October and November, so December is the first month at the level it has held since.",
    why: "New York files a legal claim on someone's property for unpaid tax nearly forty thousand times a month.",
    unit: ["warrant", "warrants"],
    format: "count",
    source: {
      name: "New York State Open Data, Tax Warrants beginning 7/1/2025 (Department of Taxation and Finance)",
      url: "https://data.ny.gov/d/v7ua-z23v",
      terms: "OPEN-NY Terms of Use: a non-exclusive licence to use the data, with no attribution, share-alike or approval asked for.",
      termsUrl: "https://data.ny.gov/download/77gx-ii52/application%2Fpdf",
    },
    fetch: {
      kind: "socrata_months",
      from: "2025-12-01",
      lagDays: 7,
      sources: [{ domain: "data.ny.gov", dataset: "v7ua-z23v", record: { id: "warrant_id" }, dateField: "warrant_filed_date", where: "status_code='Added'" }],
    },
    cadence: "Monthly. The state adds warrants within days; a month prints seven days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 1200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "A young file whose volume moved a lot in its first months, and the state can add a late filing to a month already printed. Shown, not settled on.",
      manipulation: "Not practical. A warrant is the state's own filing.",
      fallback: "A month prints seven days after it ends. If the file has nothing for the month, it stays open. A month the state never posts is void.",
      precision: "Whole warrants: rows with status code Added, by warrant filed date.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "TENTS",
    slug: "tents",
    lead: true,
    name: "Encampment reports in San Francisco and Seattle",
    counts: "Reports of a tent or encampment made to the two cities in a month, added together: San Francisco 311 cases with the service name Encampment, and the City of Seattle's unauthorized encampment reports, each by the date it was made. Every report counts, repeats included. Counted from July 2024, the first full month of San Francisco's Encampment service.",
    why: "San Francisco and Seattle got about ten thousand reports of a tent on the street a month between them over the past year.",
    unit: ["report", "reports"],
    format: "count",
    source: {
      name: "DataSF, 311 Cases (service name Encampment), and Seattle Open Data, Unauthorized Encampment Reports",
      url: "https://data.sf.gov/d/vw6y-z8j6",
      terms: "San Francisco's file is under the Open Data Commons Public Domain Dedication and License; Seattle's is marked public domain.",
      termsUrl: "https://opendatacommons.org/licenses/pddl/1-0/",
    },
    fetch: {
      kind: "socrata_months",
      from: "2024-07-01",
      lagDays: 4,
      sources: [
        { domain: "data.sf.gov", dataset: "vw6y-z8j6", record: { id: "service_request_id" }, dateField: "requested_datetime", where: "service_name='Encampment'" },
        { domain: "cos-data.seattle.gov", dataset: "k7ra-jqqe", record: { id: "servicerequestnumber" }, dateField: "createddate", where: "1=1" },
      ],
    },
    cadence: "Monthly. Both cities post reports within a day; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 1200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Reports, not tents: one camp can bring many reports, and a city sweep changes what gets reported. Shown, not settled on.",
      manipulation: "Cheap in small numbers. A report is a phone call, an app or a web form.",
      fallback: "A month prints four days after it ends, and only when both cities have reports in the newest month. If either city has posted nothing for it, it stays open. A month either city never posts is void.",
      precision: "Whole reports from both cities, by the date each was made.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "EBT",
    slug: "ebt",
    lead: true,
    name: "People on food stamps in New York State",
    counts: "People in New York State who got SNAP food benefits (food stamps, paid on an EBT card) in a month, added across the state's social services districts, as the Office of Temporary and Disability Assistance reports them. A month prints only when every district is in. Counted from January 2002, the first month of the state's file.",
    why: "About one New Yorker in eight buys food with an EBT card.",
    unit: ["person", "people"],
    format: "count",
    source: {
      name: "New York State Open Data, SNAP Caseloads and Expenditures beginning 2002 (Office of Temporary and Disability Assistance)",
      url: "https://data.ny.gov/d/dq6j-8u8z",
      terms: "OPEN-NY Terms of Use: a non-exclusive licence to use the data, with no attribution, share-alike or approval asked for.",
      termsUrl: "https://data.ny.gov/download/77gx-ii52/application%2Fpdf",
    },
    fetch: { kind: "ny_snap", from: "2002-01-01" },
    cadence: "Monthly, about ten weeks after the month ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 9200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "The state agency's own count of the people it pays, published every month. It can correct a recent month; the record keeps each revision.",
      manipulation: "Not practical. Moving a month means moving a state's caseload.",
      fallback: "A month prints when every district is in. Until then it stays open. A month the state never publishes is void.",
      precision: "Whole people: total SNAP persons, summed over every district.",
      version: RULEBOOK_VERSION,
    },
  },
  // The fifth batch (Nov 13 2026).
  {
    ticker: "COYOTE",
    slug: "coyote",
    lead: true,
    name: "Coyote run-ins reported in Chicago",
    counts: "Reports of a coyote encounter made to Chicago's 311 service in a month (service code CIAC, Coyote Interaction Complaint), by the date each was made. Every report counts. Counted from March 2019, the first full month of the code in the city's 311 file.",
    why: "Coyotes live in every Chicago neighborhood. Reports climb each fall and stay high through the winter.",
    unit: ["report", "reports"],
    format: "count",
    source: {
      name: "City of Chicago, 311 Service Requests, service code CIAC",
      url: "https://data.cityofchicago.org/d/v6vf-nfxy",
      terms: "City of Chicago Data Terms of Use: derivative use is allowed with the city's disclaimer on the page.",
      termsUrl: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
      attribution: CHICAGO_DISCLAIMER,
    },
    fetch: {
      kind: "socrata_months",
      from: "2019-03-01",
      lagDays: 3,
      backfillMonths: 6,
      sources: [{ domain: "data.cityofchicago.org", dataset: "v6vf-nfxy", record: { id: "sr_number" }, dateField: "created_date", where: "sr_short_code='CIAC'" }],
    },
    cadence: "Monthly. 311 posts reports within a day; a month prints three days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Reports, not coyotes: one animal seen by a whole block can bring many reports. Shown, not settled on.",
      manipulation: "Cheap in small numbers. A report is a phone call or a web form.",
      fallback: "A month prints three days after it ends. If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole reports with service code CIAC, by created date, Chicago time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "UNDERWATER",
    slug: "underwater",
    lead: true,
    name: "Foreclosure warnings in Maryland",
    counts: "Notices of Intent to Foreclose sent to Maryland homeowners in a month, all counties and Baltimore City added together, as lenders report them to the state's Office of Financial Regulation. A notice of intent is the letter a homeowner gets at least 45 days before a lender can file to foreclose. Counted from July 2021, the first month of the state's file. The file starts low, 818 in July 2021, and rises after the federal pause on foreclosures of federally backed mortgages ended on July 31 2021 (3,227 in October).",
    why: "Before a Maryland home can be foreclosed, the owner gets a warning letter. About eight thousand go out every month.",
    unit: ["notice", "notices"],
    format: "count",
    source: {
      name: "Maryland Open Data, Maryland Foreclosure Notice Data by County (Office of Financial Regulation), Notices of Intent to Foreclose",
      url: "https://opendata.maryland.gov/d/w3bc-8mnv",
      terms: "Maryland's open data portal states no licence for this file. Tickerz prints its own total and links the file.",
      termsUrl: "https://opendata.maryland.gov/d/w3bc-8mnv",
    },
    fetch: {
      kind: "socrata_wide",
      domain: "opendata.maryland.gov",
      dataset: "w3bc-8mnv",
      dateField: "date",
      where: "type='Notice of Intent to Foreclose'",
      columns: ["allegany_county", "anne_arundel_county", "baltimore_city", "baltimore_county", "calvert_county", "caroline_county", "carroll_county", "cecil_county", "charles_county", "dorchester_county", "frederick_county", "garrett_county", "harford_county", "howard_county", "kent_county", "montgomery_county", "prince_george_s_county", "queen_anne_s_county", "st_mary_s_county", "somerset_county", "talbot_county", "washington_county", "wicomico_county", "worcester_county", "blank"],
      from: "2021-07-01",
    },
    cadence: "Monthly. The state adds each month a few weeks after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2000,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Lenders' own filings with a state regulator, compiled by the state. The file states no licence. Shown, not settled on.",
      manipulation: "Not practical. A notice is a lender's legal filing.",
      fallback: "A month prints when the state posts it. Until then it stays open. A month the state never posts is void.",
      precision: "Whole notices: every county column of the month's Notice of Intent row, added.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "TAG",
    slug: "tag",
    lead: true,
    name: "Graffiti reports in San Francisco",
    counts: "Graffiti reports made to San Francisco 311 in a month, on public and private property together (service names Graffiti Public and Graffiti Private), by the date each was made. Every report counts. Counted from July 2024: the city's 311 file had one Graffiti service until June 2024, when Graffiti Public and Graffiti Private replaced it, so July 2024 is the first full month of the two.",
    why: "San Francisco files about eight thousand graffiti reports a month, and about thirteen thousand in the summer of 2025.",
    unit: ["report", "reports"],
    format: "count",
    source: {
      name: "DataSF, 311 Cases, service names Graffiti Public and Graffiti Private",
      url: "https://data.sf.gov/d/vw6y-z8j6",
      terms: "Open Data Commons Public Domain Dedication and License.",
      termsUrl: "https://opendatacommons.org/licenses/pddl/1-0/",
    },
    fetch: {
      kind: "socrata_months",
      from: "2024-07-01",
      lagDays: 4,
      sources: [{ domain: "data.sf.gov", dataset: "vw6y-z8j6", record: { id: "service_request_id" }, dateField: "requested_datetime", where: "service_name in ('Graffiti Public', 'Graffiti Private')" }],
    },
    cadence: "Monthly. 311 posts reports within a day; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 1200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Reports, not tags: a city crew that reports what it paints over can move the count. Shown, not settled on.",
      manipulation: "Cheap in small numbers. A report is a phone call, an app or a web form.",
      fallback: "A month prints four days after it ends. If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole reports of the two service names, by requested date.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "SPIN",
    slug: "spin",
    lead: true,
    name: "Money bet at online casinos in Connecticut",
    counts: "Dollars wagered at online casino games in Connecticut in a month (slots, table games and live dealer), as the state's two online licensees report them: Mohegan Digital and MPI Master Wagering License CT. A wager is every stake placed, so money won and bet again counts each time it is bet. The small on-reservation lines in the same file are left out. Counted from November 2021, the first full month: online casino play and sports betting opened in Connecticut in October 2021, a soft launch on the 12th and fully on the 19th. A month prints only once both licensees are in.",
    why: "Connecticut bets about two billion dollars a month at online casinos, more than twice what it did in early 2022.",
    unit: ["dollar", "dollars"],
    format: "usd",
    source: {
      name: "Connecticut Department of Consumer Protection, Selected Online Casino Gaming Data",
      url: "https://data.ct.gov/d/imqd-at3c",
      terms: "Public domain, as the file's own licence field on the state's open data portal states.",
      termsUrl: "https://data.ct.gov/d/imqd-at3c",
    },
    fetch: {
      kind: "socrata_months",
      from: "2021-11-01",
      lagDays: 45,
      sources: [{ domain: "data.ct.gov", dataset: "imqd-at3c", dateField: "month_ending", where: "licensee in ('Mohegan Digital, LLC', 'MPI Master Wagering License CT, LLC')", sum: "wagers", rows: 2, monthly: true }],
    },
    cadence: "Monthly. The state posts a month about six weeks after it ends; a month prints 45 days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 1900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "Reported by the licensees to the state regulator, which taxes them on it, and posted as a public domain file.",
      manipulation: "Hard. It is the operators' taxed handle, reported to the regulator.",
      fallback: "A month prints 45 days after it ends, and only once both licensees are in. If one is missing, the month stays open. A month the state never posts is void.",
      precision: "Whole dollars, the sum of the two licensees' wagers.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "PARLAY",
    slug: "parlay",
    lead: true,
    name: "Money bet on sports online in Connecticut",
    counts: "Dollars wagered on sports through Connecticut's three online sportsbook licensees in a month, as they report it to the state: Mohegan Digital, MPI Master Wagering License CT and the Connecticut Lottery. A wager is every stake placed, so money won and bet again counts each time it is bet. Counted from November 2021, the first full month: online casino play and sports betting opened in Connecticut in October 2021, a soft launch on the 12th and fully on the 19th. A month prints only once all three licensees are in.",
    why: "Connecticut bets between one hundred fifty and two hundred sixty million dollars a month on sports online, the most in the fall.",
    unit: ["dollar", "dollars"],
    format: "usd",
    source: {
      name: "Connecticut Department of Consumer Protection, Selected Online Sport Wagering Data",
      url: "https://data.ct.gov/d/xf6g-659c",
      terms: "Public domain, as the file's own licence field on the state's open data portal states.",
      termsUrl: "https://data.ct.gov/d/xf6g-659c",
    },
    fetch: {
      kind: "socrata_months",
      from: "2021-11-01",
      lagDays: 45,
      sources: [{ domain: "data.ct.gov", dataset: "xf6g-659c", dateField: "month_ending", where: "1=1", sum: "wagers", rows: 3, monthly: true }],
    },
    cadence: "Monthly. The state posts a month about six weeks after it ends; a month prints 45 days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 1900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "Reported by the licensees to the state regulator, which taxes them on it, and posted as a public domain file.",
      manipulation: "Hard. It is the operators' taxed handle, reported to the regulator.",
      fallback: "A month prints 45 days after it ends, and only once all three licensees are in. If one is missing, the month stays open. A month the state never posts is void.",
      precision: "Whole dollars, the sum of the three licensees' wagers.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "KENO",
    slug: "keno",
    lead: true,
    name: "New York Quick Draw keno sales",
    counts: "Dollars of Quick Draw sold by New York Lottery retailers in a month, net of cancellations, added over every retailer and every business day. Quick Draw is the lottery's keno: a new draw every four minutes in bars, delis and bowling alleys. Counted from January 2024, where the state's daily retailer file starts.",
    why: "New York puts about twenty-seven million dollars a month into Quick Draw, a keno game drawn every four minutes.",
    unit: ["dollar", "dollars"],
    format: "usd",
    source: {
      name: "New York State Gaming Commission, Lottery Daily Retailer Sales (By Game): Beginning 2024",
      url: "https://data.ny.gov/d/xyvi-fbb9",
      terms: "OPEN-NY Terms of Use: a non-exclusive, revocable licence, with no attribution or pre-approval required.",
      termsUrl: "https://data.ny.gov/download/77gx-ii52/application%2Fpdf",
    },
    fetch: {
      kind: "socrata_months",
      from: "2024-01-01",
      lagDays: 3,
      backfillMonths: 12,
      sources: [{ domain: "data.ny.gov", dataset: "xyvi-fbb9", dateField: "bus_day", where: "quick_draw IS NOT NULL", sum: "quick_draw" }],
    },
    cadence: "Monthly. The state posts each business day the next day; a month prints three days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 1100,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "Sales the lottery's own terminals record, posted by the regulator every day.",
      manipulation: "Hard. It is the lottery's own sales record.",
      fallback: "A month prints three days after it ends. If the file stops updating, the month stays open. A month the state never posts is void.",
      precision: "Whole dollars of the quick_draw column, summed over retailers and days.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "BITE",
    slug: "bite",
    lead: true,
    name: "Animal bites in Dallas",
    counts: "Bites logged by Dallas Animal Services in a month, by the date of the bite: each bite number once, from the rows marked BITE in the city's Dog Bite Data file. The file repeats most bites on several rows. A number dated in two months counts in both. Rows marked unverified, duplicate or anything else are not counted. The file has no column for the animal, so a bite by a cat or another animal counts too. Counted from January 2020, the first full year of the file.",
    why: "Dallas Animal Services logged about six bites a day in 2026.",
    unit: ["bite", "bites"],
    format: "count",
    source: {
      name: "City of Dallas, Dallas Animal Services, Dog Bite Data",
      url: "https://www.dallasopendata.com/d/pe63-26ny",
      terms: "Dallas OpenData Terms of Use: a legal agreement with the city covering the data and any work derived from it; no licence is named.",
      termsUrl: "https://www.dallasopendata.com/stories/s/Terms-of-Use-for-Dallas-OpenData/5dr7-2kgq",
    },
    fetch: {
      kind: "socrata_months",
      from: "2020-01-01",
      lagDays: 7,
      sources: [{ domain: "www.dallasopendata.com", dataset: "pe63-26ny", dateField: "bite_date", where: "bite_type='BITE'", distinct: "bite_number" }],
      recheck: { from: "2020-01-01", before: "2026-12-01" },
    },
    cadence: "Monthly. The city posts bites within a day or two; a month prints seven days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2600,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Bites the city's officers log, not bites that happen: most never reach Animal Services. Shown, not settled on.",
      manipulation: "Hard to move on purpose. A logged bite follows a call and an officer's report.",
      fallback: "A month prints seven days after it ends. If the file stops updating, the month stays open. A month the city never posts is void.",
      precision: "Different bite numbers on rows with bite_type BITE, by bite date.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "DUMP",
    slug: "dump",
    lead: true,
    name: "Illegal dumping reported in Oakland",
    counts: "Reports of illegal dumping made to Oakland's 311 call center in a month, by the date each was made: every request whose type starts with Illegal Dumping, debris and mattresses alike. Every report counts. Counted from May 2023. The city's file is nearly empty from February 8 to April 16 2023.",
    why: "Oakland reports a pile of dumped trash, a couch or a mattress about two thousand times a month.",
    unit: ["report", "reports"],
    format: "count",
    source: {
      name: "City of Oakland, Service requests received by the Oakland Call Center (OAK 311)",
      url: "https://data.oaklandca.gov/d/quth-gb8e",
      terms: "Public domain, as the file's own licence field on the city's open data portal states.",
      termsUrl: "https://data.oaklandca.gov/d/quth-gb8e",
    },
    fetch: {
      kind: "socrata_months",
      from: "2023-05-01",
      lagDays: 10,
      sources: [{ domain: "data.oaklandca.gov", dataset: "quth-gb8e", record: { id: "requestid" }, dateField: "datetimeinit", where: "description like 'Illegal Dumping%'" }],
    },
    cadence: "Monthly. The city refreshes the file once a week; a month prints ten days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 4700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Reports, not piles: one pile can bring several calls, and a city crew's own reports can move the count. Shown, not settled on.",
      manipulation: "Cheap in small numbers. A report is a phone call, an app or a web form.",
      fallback: "A month prints ten days after it ends. If the city posts nothing for the month, it stays open. A month the city never posts is void.",
      precision: "Whole reports whose description starts with Illegal Dumping, by the date they were made.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "ROBOCAR",
    slug: "robocar",
    lead: true,
    name: "Complaints about driverless cars in San Francisco",
    counts: "Complaints about driverless cars made to San Francisco 311 in a month (service name Autonomous Vehicle Complaints), by the date each was made. Every complaint counts. Counted from May 2025, the first full month of the category.",
    why: "San Francisco files fifty to a hundred complaints a month about cars with nobody driving them.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "DataSF, 311 Cases, service name Autonomous Vehicle Complaints",
      url: "https://data.sf.gov/d/vw6y-z8j6",
      terms: "Open Data Commons Public Domain Dedication and License.",
      termsUrl: "https://opendatacommons.org/licenses/pddl/1-0/",
    },
    fetch: {
      kind: "socrata_months",
      from: "2025-05-01",
      lagDays: 4,
      sources: [{ domain: "data.sf.gov", dataset: "vw6y-z8j6", record: { id: "service_request_id" }, dateField: "requested_datetime", where: "service_name='Autonomous Vehicle Complaints'" }],
    },
    cadence: "Monthly. 311 posts complaints within a day; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 1200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "A small count from one reporting category: a change to the 311 app can move it. Shown, not settled on.",
      manipulation: "Cheap. A complaint is a phone call, an app or a web form, and the count is small.",
      fallback: "A month prints four days after it ends. If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with that service name, by requested date.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "STRAY",
    slug: "stray",
    lead: true,
    name: "Stray animal complaints in Chicago",
    counts: "Stray animal complaints made to Chicago's 311 service in a month (service code EAE), by the date each was made. Every complaint counts. Counted from January 2019.",
    why: "Chicago gets about a thousand stray animal complaints a month.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "City of Chicago, 311 Service Requests, service code EAE",
      url: "https://data.cityofchicago.org/d/v6vf-nfxy",
      terms: "City of Chicago Data Terms of Use: derivative use is allowed with the city's disclaimer on the page.",
      termsUrl: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
      attribution: CHICAGO_DISCLAIMER,
    },
    fetch: {
      kind: "socrata_months",
      from: "2019-01-01",
      lagDays: 3,
      backfillMonths: 6,
      sources: [{ domain: "data.cityofchicago.org", dataset: "v6vf-nfxy", record: { id: "sr_number" }, dateField: "created_date", where: "sr_short_code='EAE'" }],
    },
    cadence: "Monthly. 311 posts requests within a day; a month prints three days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Complaints, not animals: one dog can bring several calls, and most strays go unreported. Shown, not settled on.",
      manipulation: "Cheap in small numbers. A complaint is a phone call or a web form.",
      fallback: "A month prints three days after it ends. If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with service code EAE, by created date, Chicago time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "ROCKS",
    slug: "rocks",
    lead: true,
    name: "New near-Earth asteroids",
    counts: "Near-Earth asteroids and comets whose first observation fell in a month, as NASA JPL's Small-Body Database lists them: every object in its near-Earth group, counted by the date of its first observation. Read again every day, so an object found later in older images moves to the month it was first seen: old months grow, and the record keeps each revision beside the number as first published. A handful of objects with no first observation date, or only a year, belong to no month. Counted from January 2010.",
    why: "Telescopes find a new rock that comes near Earth's orbit several times a day.",
    unit: ["object", "objects"],
    format: "count",
    source: {
      name: "NASA JPL Solar System Dynamics, Small-Body Database Query API, near-Earth objects",
      url: "https://ssd-api.jpl.nasa.gov/doc/sbdb_query.html",
      terms: "JPL asks for a citation (Solar System Dynamics, https://ssd.jpl.nasa.gov) and names no licence for the API.",
      termsUrl: "https://ssd.jpl.nasa.gov/about/",
    },
    fetch: { kind: "jpl_neo_first_obs", from: "2010-01-01", lagDays: 7 },
    cadence: "Monthly. JPL adds objects as the Minor Planet Center designates them, within days; a month prints seven days after it ends and keeps growing as earlier sightings are linked.",
    step: "month",
    baseline: "monthly",
    record: { why: "JPL's database returns one row per object, and the answer's own count must match its rows." },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 6200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "A month's count grows for years as older images of new objects are found, so the number as first published is not the number today. JPL names no licence. Shown, not settled on.",
      manipulation: "Not practical. An object enters the list only after the Minor Planet Center confirms its orbit.",
      fallback: "A month prints seven days after it ends. If the newest month has no object, the read fails and the month stays open. A month JPL never lists is void.",
      precision: "Whole objects, by first observation date as JPL gives it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "FLYBY",
    slug: "flyby",
    lead: true,
    name: "Asteroids that passed close to Earth",
    counts: "Close approaches to Earth by near-Earth asteroids and comets within 0.05 astronomical units (about 7.5 million kilometres, under twenty lunar distances) in a month, by the time of closest approach, as NASA JPL's Close Approach Data lists them. Read again every day, so a rock found after it passed is added to its month, and the record keeps the revision. Times are JPL's (TDB, about a minute off UTC). Counted from January 2010.",
    why: "Dozens of known rocks pass within twenty lunar distances of Earth every month, and over two hundred in a busy one.",
    unit: ["approach", "approaches"],
    format: "count",
    source: {
      name: "NASA JPL Solar System Dynamics, SBDB Close Approach Data API, Earth, 0.05 au",
      url: "https://ssd-api.jpl.nasa.gov/doc/cad.html",
      terms: "JPL asks for a citation (Solar System Dynamics, https://ssd.jpl.nasa.gov) and names no licence for the API.",
      termsUrl: "https://ssd.jpl.nasa.gov/about/",
    },
    fetch: { kind: "jpl_close_approaches", from: "2010-01-01", lagDays: 7, distAu: 0.05 },
    cadence: "Monthly. JPL updates the list as orbits are computed; a month prints seven days after it ends.",
    step: "month",
    baseline: "monthly",
    record: { id: ["des", "cd"] },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 6200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Many close approaches are found only after the rock has passed, so a month keeps growing. JPL names no licence. Shown, not settled on.",
      manipulation: "Not practical. The list is computed from confirmed orbits.",
      fallback: "A month prints seven days after it ends. If the newest month has no approach, the read fails and the month stays open. A month JPL never lists is void.",
      precision: "Whole close approaches within 0.05 au, by JPL's time of closest approach.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "BIGQUAKE",
    slug: "bigquake",
    lead: true,
    name: "Big earthquakes worldwide",
    counts: "Earthquakes of magnitude 5 or more anywhere in the world in a month, UTC, as the US Geological Survey's catalogue counts them (event type earthquake, so mine blasts and the like are left out). The two newest months are asked again every day: the Survey reviews events and can add, drop or re-rate one, and the record keeps the revision. Counted from January 2010.",
    why: "The planet has a magnitude 5 earthquake several times a day, and some months have half again as many as others.",
    unit: ["earthquake", "earthquakes"],
    format: "count",
    source: {
      name: "US Geological Survey, ComCat earthquake catalogue, FDSN event count service",
      url: "https://earthquake.usgs.gov/fdsnws/event/1/",
      terms: "US government work, public domain (USGS Information Policies).",
      termsUrl: "https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits",
    },
    fetch: { kind: "usgs_quake_months", from: "2010-01-01", lagDays: 7, minMagnitude: 5, backfillMonths: 36 },
    cadence: "Monthly. The Survey posts a large quake within minutes and reviews it within days; a month prints seven days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 6200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "The US Geological Survey's own catalogue count, public domain. A review can move an event across magnitude 5 after the month prints; the record keeps the revision.",
      manipulation: "Not possible. Nobody makes an earthquake.",
      fallback: "A month prints seven days after it ends. If the count service answers 0 or fails, the month stays open. A month the Survey never answers is void.",
      precision: "Whole earthquakes of magnitude 5.0 or more, UTC month, event type earthquake.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "PPM",
    slug: "ppm",
    lead: true,
    name: "Carbon dioxide in the air at Mauna Loa",
    counts: "The monthly mean of carbon dioxide in the air at Mauna Loa Observatory, Hawaii, in parts per million, as NOAA's Global Monitoring Laboratory publishes it: built from daily means and centred on the month. From December 2022 to July 4 2023, after the Mauna Loa eruption, the readings come from Maunakea, 21 miles north; NOAA fills a month with too few days by interpolation and the number is printed as NOAA gives it. Counted from January 2010.",
    why: "The air has more carbon dioxide every year than the year before, and it swings with the seasons on the way up.",
    unit: ["ppm", "ppm"],
    format: "count",
    decimals: 2,
    moves: "difference",
    source: {
      name: "NOAA Global Monitoring Laboratory, Mauna Loa CO2 monthly mean (co2_mm_mlo.csv)",
      url: "https://gml.noaa.gov/ccgg/trends/data.html",
      terms: "US government work, made freely available to the public; NOAA asks that it be credited.",
      termsUrl: "https://gml.noaa.gov/ccgg/trends/data.html",
      attribution: "Data: NOAA Global Monitoring Laboratory, Mauna Loa Observatory (Lan, Tans and Thoning).",
    },
    fetch: { kind: "noaa_co2_monthly", from: "2010-01-01" },
    cadence: "Monthly. NOAA posts a month in the first weeks of the next; the month prints when it is in the file.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 6200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "The longest running record of carbon dioxide in the air, from a US government laboratory. NOAA can revise the newest months by a few hundredths; the record keeps the revision.",
      manipulation: "Not possible from outside the laboratory.",
      fallback: "A month prints when NOAA's file has it and stays open until then. If the file's newest month is more than 45 days past its end, the read fails. A month NOAA never posts is void.",
      precision: "Parts per million to two decimals, as NOAA prints it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "KPSTORM",
    slug: "kpstorm",
    lead: true,
    name: "Days with a geomagnetic storm",
    counts: "Days in a month (UTC) on which the planetary Kp index reached 5 in any of its eight three-hour slots: a geomagnetic storm, G1 or stronger on NOAA's scale. Kp comes in thirds, so 5- (4.67) does not count and 5 does. Read from the Kp file of GFZ Helmholtz Centre for Geosciences, which makes the index. A month prints once every slot of every day is in. GFZ's newest values are nowcasts replaced by definitive values about a month later; the record keeps any revision. Counted from January 2010.",
    why: "The Sun is two years past the top of its eleven year cycle, and some months the Earth's magnetic field still shakes hard enough for auroras on several days.",
    unit: ["day", "days"],
    format: "count",
    moves: "difference",
    source: {
      name: "GFZ Helmholtz Centre for Geosciences, Geomagnetic Observatory Niemegk, Kp index since 1932",
      url: "https://kp.gfz.de/en/data",
      terms: "CC BY 4.0 for Kp. The same file carries sunspot numbers under CC BY-NC 4.0; Tickerz does not read or keep them.",
      termsUrl: "https://kp.gfz.de/app/files/Kp_ap_Ap_SN_F107_since_1932.txt",
      attribution: "Kp index: Matzka, J., Bronkalla, O., Tornow, K., Elger, K. and Stolle, C., 2021. Geomagnetic Kp index. GFZ Data Services, https://doi.org/10.5880/Kp.0001. CC BY 4.0.",
    },
    fetch: { kind: "gfz_kp_storms", from: "2010-01-01" },
    cadence: "Monthly. GFZ posts Kp within hours of each slot; a month prints the day after it ends, once every day is in.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 6200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "The official planetary Kp index from the observatory that makes it, under CC BY 4.0. A nowcast can be corrected by a third, which can move a day across the line; the record keeps the revision.",
      manipulation: "Not possible. It is measured at observatories around the world.",
      fallback: "A month prints the day after it ends once all eight Kp values of every day are in. A slot GFZ leaves at -1 keeps the month open. If the file has no day in the last three, the read fails. A month GFZ never completes is void.",
      precision: "Whole days, UTC, with at least one three-hour Kp of 5 or more.",
      version: RULEBOOK_VERSION,
    },
  },
  // The eighth batch (Nov 18 2026), two federal numbers Kalshi already lists weekly markets on: each counts the number,
  // the unit and the week Kalshi's contract terms name (KXTSAW, KXEOWEEK; federal.ts).
  {
    ticker: "TSA",
    slug: "tsa",
    lead: true,
    name: "People screened at US airports a day",
    counts: "People screened at Transportation Security Administration airport checkpoints a day, averaged over the week Monday to Sunday: the seven daily numbers TSA publishes, summed, divided by seven and rounded to the nearest whole person. A week prints once all seven days are posted, the Monday after it ends. Counted from January 2019.",
    why: "Nearly every airline trip in the country starts in the same line, and the government counts the line every day.",
    unit: ["person", "people"],
    format: "count",
    source: {
      name: "Transportation Security Administration, TSA checkpoint travel numbers",
      url: "https://www.tsa.gov/travel/passenger-volumes",
      terms: "US government work. TSA's site notice: information presented on the website is considered public information and may be distributed or copied.",
      termsUrl: "https://www.tsa.gov/privacy-policy",
    },
    fetch: { kind: "tsa_checkpoint", from: "2019-01-13" },
    cadence: "Weekly. TSA posts each day's number by 9 a.m. ET the next weekday, so a week prints the Monday after it ends.",
    step: 7,
    weekEnds: 0,
    baseline: "weekly",
    trailingPartial: 0,
    live: false,
    // Read at 06:40 and 18:40 UTC: the second run is after Monday's 9 a.m. ET post, so a week prints the day it lands.
    everyHours: 12,
    window: 3650,
    predict: { on: true },
    linked: ["DAL", "UAL", "AAL", "LUV"],
    settlement: {
      grade: "reference",
      why: "A federal agency's own daily count, and the number Kalshi settles its weekly TSA markets on. A venue can read the page itself; Tickerz keeps each week as it first printed, with the score beside it.",
      manipulation: "Not practical. Moving a week's average by 10,000 takes 70,000 more people through airport security.",
      fallback: "A week prints when all seven of its days are on TSA's page and stays open until then; a holiday week can post a day late. A week with a day TSA never posts is void, where Kalshi would average the days it has.",
      precision: "Whole people a day: the seven daily numbers, Monday to Sunday, summed, divided by seven and rounded to the nearest integer. A seventh never falls on a half, so the rounding has one answer.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "EO",
    slug: "eo",
    lead: true,
    name: "Executive orders signed",
    counts: "Executive orders the President signed in the week, Sunday to Saturday, by the signing date the Federal Register records. Each numbered executive order counts once, revoked or amended ones included; proclamations, memoranda and corrections do not count. The Federal Register publishes an order days after it is signed, so a week prints two weeks after it ends. Counted from January 2009.",
    why: "The one thing a President does alone with a pen, and the government numbers every one.",
    unit: ["executive order", "executive orders"],
    format: "count",
    moves: "difference",
    source: {
      name: "Office of the Federal Register, FederalRegister.gov API, presidential documents of type executive order",
      url: "https://www.federalregister.gov/presidential-documents/executive-orders",
      terms: "US government work. The Federal Register's masthead: there are no restrictions on the republication of material appearing in the Federal Register. Read through its API, the access it gives automated readers.",
      termsUrl: "https://www.govinfo.gov/content/pkg/FR-2026-11-17/pdf/FR-2026-11-17-FrontMatter.pdf",
    },
    fetch: { kind: "fr_executive_orders", from: "2009-01-04", settleDays: 14 },
    cadence: "Weekly. The Federal Register publishes an order about five days after it is signed; a week prints two weeks after it ends.",
    step: 7,
    baseline: "weekly",
    record: { id: "executive_order_number" },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 6600,
    predict: { on: false, why: "A week prints two weeks after it ends, so the week a call is measured against lands after the called week has begun." },
    linked: [],
    settlement: {
      grade: "reference",
      why: "The Federal Register's own record of numbered executive orders, the source Kalshi's weekly executive order markets name. A venue can read it directly; Tickerz keeps the count as it stood when the week first printed.",
      manipulation: "Not possible from outside the White House. Only the President signs an executive order.",
      fallback: "A week stays open until two weeks after it ends, past Kalshi's latest expiration for it, then prints. An order the Federal Register publishes later still raises the week, and the record keeps the revision beside the first print. If the Federal Register has published nothing for seven days, the read fails and the week stays open; a week that can never be read is void.",
      precision: "Whole executive orders, each order number once, by signing date, Sunday to Saturday.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "GRID",
    slug: "grid",
    lead: true,
    name: "US electricity demand a day",
    counts: "Electricity the Lower 48 states used a day, averaged over the week Sunday to Saturday, in gigawatt hours: the seven daily demand totals the Energy Information Administration publishes. Days run midnight to midnight Eastern time. Counted from the week ending January 12 2019.",
    why: "Data centers, factories, air conditioners and heaters all draw on the grid.",
    unit: ["gigawatt hour", "gigawatt hours"],
    format: "count",
    source: {
      name: "US Energy Information Administration, Hourly Electric Grid Monitor (form EIA-930), daily demand, United States Lower 48",
      url: "https://www.eia.gov/electricity/gridmonitor/",
      terms: "US government work. EIA: U.S. government publications are in the public domain and are not subject to copyright protection.",
      termsUrl: "https://www.eia.gov/about/copyrights_reuse.php",
      attribution: "Source: U.S. Energy Information Administration, Hourly Electric Grid Monitor.",
    },
    fetch: { kind: "eia_grid_weekly", from: "2019-01-01" },
    cadence: "Weekly. EIA posts a day's demand the next day; a week prints once its Saturday is in.",
    step: 7,
    baseline: "weekly",
    trailingPartial: 0,
    live: false,
    everyHours: 12,
    window: 2900,
    // Read with no key from EIA's Grid Monitor since Dec 14 2026 (energy.ts), so the week has a number to call.
    predict: { on: true },
    linked: ["VST", "CEG", "NRG", "NEE", "DUK", "SO"],
    settlement: {
      grade: "reference",
      why: "The federal energy agency's own total of what the grid operators report. A venue can read the same series through EIA's API.",
      manipulation: "Not practical from outside the grid operators. A grid operator that misreports its hours would move it, and EIA revises such reports.",
      fallback: "A week stays open until all seven of its days are posted. Grid operators revise their hourly reports, and the record keeps each revision beside the original number. A week with a day EIA never posts is void.",
      precision: "Gigawatt hours a day: seven daily totals in megawatt hours summed, divided by seven and by 1,000, rounded to the nearest whole number, half up.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "FORMD",
    slug: "formd",
    lead: true,
    name: "New Form D notices filed with the SEC",
    counts: "New Form D notices filed with the Securities and Exchange Commission in the week, Sunday to Saturday, by the date EDGAR records each filing. A company or fund selling securities privately under Regulation D files a Form D within 15 days of the first sale, so each notice marks a new private raise. Amendments (D/A) do not count. Counted from January 2012.",
    why: "Startups and funds that raise money privately under Regulation D have to tell the SEC, so the notices show private money starting to move. A notice that names several issuers counts once for each.",
    unit: ["notice", "notices"],
    format: "count",
    source: {
      name: "US Securities and Exchange Commission, EDGAR full index by form type, Form D",
      url: "https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data",
      terms: "US government work. The SEC's website notice, under Website Dissemination: information presented on sec.gov is considered public information and may be copied or further distributed. Read at the SEC's posted pace for automated access, with a User-Agent that names Tickerz and a contact.",
      termsUrl: "https://www.sec.gov/about/privacy-information",
    },
    fetch: { kind: "edgar_form_d", from: "2012-01-01" },
    cadence: "Weekly. EDGAR rebuilds the quarter's form index every business night; a week prints the day after its last business day is in, usually Tuesday.",
    step: 7,
    baseline: "weekly",
    record: { id: "accession number in File Name", repeats: "EDGAR lists a notice once for each issuer named on it, and the rule counts every row." },
    trailingPartial: 0,
    live: false,
    everyHours: 12,
    window: 5500,
    predict: { on: true },
    linked: [],
    settlement: {
      grade: "reference",
      why: "The SEC's own index of every filing, read as it stands. A venue can count the same rows itself; Tickerz keeps each week's original number.",
      manipulation: "Costly. Each notice is a federal filing made under the issuer's name; moving a week by 100 takes 100 filings, each a public record the SEC can act on.",
      fallback: "A week stays open until EDGAR's index holds a filing dated after its Saturday. A filing EDGAR adds later raises its week, and the record keeps the revision beside the original number. An index file that cannot be read leaves the week open; a week EDGAR's index never covers is void.",
      precision: "Whole notices, each row of form type D once, by Date Filed as EDGAR records it, Sunday to Saturday.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "NEWBIZ",
    slug: "newbiz",
    lead: true,
    name: "New business applications",
    counts: "Applications for an Employer Identification Number that the Census Bureau's Business Formation Statistics count as business applications, in the week Sunday to Saturday, not seasonally adjusted. Counted from the first week of 2012.",
    why: "Most new companies and employers start with the same tax form, and the government counts them every week.",
    unit: ["application", "applications"],
    format: "count",
    source: {
      name: "US Census Bureau, Business Formation Statistics, weekly business applications (BA_NSA)",
      url: "https://www.census.gov/econ/bfs/data/weekly.html",
      terms: "US government work. The Census Bureau's policy DS027: data and works created by Census Bureau employees generally are not subject to copyright protection within the United States.",
      termsUrl: "https://www2.census.gov/foia/ds_policies/ds027.pdf",
    },
    fetch: { kind: "census_bfs_weekly", from: "2012-01-01" },
    cadence: "Weekly. A week prints the day the Census Bureau posts it, about five weeks after it ends as of December 2026.",
    step: 7,
    baseline: "weekly",
    trailingPartial: 0,
    live: false,
    everyHours: 12,
    window: 5500,
    predict: { on: false, why: "The Bureau posts a week about five weeks after it ends, so the week a call is measured against is long over when its number lands." },
    linked: [],
    settlement: {
      grade: "reference",
      why: "A federal statistical series from administrative records, published by the agency that counts it. A venue can read the file itself; Tickerz keeps each week's original number.",
      manipulation: "Costly. Moving a week by 1,000 takes 1,000 applications for a tax number with the IRS.",
      fallback: "A week prints when the Bureau's file carries it and stays open until then. A number the Bureau revises is kept as a revision beside the original number. A file that cannot be read leaves the week open; a week the Bureau never publishes, or publishes only inside a two-week figure, is void.",
      precision: "Whole applications as the Bureau publishes them, rounded by the Bureau to the nearest ten.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "DEFENSE",
    slug: "defense",
    lead: true,
    name: "Defense contract dollars",
    counts: "Dollars the Department of Defense obligated on contracts in a month: definitive contracts, purchase orders, delivery orders and calls on blanket purchase agreements, net of the amounts taken back. Counted from October 2011.",
    why: "The largest buyer in the federal government reports what it commits on contracts, month by month.",
    unit: ["dollar", "dollars"],
    format: "usd",
    source: {
      name: "USAspending.gov, spending over time, Department of Defense contract awards",
      url: "https://www.usaspending.gov/search",
      terms: "US government work. USAspending.gov: the data on this site is available to copy, adapt, redistribute, or otherwise use for non-commercial or for commercial purposes, subject to the limitation on Dun & Bradstreet data, which covers business names and addresses; a monthly total carries none.",
      termsUrl: "https://www.usaspending.gov/about",
    },
    fetch: { kind: "usaspending_defense", from: "2011-10-01", lagDays: 120 },
    cadence: "Monthly. The federal procurement record publishes the Department's contract actions 90 days after they are reported, so a month prints 120 days after it ends, and later reports move it.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 5600,
    predict: MONTHLY_CALLS_OFF,
    linked: ["LMT", "RTX", "GD", "NOC", "BA", "LHX"],
    settlement: {
      grade: "reference",
      why: "The government's own record of what it committed to spend. A venue can run the same search on USAspending.gov.",
      manipulation: "Not practical from outside the government. A month moves only with the Department's own contract actions; one large action or a correction can move it by billions.",
      fallback: "A month stays open until 120 days after it ends. A contract action reported in the next 12 months moves its month, and the record keeps the revision beside the original number. A month USAspending never answers for is void.",
      precision: "US dollars to the cent, by action date.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "LEMON",
    slug: "lemon",
    lead: true,
    name: "Vehicle recalls opened",
    counts: "Vehicle recall campaigns opened with the National Highway Traffic Safety Administration in a month, by the date NHTSA received the maker's defect report. Each campaign counts once, whatever the number of vehicles it covers; recalls of tires, child seats and loose equipment do not count. Counted from January 2012.",
    why: "A maker of cars, trucks, buses, trailers or motorcycles that finds a safety defect has to tell the government within five working days. The count is how often the industry admits a vehicle was built wrong or out of compliance.",
    unit: ["recall", "recalls"],
    format: "count",
    source: {
      name: "National Highway Traffic Safety Administration, Recalls Data, recall type Vehicle",
      url: "https://datahub.transportation.gov/d/6axg-epim",
      terms: "Public Domain U.S. Government, the dataset's licence on the Department of Transportation's open data portal.",
      termsUrl: "https://www.usa.gov/government-works",
    },
    fetch: {
      kind: "socrata_months",
      from: "2012-01-01",
      lagDays: 30,
      sources: [{ domain: "datahub.transportation.gov", dataset: "6axg-epim", record: { id: "nhtsa_id" }, dateField: "report_received_date", where: "recall_type='Vehicle'" }],
    },
    cadence: "Monthly. NHTSA posts a campaign days or weeks after the report; a month prints 30 days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 5500,
    predict: MONTHLY_CALLS_OFF,
    linked: ["F", "GM", "STLA", "TSLA", "TM", "HMC"],
    settlement: {
      grade: "reference",
      why: "The federal regulator's own list of recall campaigns, read as it stands. A venue can count the same rows itself.",
      manipulation: "Costly. A campaign is a legal filing a maker makes about its own defect.",
      fallback: "A month stays open until 30 days after it ends. A campaign posted later raises its month, and the record keeps the revision beside the original number. A month the data never covers is void.",
      precision: "Whole recall campaigns of type Vehicle, each NHTSA campaign number once, by report received date.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "RECALLED",
    slug: "recalled",
    lead: true,
    name: "Consumer product recalls",
    counts: "Product recalls the US Consumer Product Safety Commission announced in a month, by recall date: toys, furniture, appliances and e-bikes. Each recall number counts once, whatever the units recalled. Cars, food and drugs are other agencies' recalls and do not count. Counted from January 2012.",
    why: "The CPSC oversees thousands of kinds of consumer products, from toys to e-bikes, and posts every recall it announces.",
    unit: ["recall", "recalls"],
    format: "count",
    source: {
      name: "US Consumer Product Safety Commission, Recalls API",
      url: "https://www.cpsc.gov/Recalls/CPSC-Recalls-Application-Program-Interface-API-Information",
      terms: "US government work. The CPSC's API page: the recall information is publicly available to consumers and businesses as well as software and application developers.",
      termsUrl: "https://www.cpsc.gov/Recalls/CPSC-Recalls-Application-Program-Interface-API-Information",
    },
    fetch: { kind: "cpsc_recalls", from: "2012-01-01", lagDays: 3 },
    cadence: "Monthly. The CPSC posts a recall the day it announces it, most weeks on Thursday; a month prints three days after it ends.",
    step: "month",
    baseline: "monthly",
    record: { id: "RecallNumber" },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 5500,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "The agency's own list of the recalls it announced, read as it stands. A venue can read the same list.",
      manipulation: "Costly. A recall is announced by the agency with the company that sold the product.",
      fallback: "A recall the CPSC posts later raises its month, and the record keeps the revision beside the original number. An answer that cannot be read leaves the month open; a month the service never answers for is void.",
      precision: "Whole recalls, each CPSC recall number once, by recall date.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "CLEARED",
    slug: "cleared",
    lead: true,
    name: "FDA medical device clearances",
    counts: "Medical device decisions the Food and Drug Administration made in a month, by decision date: every 510(k) found substantially equivalent to a device already sold, and every De Novo request granted for a new kind of device. One decision can cover several models. Counted from January 2012.",
    why: "Most moderate-risk medical devices need one of these two FDA decisions before they can be sold in the United States.",
    unit: ["clearance", "clearances"],
    format: "count",
    source: {
      name: "US Food and Drug Administration, openFDA device 510(k) endpoint",
      url: "https://open.fda.gov/apis/device/510k/",
      terms: "openFDA's data is public domain, dedicated under Creative Commons CC0 1.0 Universal.",
      termsUrl: "https://open.fda.gov/license/",
    },
    fetch: { kind: "fda_clearances", from: "2012-01-01" },
    cadence: "Monthly. openFDA reloads the decisions about weekly.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 5500,
    predict: MONTHLY_CALLS_OFF,
    linked: ["MDT", "ABT", "SYK", "BSX", "ISRG"],
    settlement: {
      grade: "reference",
      why: "The FDA's own decisions. A venue can count the same records itself.",
      manipulation: "Costly. Each decision follows an FDA review of a maker's submission.",
      fallback: "A month stays open until openFDA reloads 21 days or more after it ends. A decision loaded later raises its month, and the record keeps the revision beside the original number. A month openFDA never covers is void.",
      precision: "Whole decisions, each 510(k) or De Novo number once, by decision date.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "MWH",
    slug: "mwh",
    lead: true,
    name: "Power prices where data centers cluster",
    counts: "The day-ahead wholesale price of electricity for a day, in dollars a megawatt hour, at three trading hubs where data centers cluster: ERCOT's North hub (Dallas-Fort Worth) and Houston hub in Texas, and CAISO's NP15 hub in Northern California. Each hub's price for the day is the mean of its hourly day-ahead prices for that delivery day (24 hours; 23 or 25 on the days the clocks change), as each grid operator publishes them, Central time for ERCOT and Pacific time for CAISO. The three hub prices are averaged with equal weight and rounded to the cent. Prices are set the day before delivery, so a day's price is known before it begins. Counted from the 30 days of files ERCOT keeps on its site when the index started.",
    why: "Power is what a data center pays for after its chips, and these three hubs sit beside some of the largest clusters in Texas and California.",
    unit: ["dollar a megawatt hour", "dollars a megawatt hour"],
    format: "count",
    price: true,
    // A power price can go below zero, where a percent change reads backwards: the move is the difference in dollars.
    moves: "difference",
    decimals: 2,
    constituents: ["ERCOT HB_NORTH", "ERCOT HB_HOUSTON", "CAISO TH_NP15_GEN-APND"],
    source: {
      name: "ERCOT DAM Settlement Point Prices (report 12331) and California ISO OASIS day-ahead LMP (PRC_LMP)",
      url: "https://www.ercot.com/mp/data-products/data-product-details?id=NP4-190-CD",
      terms: "ERCOT's terms: raw data in public portions of its website may be used, reproduced and redistributed in compilations, charts and analyses. California ISO's terms: its materials may be used provided its notices are kept and the California ISO is credited.",
      termsUrl: "https://www.ercot.com/help/terms",
      attribution: "Source: ERCOT. Source: California ISO OASIS.",
    },
    fetch: { kind: "dam_hubs", ercot: ["HB_NORTH", "HB_HOUSTON"], caiso: "TH_NP15_GEN-APND" },
    cadence: "Daily. Both grid operators publish the next day's prices in the early afternoon; a day prints once its date has passed in UTC, a few hours before it ends in Texas and California.",
    step: 1,
    baseline: "daily",
    trailingPartial: 0,
    live: false,
    everyHours: 12,
    window: 30,
    predict: { on: false, why: "Day-ahead prices are published the afternoon before the delivery day, so a call on tomorrow would still be open after its price is public." },
    linked: ["VST", "NRG", "CEG"],
    settlement: {
      grade: "reference",
      why: "Prices the two grid operators publish themselves from their own day-ahead markets. A venue can read the same files; Tickerz fixes the three hubs, the equal weights and the rounding, and keeps each day as it was first published.",
      manipulation: "Expensive. A day-ahead hub price clears a market where generators and buyers trade millions of dollars of power; moving the three-hub mean means moving those markets.",
      fallback: "A day prints when all three hubs have posted it and stays open until then. A day a hub never posts is void; it is never averaged over the other two.",
      precision: "Dollars a megawatt hour to the cent: each hub's mean of its hourly prices, the three hub means averaged with equal weight, rounded half away from zero.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "QUEUE",
    slug: "queue",
    lead: true,
    name: "Wait to connect to the Texas grid",
    counts: "How long large power projects still waiting to connect to ERCOT's grid in Texas have waited, in days: the median, across every large generation project in ERCOT's monthly Generator Interconnection Status report that has an interconnection request number and is not yet approved for energization, of the days from the date its screening study started to the last day of the month the report covers. Power plants and batteries of every fuel count. A project with no screening start date, or with ERCOT's placeholder date of January 1 1900, is left out; With an even count, the two middle waits are averaged and rounded half up. Counted from January 2023.",
    why: "Data centers need new power plants, and in Texas a new plant waits in this line before it can send power to the grid.",
    unit: ["day", "days"],
    format: "count",
    source: {
      name: "ERCOT Generator Interconnection Status report (report 15933), Project Details, Large Gen",
      url: "https://www.ercot.com/mp/data-products/data-product-details?id=PG7-200-ER",
      terms: "ERCOT's terms: raw data in public portions of its website may be used, reproduced and redistributed in compilations, charts and analyses.",
      termsUrl: "https://www.ercot.com/help/terms",
      attribution: "Source: ERCOT.",
    },
    fetch: { kind: "ercot_gis_queue", from: "2023-01-01" },
    cadence: "Monthly. ERCOT posts the report for a month on the first business days of the next.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 1500,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "ERCOT's own monthly report of the projects in its queue and their dates, and a fixed computation anyone can run on the same file. Dates are entered by developers and ERCOT, so a project split in two can lose its start date; the rule leaves those out and fails a month that leaves out more than one in ten.",
      manipulation: "Expensive. Moving the median takes many projects entering or leaving the queue, and each interconnection request carries study fees and financial security.",
      fallback: "A month prints when ERCOT posts its report and stays open until then. A corrected report for the month replaces the reading, and the record keeps the revision beside the number as first published. A month ERCOT never reports is void.",
      precision: "Whole days: the median of the waits, the mean of the middle two rounded half up when the count is even.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "H100",
    slug: "h100",
    lead: true,
    name: "H100 GPU hour list price",
    counts: "The posted list price to rent one NVIDIA H100 80GB GPU for one hour, on demand with no commitment, Linux, before tax, in US dollars: the median of the prices cloud sellers post on their public pricing pages, read once a day. An 8 GPU machine's price is divided by 8. Google Cloud (a3-highgpu-8g, Iowa us-central1), Lambda (NVIDIA HGX H100, 8x) and DigitalOcean (the H100 GPU Droplet) are read every day; Nebius (NVIDIA HGX H100) is read too and counts only when one of the three fails. A day prints only when at least 3 sellers are read. Posted prices, not trades. Counted from December 7 2026.",
    why: "AI compute is rented by the hour, and the sellers post the price where anyone can read it.",
    constituents: ["Google Cloud", "Lambda", "DigitalOcean", "Nebius"],
    unit: ["dollar", "dollars"],
    format: "usd",
    price: true,
    decimals: 2,
    source: {
      name: "Public pricing pages of Google Cloud, Lambda, DigitalOcean and Nebius",
      url: "https://cloud.google.com/products/compute/pricing/accelerator-optimized",
      terms: "Each seller's own public pricing page, read once a day. None of the four grants a licence to reuse its prices and none bars reading them as Tickerz does; DigitalOcean's acceptable use policy bars scraping any content of its services and Nebius's terms bar derivative works of its platform, so settlement on this number needs the sellers' word.",
      termsUrl: "https://www.digitalocean.com/legal/acceptable-use-policy",
    },
    fetch: { kind: "h100_list" },
    cadence: "Daily. Each seller's page is read once a day at 06:40 UTC; the day is the UTC day of the read.",
    step: 1,
    baseline: "daily",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 400,
    predict: { on: false, why: "A posted price is public the moment a seller changes it, and the price read in the morning is almost always the one already posted when calls close, so there is nothing left to call." },
    linked: ["NVDA", "GOOGL", "DOCN", "NBIS", "CRWV"],
    settlement: {
      grade: "display",
      why: "List prices that each seller sets for itself, read from pages that grant no licence to reuse them. The median of three means no one seller moves the number alone, but a posted price is cheap to change and is not a trade. Shown, not settled on.",
      manipulation: "Cheap for two sellers acting together, or for one seller whose price is the middle one: changing the number on a pricing page costs nothing. One seller at either end moves nothing until its price crosses the middle one.",
      fallback: "A day prints from the first good read of that UTC day, with the three core sellers, or two of them and Nebius. With fewer than three the day stays open and the pages are read again on a later run that day; a day with no good read is void. It is never carried forward from the day before and the remaining sellers are never reweighted.",
      precision: "US dollars per GPU hour: each seller's posted on demand price, an 8 GPU machine's divided by 8, then the median of the three sellers used, rounded to the cent, half up.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "PERM",
    slug: "perm",
    lead: true,
    name: "Permit filings in New Orleans",
    counts: "Records in the City of New Orleans Permits dataset by the date filed with Safety and Permits. Each dated source row counts once, from January 2026.",
    why: "Permit filings give a day-by-day view of work going through the city's permits office.",
    unit: ["permit filing", "permit filings"],
    format: "count",
    source: {
      name: "City of New Orleans, Permits",
      url: "https://data.nola.gov/d/rcm3-fn58",
      terms: "Creative Commons CC0 1.0 Universal public domain dedication.",
      termsUrl: "https://creativecommons.org/publicdomain/zero/1.0/legalcode",
    },
    fetch: { kind: "typeshi_rows", rule: "PERM", historyBefore: "2026-12-10" },
    close: false,
    cadence: "Daily, by the city's filing date. The two most recent reported days stay open.",
    step: 1,
    baseline: "daily",
    trailingPartial: 2,
    // Row creation times read Dec 22 2026: 25 of Nov 26's 28 rows were added 22 days later. Replaying every daily read
    // from Aug 1 to Dec 21 with this rule, 45 days still held real rises and 120 held none.
    lateRows: { days: 120, id: "numstring" },
    live: false,
    everyHours: 24,
    window: 370,
    predict: { on: false, why: "This index is for reading. Calls are closed." },
    linked: [],
    settlement: {
      grade: "display",
      why: "The city's records can change after filing. Display only.",
      manipulation: "One additional record changes its filing day's count by one.",
      fallback: "The two most recent reported days stay open. A date the source never reports is void.",
      precision: "Whole source rows by the city's filing date, counted with the typeshi rule.", // tock's old name: these words are in the rule hash
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "STRPA",
    slug: "strpa",
    lead: true,
    name: "New Orleans short-term rental filings",
    counts: "Records in the City of New Orleans Short-Term Rental Permit Applications dataset by application date. Each dated source row counts once, from January 2026.",
    why: "The applications show how often properties enter the city's short-term rental permit process.",
    unit: ["permit application", "permit applications"],
    format: "count",
    source: {
      name: "City of New Orleans, Short-Term Rental Permit Applications",
      url: "https://data.nola.gov/d/en36-xvxg",
      terms: "Creative Commons CC0 1.0 Universal public domain dedication.",
      termsUrl: "https://creativecommons.org/publicdomain/zero/1.0/legalcode",
    },
    fetch: { kind: "typeshi_rows", rule: "STRPA", historyBefore: "2026-12-10" },
    close: false,
    cadence: "Daily, by the city's application date. The two most recent reported days stay open.",
    step: 1,
    baseline: "daily",
    record: { id: "reference_code" },
    trailingPartial: 2,
    live: false,
    everyHours: 24,
    window: 370,
    predict: { on: false, why: "This index is for reading. Calls are closed." },
    linked: [],
    settlement: {
      grade: "display",
      why: "The city's application records can change after filing. Display only.",
      manipulation: "One additional record changes its application day's count by one.",
      fallback: "The two most recent reported days stay open. A date the source never reports is void.",
      precision: "Whole source rows by the city's application date, counted with the typeshi rule.", // tock's old name: these words are in the rule hash
      version: RULEBOOK_VERSION,
    },
  },
  ...EDGAR_INDICES,
  // The world batch (Dec 14 2026): original publishers the board had not read. Leads from one Exa Agent run; every
  // source, its terms and its numbers read again on the publisher's own site (docs/Source Contracts World Indexes 2026-12-14.md).
  {
    ticker: "TARIFF",
    slug: "tariff",
    lead: true,
    name: "Tariffs the US collects",
    counts: "Customs duties the US Treasury received in a month before refunds, in dollars and cents, as the Monthly Treasury Statement reports them. Counted from March 2015, where the API's table starts.",
    why: "What importers paid at the border, from the Treasury's own monthly books.",
    unit: ["US dollar", "US dollars"],
    format: "usd",
    decimals: 2,
    source: {
      name: "U.S. Treasury, Bureau of the Fiscal Service, Monthly Treasury Statement, table 4, Customs Duties, gross receipts",
      url: "https://fiscaldata.treasury.gov/datasets/monthly-treasury-statement/receipts-of-the-u-s-government",
      terms: "Fiscal Data: free, without restriction, to copy, adapt and redistribute, commercially or not.",
      termsUrl: "https://fiscaldata.treasury.gov/api-documentation/",
      attribution: "Source: U.S. Department of the Treasury, Bureau of the Fiscal Service, Fiscal Data.",
    },
    fetch: { kind: "fiscal_month", dataset: "v1/accounting/mts/mts_table_4", filter: "classification_desc:eq:Customs Duties", field: "current_month_gross_rcpt_amt", scale: 1, decimals: 2, from: "2015-03-01" },
    cadence: "Monthly. The Monthly Treasury Statement comes out on about the eighth business day of the next month.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 4400,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "The Treasury's own monthly statement, published on a schedule. A figure it corrects later is kept beside the first.",
      manipulation: "Not practical. Moving it means moving what the country's importers pay.",
      fallback: "A month prints when the statement posts it. If it posts nothing, the month stays open. A month it never posts is void.",
      precision: "Dollars and cents, the field current_month_gross_rcpt_amt on the month's one Customs Duties row.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "REFUNDS",
    slug: "refunds",
    lead: true,
    name: "Tariffs the US pays back",
    counts: "Customs duties the US Treasury refunded in a month, in dollars and cents, as the Monthly Treasury Statement reports them. Counted from March 2015, where the API's table starts.",
    why: "The other side of the tariff ledger: money the Treasury returns to importers.",
    unit: ["US dollar", "US dollars"],
    format: "usd",
    decimals: 2,
    source: {
      name: "U.S. Treasury, Bureau of the Fiscal Service, Monthly Treasury Statement, table 4, Customs Duties, refunds",
      url: "https://fiscaldata.treasury.gov/datasets/monthly-treasury-statement/receipts-of-the-u-s-government",
      terms: "Fiscal Data: free, without restriction, to copy, adapt and redistribute, commercially or not.",
      termsUrl: "https://fiscaldata.treasury.gov/api-documentation/",
      attribution: "Source: U.S. Department of the Treasury, Bureau of the Fiscal Service, Fiscal Data.",
    },
    fetch: { kind: "fiscal_month", dataset: "v1/accounting/mts/mts_table_4", filter: "classification_desc:eq:Customs Duties", field: "current_month_refund_amt", scale: 1, decimals: 2, from: "2015-03-01" },
    cadence: "Monthly. The Monthly Treasury Statement comes out on about the eighth business day of the next month.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 4400,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "The Treasury's own monthly statement, published on a schedule. A figure it corrects later is kept beside the first.",
      manipulation: "Not practical. Refunds follow the customs process and the courts, not one party.",
      fallback: "A month prints when the statement posts it. If it posts nothing, the month stays open. A month it never posts is void.",
      precision: "Dollars and cents, the field current_month_refund_amt on the month's one Customs Duties row.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "EUROCASH",
    slug: "eurocash",
    lead: true,
    name: "Euro banknotes in circulation",
    counts: "The number of euro banknotes in circulation at the end of the month, all denominations and series, as the European Central Bank reports it: notes put out by the Eurosystem less notes destroyed and less the national central banks' own stocks (ECB Data Portal, series BKN.M.U2.NC10.B.ALLD.AS.S.Q, published in thousands).",
    why: "Euro area cash, counted in notes by the central bank that issues them.",
    unit: ["banknote", "banknotes"],
    format: "count",
    source: {
      name: "European Central Bank, Data Portal, banknotes in net circulation, euro area, all denominations, number",
      url: "https://data.ecb.europa.eu/data/datasets/BKN/BKN.M.U2.NC10.B.ALLD.AS.S.Q",
      terms: "ESCB statistics: free reuse, commercial or not, with the source quoted and the statistics not modified.",
      termsUrl: "https://www.ecb.europa.eu/stats/ecb_statistics/governance_and_quality_framework/html/usage_policy.en.html",
      attribution: "Source: ECB statistics.",
    },
    fetch: { kind: "ecb_month", flow: "BKN", key: "M.U2.NC10.B.ALLD.AS.S.Q", from: "2002-01-01" },
    cadence: "Monthly. The ECB posts a month in the first weeks of the next.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 9200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "A central bank's own count of its notes, published on a schedule. A figure it revises is kept beside the first.",
      manipulation: "Not practical. Moving it means moving the cash of the euro area.",
      fallback: "A month prints when the ECB posts it. A month marked missing stays open. A month it never posts is void.",
      precision: "Whole banknotes: the published value in thousands (UNIT_MULT 3), times 1,000.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "IRISHHOMES",
    slug: "irishhomes",
    lead: true,
    name: "Irish home prices",
    counts: "The Residential Property Price Index for all residential properties in Ireland, 2015 = 100, as the Central Statistics Office computes it each month from the stamp duty returns of market sales.",
    why: "What Irish homes sell for, in the state statistician's own index.",
    unit: ["index point", "index points"],
    format: "count",
    decimals: 1,
    source: {
      name: "Central Statistics Office, Ireland, table HPM09, Residential Property Price Index, National, all residential properties",
      url: "https://data.cso.ie/table/HPM09",
      terms: "CSO statistics are licensed under Creative Commons Attribution 4.0 (CC BY 4.0).",
      termsUrl: "https://www.cso.ie/en/aboutus/whoweare/copyrightpolicy/",
      attribution: "Source: Central Statistics Office, Ireland, table HPM09, licensed under CC BY 4.0.",
    },
    fetch: { kind: "cso_month", table: "HPM09", fixed: { STATISTIC: "HPM09C01", C02803V03373: "-" }, decimals: 1, from: "2005-01-01" },
    cadence: "Monthly. The CSO publishes a month about seven weeks after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 8100,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "A national statistics office's own index, published on a schedule. It revises recent months as late returns arrive; the record keeps each revision.",
      manipulation: "Not practical. Moving it means moving the prices of the country's home sales.",
      fallback: "A month prints when the CSO publishes it. A month it leaves blank stays open. A month it never publishes is void.",
      precision: "The index to one decimal, as published.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "IRISHCARS",
    slug: "irishcars",
    lead: true,
    name: "New cars on Irish roads",
    counts: "New private cars licensed for the first time in Ireland in a month, all makes and models, as the Central Statistics Office counts them from the Department of Transport's vehicle register. Imported used cars are not counted.",
    why: "Ireland's car plates carry the half year, so buyers wait for January and July.",
    unit: ["car", "cars"],
    format: "count",
    source: {
      name: "Central Statistics Office, Ireland, table TEM20, New Private Cars Licensed for the First Time, All models",
      url: "https://data.cso.ie/table/TEM20",
      terms: "CSO statistics are licensed under Creative Commons Attribution 4.0 (CC BY 4.0).",
      termsUrl: "https://www.cso.ie/en/aboutus/whoweare/copyrightpolicy/",
      attribution: "Source: Central Statistics Office, Ireland, table TEM20, licensed under CC BY 4.0.",
    },
    fetch: { kind: "cso_month", table: "TEM20", fixed: { STATISTIC: "TEM20C01", C03398V04090: "ZZZ111" }, decimals: 0, from: "2014-01-01" },
    cadence: "Monthly. The CSO publishes a month in the first two weeks of the next.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 4800,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "A national statistics office's own count from the state vehicle register, published on a schedule. A figure it revises is kept beside the first.",
      manipulation: "Not practical. Moving it means taxing thousands of new cars.",
      fallback: "A month prints when the CSO publishes it. A month it leaves blank stays open. A month it never publishes is void.",
      precision: "Whole cars, as published.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "IRISHMILK",
    slug: "irishmilk",
    lead: true,
    name: "Milk from Ireland's farms",
    counts: "Cows' milk from Irish farms taken in by Ireland's milk processors and co-ops in a month, in litres, as the Central Statistics Office reports it in millions of litres (table AKM01, statistic AKM01C1, Domestic). Imported milk is not counted. Counted from January 2000; the CSO's table starts in 1975.",
    why: "Irish cows graze outdoors and calve in spring, so the country's milk rises several times over from winter to May.",
    unit: ["litre", "litres"],
    format: "count",
    source: {
      name: "Central Statistics Office, Ireland, table AKM01, Intake of Cows Milk by Milk Processors and Co-Ops, Domestic",
      url: "https://data.cso.ie/table/AKM01",
      terms: "CSO statistics are licensed under Creative Commons Attribution 4.0 (CC BY 4.0).",
      termsUrl: "https://www.cso.ie/en/aboutus/whoweare/copyrightpolicy/",
      attribution: "Source: Central Statistics Office, Ireland, table AKM01, licensed under CC BY 4.0.",
    },
    fetch: { kind: "cso_month", table: "AKM01", fixed: { STATISTIC: "AKM01C1", C02156V02599: "01" }, scale: 1e6, decimals: 0, from: "2000-01-01" },
    cadence: "Monthly. The CSO publishes a month about five weeks after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 9900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "A national statistics office's own survey of every processor, published on a schedule. A figure it revises is kept beside the first.",
      manipulation: "Not practical. Moving it means moving the milk of a country's herds.",
      fallback: "A month prints when the CSO publishes it. A month it leaves blank stays open. A month it never publishes is void.",
      precision: "Whole litres: the published millions of litres to one decimal, times 1,000,000.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "ARGCPI",
    slug: "argcpi",
    lead: true,
    name: "Argentina's consumer prices",
    counts: "Argentina's national consumer price index, all items, December 2016 = 100, as Argentina's national statistics institute publishes it each month (Nivel general, region Nacional). Its change from the month before is the monthly inflation rate Argentina quotes.",
    why: "Argentina's monthly inflation, from INDEC.",
    unit: ["index point", "index points"],
    format: "count",
    decimals: 4,
    source: {
      name: "INDEC, Índice de precios al consumidor, nivel general, Nacional (serie_ipc_divisiones)",
      url: "https://www.indec.gob.ar/indec/web/Nivel4-Tema-3-5-31",
      terms: "INDEC publishes its data as open data: anyone may use, reuse and redistribute it for any purpose.",
      termsUrl: "https://www.indec.gob.ar/ftp/cuadros/publicaciones/politica_difusion_indec.pdf",
      attribution: "Source: INDEC, Índice de precios al consumidor.",
    },
    fetch: { kind: "indec_cpi", code: "0", region: "Nacional", decimals: 4, from: "2016-12-01" },
    cadence: "Monthly. INDEC publishes a month in the middle of the next.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "A national statistics institute's own index, published on a set calendar. A figure it revises is kept beside the original number.",
      manipulation: "Not practical. Moving it means moving the prices a country pays.",
      fallback: "A month prints when INDEC publishes it. A month it leaves blank stays open. A month it never publishes is void.",
      precision: "The index as published, up to four decimals.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "UKJOBLESS",
    slug: "ukjobless",
    lead: true,
    name: "UK unemployment rate",
    counts: "The UK unemployment rate for people aged 16 and over, seasonally adjusted, in percent to one decimal, as the Office for National Statistics publishes it (series MGSX). Each figure covers three months and is dated to the middle one: the figure for August is July to September.",
    why: "Britain's headline jobless rate, from the Labour Force Survey.",
    unit: ["percent", "percent"],
    format: "percent",
    source: {
      name: "Office for National Statistics, Labour market statistics (LMS), series MGSX",
      url: "https://www.ons.gov.uk/employmentandlabourmarket/peoplenotinwork/unemployment/timeseries/mgsx/lms",
      terms: "Open Government Licence v3.0: use and re-use freely, commercially or not, with a source accreditation to ONS.",
      termsUrl: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
      attribution: "Source: Office for National Statistics licensed under the Open Government Licence v3.0.",
    },
    fetch: { kind: "ons_month", path: "employmentandlabourmarket/peoplenotinwork/unemployment/timeseries/mgsx/lms", cdid: "MGSX", decimals: 1, from: "2000-01-01" },
    cadence: "Monthly. The ONS publishes the labour market release about six weeks after the three months end.",
    step: "month",
    threeMonths: true,
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 9900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    moves: "difference",
    settlement: {
      grade: "reference",
      why: "A national statistics office's own rate, published on a set calendar. A figure it revises is kept beside the original number.",
      manipulation: "Not practical. Moving it means moving a country's labour market.",
      fallback: "A month prints when the ONS publishes it. A month it leaves blank stays open. A month it never publishes is void.",
      precision: "Percent to one decimal, as published.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "GBONLINE",
    slug: "gbonline",
    lead: true,
    name: "Shopping done online in Britain",
    counts: "Internet sales as a percentage of all retail sales excluding automotive fuel in Great Britain in a month, not seasonally adjusted, as the Office for National Statistics publishes it in its retail sales release (series J4MC).",
    why: "How much of Britain's shopping is done online, from the ONS monthly survey of retailers.",
    unit: ["percent", "percent"],
    format: "percent",
    source: {
      name: "Office for National Statistics, Retail sales (DRSI), series J4MC",
      url: "https://www.ons.gov.uk/businessindustryandtrade/retailindustry/timeseries/j4mc/drsi",
      terms: "Open Government Licence v3.0: use and re-use freely, commercially or not, with a source accreditation to ONS.",
      termsUrl: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
      attribution: "Source: Office for National Statistics licensed under the Open Government Licence v3.0.",
    },
    fetch: { kind: "ons_month", path: "businessindustryandtrade/retailindustry/timeseries/j4mc/drsi", cdid: "J4MC", decimals: 1, from: "2006-11-01" },
    cadence: "Monthly. The ONS publishes a month about three weeks after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 7400,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    seasonal: true,
    moves: "difference",
    settlement: {
      grade: "reference",
      why: "A national statistics office's own share, published on a set calendar. A figure it revises is kept beside the original number.",
      manipulation: "Not practical. Moving it means moving what a country buys and where.",
      fallback: "A month prints when the ONS publishes it. A month it leaves blank stays open. A month it never publishes is void.",
      precision: "Percent to one decimal, as published.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "NORHYDRO",
    slug: "norhydro",
    lead: true,
    name: "Norway's hydropower",
    counts: "Electricity Norway's hydropower plants generated in a month, in megawatt hours, as Statistics Norway reports it in its monthly electricity balance (table 14091, Hydro power generation).",
    why: "Most of Norway's electricity comes from its rivers and reservoirs.",
    unit: ["megawatt hour", "megawatt hours"],
    format: "count",
    source: {
      name: "Statistics Norway, table 14091, Electricity balance, Hydro power generation",
      url: "https://www.ssb.no/en/statbank/table/14091",
      terms: "Statistics Norway licenses its content under Creative Commons Attribution 4.0 (CC BY 4.0).",
      termsUrl: "https://www.ssb.no/en/diverse/lisens",
      attribution: "Source: Statistics Norway (SSB), table 14091, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).",
    },
    fetch: { kind: "ssb_month", table: "14091", fixed: { Produk2: "1.1", ContentsCode: "Kraft" }, decimals: 0, from: "2000-01-01" },
    cadence: "Monthly. Statistics Norway publishes a month about six weeks after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 9900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    seasonal: true,
    settlement: {
      grade: "reference",
      why: "A national statistics office's own count, published on a schedule. A figure it revises is kept beside the original number.",
      manipulation: "Not practical. Moving it means moving a country's power plants.",
      fallback: "A month prints when Statistics Norway publishes it. A month it leaves blank stays open. A month it never publishes is void.",
      precision: "Whole megawatt hours, as published.",
      version: RULEBOOK_VERSION,
    },
  },
  // The ninth batch (Dec 7 2026, built on claude/fun-indexes, joined Dec 16 2026): three numbers about daily life
  // nobody keeps as a series. Readers in human.ts and fringe.ts.
  {
    ticker: "LATER",
    slug: "later",
    lead: true,
    name: "Buy now, pay later complaints",
    counts: "Complaints that people file with the Consumer Financial Protection Bureau against four buy now, pay later lenders, Affirm, Klarna, Sezzle and Zip, per week, about any product. Counted by Tickerz from the Bureau's public complaint database by the day each complaint was received. Afterpay has no entry of its own in the database and is not counted. The week runs Sunday to Saturday. A complaint is published once the company answers or after 15 days, so a week prints three weeks after it ends and can still rise.",
    why: "Checkout splits a pair of shoes into four payments. This is the week people tell a federal regulator one of them went wrong.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "Consumer Financial Protection Bureau, Consumer Complaint Database, companies Affirm, Klarna, Sezzle and Zip",
      url: "https://www.consumerfinance.gov/data-research/consumer-complaints/",
      terms: "Public domain (CC0), as the database's own API states.",
    },
    fetch: { kind: "cfpb_weekly", companies: ["Affirm Holdings, Inc", "Klarna AB", "Sezzle Inc.", "Zip Co US Inc."] },
    // The Close carries the CFPB complaint file once, as $BROKE.
    close: false,
    cadence: "Weekly, three weeks late.",
    step: 7,
    baseline: "weekly",
    // The newest three weeks are still filling in: complaints are published after the company answers, or 15 days.
    trailingPartial: 3,
    live: false,
    everyHours: 24,
    window: 700,
    predict: { on: false, why: "A week keeps filling in after it prints, so there is no clean number to call yet." },
    linked: ["AFRM", "KLAR", "SEZL"],
    settlement: {
      grade: "display",
      why: "Anyone can file a complaint, and a week rises after it prints. Shown, not settled on.",
      manipulation: "Cheap in small numbers: a complaint is a web form. Moving a week by much means filing them by the hundred, under a name, with a federal agency.",
      fallback: "If the database says its data is stale, the week stays open. A week that cannot be read is void.",
      precision: "Whole complaints received Sunday to Saturday against the four company names the database uses (Affirm Holdings, Inc; Klarna AB; Sezzle Inc.; Zip Co US Inc.), as the database counts them on the day it is read.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "DOTAI",
    slug: "dotai",
    lead: true,
    name: "Websites ending in .ai",
    counts: "Websites whose address ends in .ai among the 10,000 most visited in Chrome, worldwide, per month. Counted by Tickerz from Google's Chrome UX Report list: a site counts when its address ends in .ai, each name once. .ai is Anguilla's country code, so the rule counts the address, not what the site does: most are AI products, some are not.",
    why: "How much of the busiest web wears a .ai address.",
    unit: ["site", "sites"],
    format: "count",
    source: {
      name: "Google, Chrome UX Report, the 10,000 most visited origins worldwide",
      ...CRUX_SOURCE,
      // No list of sites here: the rule is the address alone, so CRUX_SOURCE's line about Tickerz's list does not apply.
      terms: "Chrome UX Report data is licensed by Google under Creative Commons Attribution 4.0. Tickerz reads the public copy of Google's table at github.com/zakird/crux-top-lists and counts by a fixed rule: hosts ending in .ai.",
    },
    fetch: { kind: "crux_top", list: "dotai", scope: "global", top: 10000 },
    cadence: "Monthly. Chrome publishes a month in the second week of the next.",
    step: "month",
    baseline: "monthly",
    record: { why: "A site counts once, however many of its origins are on Chrome's list." },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Counted by Tickerz from a public Google list by a rule anyone can rerun. The number is small and moves in steps, and the file is read from a public copy that states no licence of its own. Shown, not settled on.",
      manipulation: "Hard. Moving the count means putting another .ai site among the 10,000 most visited in Chrome.",
      fallback: "Until the file is up the month stays open. A month that never lands is void.",
      precision: "Whole names ending in .ai with at least one origin in the top 10,000 bucket. A name is the host's last two labels, or the last three under com.ai, net.ai, org.ai and off.ai.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "NOHEAT",
    slug: "noheat",
    lead: true,
    name: "No heat complaints in New York",
    counts: "Complaints made to New York City's 311 line in a month that a home has no heat or no hot water (311's HEAT/HOT WATER type, either spelling), by the date each was made. Counted from January 2020, the first month of the city's current 311 file. The file holds some complaints of August to October 2023 twice; the copies are left out. A complaint is a call or a web form, not a cold apartment.",
    why: "From October to May a New York landlord has to keep the heat on. This is how often tenants tell the city it is off.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, complaint type HEAT/HOT WATER or Heat/Hot Water",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: {
      kind: "socrata_months",
      from: "2020-01-01",
      lagDays: 4,
      backfillMonths: 6,
      sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "complaint_type in ('HEAT/HOT WATER', 'Heat/Hot Water')", except: { where: "complaint_type='Heat/Hot Water'", before: "2026-09-01" } }],
      recheck: { from: "2023-08-01", before: "2023-11-01" },
    },
    cadence: "Monthly. 311 posts complaints a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2600,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Complaints, not cold homes: one building can bring many calls. Shown, not settled on.",
      manipulation: "Cheap in small numbers. A complaint is a phone call or a web form.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints of type HEAT/HOT WATER or Heat/Hot Water, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  // Dec 16 2026: three more about daily life from the same two files, the CFPB complaint database and New York's 311.
  {
    ticker: "SCAMMED",
    slug: "scammed",
    lead: true,
    name: "Money transfer scam complaints",
    counts: "Complaints to the Consumer Financial Protection Bureau about money transfers, payment apps and crypto that the filer marked fraud or scam, per month. Counted by Tickerz from the Bureau's public complaint database by the day each complaint was received, from May 2017, the first full month of that product. A complaint is published once the company answers or after 15 days.",
    why: "Sent the money, then found out. This is the month people tell a federal regulator a transfer was a scam.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "Consumer Financial Protection Bureau, Consumer Complaint Database, money transfers marked fraud or scam",
      url: "https://www.consumerfinance.gov/data-research/consumer-complaints/",
      terms: "Public domain (CC0), as the database's own API states.",
    },
    fetch: { kind: "cfpb_monthly", product: "Money transfer, virtual currency, or money service", issue: "Fraud or scam", from: "2017-05-01", lagDays: 21 },
    cadence: "Monthly, three weeks after the month ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3600,
    predict: MONTHLY_CALLS_OFF,
    linked: ["PYPL", "XYZ", "COIN"],
    settlement: {
      grade: "display",
      why: "Anyone can file a complaint, the complainant picks the issue, and a month rises after it prints. Shown, not settled on.",
      manipulation: "Cheap in small numbers: a complaint is a web form. Moving a month by much means filing them by the hundred, under a name, with a federal agency.",
      fallback: "If the database says its data is stale, the month stays open. A month that cannot be read is void.",
      precision: "Whole complaints received in the calendar month with product Money transfer, virtual currency, or money service and issue Fraud or scam, as the database counts them on the day it is read.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "SHARK",
    slug: "shark",
    lead: true,
    name: "Payday and title loan complaints",
    counts: "Complaints that people file with the Consumer Financial Protection Bureau about payday loans, title loans, pawn loans and advances on pay or a tax refund, per week. Counted by Tickerz from the Bureau's public complaint database by the day each complaint was received. Installment loans and personal lines of credit, filed under the same product, are not counted. A complaint is published once the company answers or after 15 days.",
    why: "The loans people take when the money runs out before the month does. This is the week they tell a federal regulator one went wrong.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "Consumer Financial Protection Bureau, Consumer Complaint Database, payday, title, pawn and advance loans",
      url: "https://www.consumerfinance.gov/data-research/consumer-complaints/",
      terms: "Public domain (CC0), as the database's own API states.",
    },
    fetch: {
      kind: "cfpb_weekly",
      // The product was renamed partway through Aug 2023 (the first name before, the second after). Each sub-product is asked under the name it was filed under.
      products: [
        "Payday loan, title loan, or personal loan•Payday loan", "Payday loan, title loan, or personal loan•Title loan", "Payday loan, title loan, or personal loan•Pawn loan",
        "Payday loan, title loan, personal loan, or advance loan•Payday loan", "Payday loan, title loan, personal loan, or advance loan•Title loan", "Payday loan, title loan, personal loan, or advance loan•Pawn loan",
        "Payday loan, title loan, personal loan, or advance loan•Other advances of future income", "Payday loan, title loan, personal loan, or advance loan•Earned wage access", "Payday loan, title loan, personal loan, or advance loan•Tax refund anticipation loan or check",
      ],
    },
    // The Close carries the CFPB complaint file once, as $BROKE.
    close: false,
    cadence: "Weekly, three weeks late.",
    step: 7,
    baseline: "weekly",
    trailingPartial: 3,
    live: false,
    everyHours: 24,
    window: 700,
    predict: { on: false, why: "Late complaints still change the week, so there is no clean number to call yet." },
    linked: ["ENVA", "FCFS"],
    settlement: {
      grade: "display",
      why: "Anyone can file a complaint, and a week rises after it prints. Shown, not settled on.",
      manipulation: "Cheap in small numbers: a complaint is a web form. Moving a week by much means filing them by the hundred, under a name, with a federal agency.",
      fallback: "If the database says its data is stale, the week stays open. A week that cannot be read is void.",
      precision: "Whole complaints received Sunday to Saturday under the product Payday loan, title loan, personal loan, or advance loan (Payday loan, title loan, or personal loan before Sep 2023), sub-products Payday loan, Title loan, Pawn loan, Other advances of future income, Earned wage access and Tax refund anticipation loan or check, as the database counts them on the day it is read.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "PARTY",
    slug: "party",
    lead: true,
    name: "Loud party complaints in New York",
    counts: "Complaints made to New York City's 311 line in a month about loud music or a party (descriptor Loud Music/Party), from homes, bars, streets, parks and houses of worship, by the date each was made. Counted from January 2020, the first month of the city's current 311 file. A complaint is a call or a web form, not a party: one party can bring many.",
    why: "How often the neighbors call the city about a party.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, descriptor Loud Music/Party",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: {
      kind: "socrata_months",
      from: "2020-01-01",
      lagDays: 4,
      backfillMonths: 6,
      sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "descriptor='Loud Music/Party'" }],
    },
    cadence: "Monthly. 311 posts complaints a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2600,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Shown, not settled on.",
      manipulation: "Cheap in small numbers: anyone can call 311.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with descriptor Loud Music/Party, any complaint type, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  // The strange numbers batch (Dec 24 2026): five publishers the board had not read, and NOAA's sunspots. Readers in strange.ts.
  {
    ticker: "PAWN",
    slug: "pawn",
    lead: true,
    name: "Pawnshop loans in Singapore",
    counts: "Loans that Singapore's pawnshops made in a month against something left at the shop, which the Registry of Pawnbrokers counts as pledges received. It counts loans, not people. Counted here from January 2000.",
    why: "The registry has counted pawnshop loans every month since 1975.",
    unit: ["loan", "loans"],
    format: "count",
    source: {
      name: "Registry of Pawnbrokers, Pledges At Pawnshops, Monthly, on data.gov.sg",
      url: "https://data.gov.sg/datasets/d_9d2e91a2094615fdbcf4ba558751d506/view",
      terms: "Singapore Open Data Licence 1.0: commercial use allowed with a notice naming the source and the licence.",
      termsUrl: "https://data.gov.sg/open-data-licence",
      attribution: "Contains information from Pledges At Pawnshops, Monthly from data.gov.sg, made available under the terms of the Singapore Open Data Licence version 1.0.",
    },
    fetch: { kind: "sg_pawn", from: "2000-01-01" },
    cadence: "Monthly, often months late and on no fixed day.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 9900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "reference",
      why: "The registry's own count, published by Singapore's Department of Statistics. A figure it revises is kept beside the original number.",
      manipulation: "Expensive. Moving a month one percent takes thousands of extra pledges, each a real loan at a licensed shop.",
      fallback: "A month prints when the registry's table carries it. Until then it stays open. A month it never publishes is void.",
      precision: "Whole pledges received, as published.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "CHESS",
    slug: "chess",
    lead: true,
    name: "Rated chess games on Lichess",
    counts: "Rated standard games in Lichess's export for a month, as Lichess counts them. Casual games and variants are not included. Counted from January 2013, the first export.",
    why: "Every rated game leaves a record, so this is a count and not an estimate.",
    unit: ["game", "games"],
    format: "count",
    source: {
      name: "Lichess, open database, standard rated games",
      url: "https://database.lichess.org/",
      terms: "Lichess releases its database exports under Creative Commons CC0.",
      termsUrl: "https://database.lichess.org/",
      attribution: "Source: Lichess open database, released under CC0.",
    },
    fetch: { kind: "lichess_games", from: "2013-01-01", lagDays: 3 },
    cadence: "Monthly. Lichess adds a month to its list after the month ends; Tickerz reads it three days after.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 9900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "One site's own count of its own games, which its users can add to at will. Shown, not settled on.",
      manipulation: "Cheap per game: playing is free. Moving a month one percent still takes hundreds of thousands of finished games.",
      fallback: "A month prints when Lichess lists its export. Until then it stays open. A month it never lists is void.",
      precision: "Whole games, as Lichess lists them for the month's standard rated export.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "LONGDAY",
    slug: "longday",
    lead: true,
    name: "How far the day runs past 24 hours",
    counts: "How much longer than 24 hours the Earth's day was, on average over a month, in milliseconds. Below zero, the days ran short. Averaged by Tickerz from the length of day the US Naval Observatory publishes for each day in IERS Bulletin A. A month prints once every one of its days is measured; predicted days are never used. Counted here from January 2000.",
    why: "Winds, tides and the Earth's core speed the planet up and slow it down.",
    unit: ["millisecond", "milliseconds"],
    format: "count",
    decimals: 2,
    source: {
      name: "US Naval Observatory, IERS Bulletin A, finals2000A.data, length of day",
      url: "https://maia.usno.navy.mil/products/daily.htm",
      terms: "US government work. The Observatory's page: \"Approved for public release: distribution unlimited.\"",
      termsUrl: "https://maia.usno.navy.mil/products/daily.htm",
      attribution: "Source: US Naval Observatory, IERS Rapid Service/Prediction Center.",
    },
    fetch: { kind: "usno_lod", from: "2000-01-01" },
    cadence: "Monthly, from a file the Observatory updates about once a week. A month prints within about two weeks of its end.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    moves: "difference",
    scale: "signed",
    reviseHold: 0.1,
    everyHours: 24,
    window: 9900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "The Observatory's recent days are rapid values it still refines. Shown, not settled on; a revision is kept beside the original number.",
      manipulation: "Not practical. It means changing how fast the Earth turns, or the measurements of observatories around the world.",
      fallback: "A month prints when the file carries a measured value for every day in it. Until then it stays open. A month that never fills is void.",
      precision: "Milliseconds to two decimals: the mean of the daily values, half away from zero.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "MORNING",
    slug: "morning",
    lead: true,
    name: "When Britain's morning electricity demand is halfway up",
    counts: "The time, UK clock, when Britain's electricity demand is halfway from its overnight low to its morning high, on a month's median weekday. Worked out by Tickerz from Elexon's half hourly demand on the transmission system. The low is the lowest half hour before 6 am, the high the highest after it, to noon. Weather, industry and rooftop solar move it, so it is not when people wake up. Counted from January 2018.",
    why: "The grid has to be ready for this climb every working day.",
    unit: ["minute after midnight", "minutes after midnight"],
    format: "count",
    source: {
      name: "Elexon, BMRS, initial demand outturn by half hour",
      url: "https://bmrs.elexon.co.uk/demand-outturn",
      terms: "Elexon's BMRS data licence: a worldwide, royalty-free, perpetual licence to use the data, with its attribution statement.",
      termsUrl: "https://www.elexon.co.uk/bsc/data/balancing-mechanism-reporting-agent/copyright-licence-bmrs-data/",
      attribution: "Contains BMRS data © Elexon Limited copyright and database right [year].",
    },
    fetch: { kind: "elexon_morning", from: "2018-01-01", lagDays: 3 },
    cadence: "Monthly. Elexon posts each half hour as it ends; a month prints three days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    moves: "difference",
    scale: "clock",
    reviseHold: 10,
    everyHours: 24,
    window: 9900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Tickerz's own reading of public half hourly figures, true to a few minutes at best. Shown, not settled on.",
      manipulation: "Not practical. It means moving when a whole country switches on, on most weekdays of a month.",
      fallback: "A month prints with at least 15 weekdays complete in Elexon's data. Until then it stays open. A month that never reaches 15 is void.",
      precision: "Whole minutes after midnight, the median over the month's weekdays, read on a straight line between half hours. Public holidays count as weekdays; a day with half hours missing does not count.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "SUNSPOT",
    slug: "sunspot",
    lead: true,
    name: "Sunspot number, counted by NOAA",
    counts: "The monthly mean of the sunspot number that NOAA's Space Weather Prediction Center counts. A sunspot number weighs groups as well as single spots, so it runs higher than the count of spots. It is not the international sunspot number from Brussels, which is a different count. Counted here from January 2000.",
    why: "Spots come and go in a cycle of about eleven years. An active sun brings radio blackouts and northern lights.",
    unit: ["on NOAA's scale", "on NOAA's scale"],
    format: "count",
    decimals: 2,
    source: {
      name: "NOAA Space Weather Prediction Center, observed solar cycle indices, SWPC sunspot number",
      url: "https://www.swpc.noaa.gov/products/solar-cycle-progression",
      terms: "US government work. The National Weather Service: information on its pages is in the public domain unless noted otherwise, free for any lawful purpose.",
      termsUrl: "https://www.weather.gov/disclaimer",
      attribution: "Source: NOAA Space Weather Prediction Center.",
    },
    fetch: { kind: "swpc_sunspots", from: "2000-01-01", lagDays: 5 },
    cadence: "Monthly, read five days after the month ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    moves: "difference",
    everyHours: 24,
    window: 9900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "NOAA calls its newest six months preliminary. Shown, not settled on; a revision is kept beside the original number.",
      manipulation: "Not practical. It means changing the face of the sun, or NOAA's daily count of it.",
      fallback: "A month prints when NOAA's file carries it and five days have passed: NOAA divides by every day of the month, so an unfinished month reads low. Until then it stays open. A month NOAA never fills is void.",
      precision: "NOAA's monthly mean to two decimals, as published.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "STUCK",
    slug: "stuck",
    lead: true,
    name: "Entrapments in New York subway elevators",
    counts: "Entrapments that took an elevator in the New York City subway out of service in a month, as the MTA counts them, added up by Tickerz over every elevator in its file. It counts incidents, not people: one can trap several. Escalators are left out. The subway keeps adding elevators, so a rise is not proof that each one got worse. Counted from January 2015. The MTA's counts step up in January 2017, and its notes do not say why. The MTA has a code for unfounded entrapments and does not say whether these counts include them.",
    why: "For a rider who cannot take the stairs, the elevator is the only way in or out.",
    unit: ["entrapment", "entrapments"],
    format: "count",
    source: {
      name: "Metropolitan Transportation Authority, Subway Elevator and Escalator Availability, on data.ny.gov",
      url: "https://data.ny.gov/d/rc78-7x78",
      terms: "OPEN-NY Terms of Use: a non-exclusive, revocable licence, with no attribution or pre-approval required.",
      termsUrl: "https://data.ny.gov/download/77gx-ii52/application%2Fpdf",
      attribution: "Source: Metropolitan Transportation Authority.",
    },
    fetch: {
      kind: "socrata_months",
      from: "2015-01-01",
      lagDays: 21,
      // One small row a month, so the whole history comes in one query (about a second).
      backfillMonths: 600,
      sources: [{ domain: "data.ny.gov", dataset: "rc78-7x78", dateField: "month", where: "equipment_type='Elevator'", sum: "entrapments", monthly: true }],
    },
    cadence: "Monthly. The MTA adds a month in the weeks after it ends; Tickerz reads it from the 21st day.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 4500,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Shown, not settled on. The MTA says some records for elevators run by third parties are less reliable, and it replaced the whole file once, in August 2023.",
      manipulation: "The MTA keeps the record. An outsider would have to cause an entrapment for each one.",
      fallback: "A month prints when the MTA's file carries it. Until then it stays open. A month it never posts is void.",
      precision: "Whole entrapments, the sum of the entrapments column over rows of equipment type Elevator, one row per elevator per month.",
      version: RULEBOOK_VERSION,
    },
  },
  // The second strange numbers batch (Dec 24 2026). Readers in traces.ts.
  {
    ticker: "DKTECH",
    slug: "dktech",
    lead: true,
    name: "Electricity used by Denmark's telecom and IT companies",
    counts: "The electricity that companies registered in Denmark as telecom, IT or information services used in a month, as an average in megawatts. Averaged by Tickerz from Energinet's hourly figures for industry group JB_JC. The group holds phone companies and software firms as well as data centers, and the file does not split them. Energinet joins groups for privacy when one company uses most of a group's power, so a single company could be more than half of this one. A company that changes its industry code moves the number. A day that averages under half or over twice the month's middle day is taken as broken and left out. A month with under 90% of its hours left does not print. Counted from January 2021.",
    why: "Energinet does not say whether the largest sites, wired straight to the national grid, are in these figures.",
    unit: ["megawatt", "megawatts"],
    format: "count",
    decimals: 1,
    source: {
      name: "Energinet, Energi Data Service, Consumption per DK36/DK19 Industry Code per Hour, group JB_JC",
      url: "https://www.energidataservice.dk/dso-electricity/ConsumptionDK3619IndustryHour",
      terms: "Creative Commons Attribution 4.0. Energinet's terms allow copying, changing and sharing the data, also for commercial purposes, with credit and a note of changes.",
      termsUrl: "https://www.energidataservice.dk/terms-and-conditions",
      attribution: "Source: Energinet (www.energidataservice.dk), CC BY 4.0. Averaged by month by Tickerz.",
    },
    fetch: { kind: "energinet_tech", from: "2021-01-01", lagDays: 16 },
    cadence: "Monthly. Energinet posts each hour 9 to 15 days late, so a month prints 16 days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 4500,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Energinet may change an hour for up to six months. Shown, not settled on; a revision is kept beside the original number.",
      manipulation: "Expensive. Moving a month one percent takes megawatts of extra load, day and night, or a large user changing its industry code.",
      fallback: "A month prints once Energinet's file runs past its end with at least 90% of its hours. Until then it stays open. A month that never gets there is void.",
      precision: "Megawatts to one decimal: the month's megawatt hours over the hours kept, Danish time, half up.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "PLEDGE",
    slug: "pledge",
    lead: true,
    name: "Organ donor pledges in Malaysia",
    counts: "Pledges to donate organs made in Malaysia in a month, as the National Transplant Resource Centre records them. A pledge is a promise, not a donation. Anyone can withdraw one, and a withdrawn pledge leaves the count. Counted from October 2022, the first full month after all pledges went digital on September 6 2022.",
    why: "Pledges come in bursts. One month can bring several times the pledges of the month before.",
    unit: ["pledge", "pledges"],
    format: "count",
    source: {
      name: "National Transplant Resource Centre and Ministry of Health Malaysia, Daily Organ Donation Pledges, on data.gov.my",
      url: "https://data.gov.my/data-catalogue/organ_pledges",
      terms: "Creative Commons Attribution 4.0, named on the dataset's page.",
      termsUrl: "https://creativecommons.org/licenses/by/4.0/",
      attribution: "Source: National Transplant Resource Centre and Ministry of Health Malaysia, data.gov.my, CC BY 4.0. Added up by month by Tickerz.",
    },
    fetch: { kind: "my_pledges", from: "2022-10-01", lagDays: 2 },
    cadence: "Monthly, from a file the government renews every day. A month prints two days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3000,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "A count people can add to at will, and one that falls when pledges are withdrawn. Shown, not settled on; the original number is kept.",
      manipulation: "Cheap. A pledge is free to make, and free to withdraw.",
      fallback: "A month prints when the file carries every day in it. Until then it stays open. A month that never fills is void.",
      precision: "Whole pledges, the sum of the file's daily counts, as they stood when Tickerz read them.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "BEARS",
    slug: "bears",
    lead: true,
    name: "Bear sightings reported in Japan",
    counts: "Bear sightings reported in Japan in a month, as the Ministry of the Environment adds them up from the prefectures. These are reports, not bears: one bear can be seen many times. Each prefecture counts its own way. Hokkaido, home of the brown bear, publishes no count, and Kyushu and Okinawa have no bears. The figures are preliminary. Counted from April 2022.",
    why: "One bad autumn can bring several times the sightings of the last.",
    unit: ["sighting", "sightings"],
    format: "count",
    source: {
      name: "Ministry of the Environment, Japan, bear sightings by prefecture (preliminary), PDF",
      url: "https://www.env.go.jp/nature/choju/effort/effort12/effort12.html",
      terms: "Public Data License 1.0: anyone may copy, adapt and share the content, commercial use included, with the source and a note of what was changed.",
      termsUrl: "https://www.env.go.jp/mail.html",
      attribution: "Source: Ministry of the Environment, Japan, クマの出没情報（速報値） (https://www.env.go.jp/nature/choju/effort/effort12/effort12.html), PDL1.0. Read into a monthly series by Tickerz.",
    },
    fetch: { kind: "jp_bears", from: "2022-04-01" },
    cadence: "Monthly. The ministry aims to post a month at the end of the next one.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3000,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Preliminary counts made differently in each prefecture. Shown, not settled on; a revision is kept beside the original number.",
      manipulation: "Cheap in small numbers. A sighting is a phone call.",
      fallback: "A month prints when the ministry's table carries it, every prefecture that reports has its figure in it and the table adds up. Until then it stays open. A month it never posts is void.",
      precision: "Whole sightings, the table's national row. The months must add up to each year's total, and the prefectures to the nation's.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "STROLL",
    slug: "stroll",
    lead: true,
    name: "Passes at one counter on Zurich's Bahnhofstrasse",
    counts: "Times someone passed the middle laser counter on Zurich's Bahnhofstrasse in a month, in either direction. Passes, not people: someone who walks by twice counts twice. It is one counter, not the whole street. The counter shows zero when it is down, so a month prints only when it counted someone in every hour from 6 am to midnight and the city has verified every hour. Counted from April 2022, after the test run.",
    why: "The counter stops now and then, and a month it missed hours of stays empty.",
    unit: ["pass", "passes"],
    format: "count",
    source: {
      name: "City of Zurich, Urban Development, pedestrian counts on Bahnhofstrasse by hour, Bahnhofstrasse (Mitte)",
      url: "https://data.stadt-zuerich.ch/dataset/hystreet_fussgaengerfrequenzen",
      terms: "Creative Commons Attribution, named in the dataset's own metadata.",
      termsUrl: "https://opendefinition.org/licenses/cc-by/",
      attribution: "Source: Stadt Zürich, Stadtentwicklung, counted by hystreet.com, CC BY. Added up by month by Tickerz.",
    },
    fetch: { kind: "zurich_passes", from: "2022-04-01", lagDays: 2 },
    cadence: "Monthly. The city adds each hour the same day; a month with every hour counted prints two days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3000,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "One private counter that stops now and then and writes zero while it does. Shown, not settled on.",
      manipulation: "Cheap in small numbers. Walking past is free, and one percent of a month is about ten thousand passes.",
      fallback: "A month prints once every hour of it is verified and every hour from 6 am to midnight is above zero. Until then it stays open. A month that never gets there is void.",
      precision: "Whole passes, the sum of the hourly counts at location 329, Zurich time.",
      version: RULEBOOK_VERSION,
    },
  },
  // The third strange numbers batch (Dec 24 2026). Readers in oddities.ts.
  {
    ticker: "GIFT",
    slug: "gift",
    lead: true,
    name: "Gifts to pay down the US public debt",
    counts: "Gifts the US Treasury received in a month to pay down the US public debt, in dollars and cents, as the Bureau of the Fiscal Service totals them. A gift can be money, government bonds or property sold for cash, and it can be left in a will. One large gift can make a month, and the Treasury does not say how many gifts there were. A month posted at zero or below does not print until it rises above zero. Counted from October 2016.",
    why: "One large gift can make a month, so a jump need not mean more givers.",
    unit: ["US dollar", "US dollars"],
    format: "usd",
    decimals: 2,
    source: {
      name: "U.S. Treasury, Bureau of the Fiscal Service, Gift Contributions to Reduce the Public Debt",
      url: "https://fiscaldata.treasury.gov/datasets/gift-contributions-reduce-debt-held-by-public/",
      terms: "Fiscal Data: free, without restriction, to copy, adapt and redistribute, commercially or not.",
      termsUrl: "https://fiscaldata.treasury.gov/api-documentation/",
      attribution: "Source: U.S. Department of the Treasury, Bureau of the Fiscal Service, Fiscal Data.",
    },
    fetch: { kind: "gift_months", from: "2016-10-01" },
    cadence: "Monthly. The Treasury posts a month about five weeks after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 5000,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "One person with a checkbook can move a month. Shown, not settled on; a revision is kept beside the original number.",
      manipulation: "Cheap. A gift of a few hundred dollars moves a small month one percent.",
      fallback: "A month prints when the Treasury posts its total, dated the month's last day and above zero. Until then it stays open. A month that is never posted, or never rises above zero, is void.",
      precision: "Dollars and cents, the field contribution_amt on the month's one row.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "RESCUE",
    slug: "rescue",
    lead: true,
    name: "Animal call-outs of the London Fire Brigade",
    counts: "Incidents involving animals that the London Fire Brigade attended in a month, by the date of the call. One incident counts once, however many animals or fire engines. Not all are rescues: the file also holds other help to animals. Counted from January 2022. The brigade's file starts in 2009 with far fewer a year, and the yearly number kept climbing after 2022. The file gives no reason.",
    why: "Each one takes a fire crew, its engine and their time.",
    unit: ["call-out", "call-outs"],
    format: "count",
    source: {
      name: "London Fire Brigade, animal rescue incidents attended by LFB, on the London Datastore",
      url: "https://data.london.gov.uk/dataset/animal-rescue-incidents-attended-by-lfb-2ogkn",
      terms: "Open Government Licence v3.0: free to copy, adapt and use commercially, with the source acknowledged.",
      termsUrl: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
      attribution: "Source: London Fire Brigade, London Datastore. Contains public sector information licensed under the Open Government Licence v3.0. Counted by month by Tickerz.",
    },
    fetch: { kind: "lfb_animals", from: "2022-01-01" },
    cadence: "Monthly. The brigade posts a month some weeks after it ends, on no fixed day.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    record: { id: "IncidentNumber" },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3000,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Small numbers that anyone can add to with a phone call. Shown, not settled on; a revision is kept beside the original number.",
      manipulation: "Cheap. One or two calls move a month one percent.",
      fallback: "A month prints when the brigade says its file covers it and the file has a call from the month's last four days. Until then it stays open. A month that never gets there is void.",
      precision: "Whole incidents: the file's rows, each with its own incident number, by the month of DateTimeOfCall.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "WOBBLE",
    slug: "wobble",
    lead: true,
    name: "Seconds Britain's grid frequency was out of range",
    counts: "Seconds in a month when the frequency of Great Britain's electricity grid was out of range: below 49.8 or above 50.2 hertz. The target is 50. The range is the one its operator, NESO, calls normal; the legal limits are wider, 49.5 to 50.5 hertz. A second at exactly 49.8 or 50.2 is inside. The seconds are added up over the month and need not follow one another. A month prints only when its file has one reading for every second, in order. Counted by Tickerz from January 2023.",
    why: "Frequency falls when there is more demand for electricity than supply, and rises when there is less.",
    unit: ["second", "seconds"],
    format: "count",
    source: {
      name: "National Energy System Operator (NESO), System Frequency, one reading a second",
      url: "https://www.neso.energy/data-portal/system-frequency-data",
      terms: "NESO Open Data Licence: free to copy, adapt and use commercially, with the credit line it sets.",
      termsUrl: "https://www.neso.energy/data-portal/neso-open-licence",
      attribution: "Supported by National Energy SO Open Data. Counted by month by Tickerz.",
    },
    fetch: { kind: "neso_frequency", from: "2023-01-01" },
    cadence: "Monthly. NESO posts a month's file up to about three weeks after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    fillTo: 44,
    window: 3000,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "The operator replaces a month's file now and then. Shown, not settled on; a revision is kept beside the original number.",
      manipulation: "Expensive. Moving a national grid's frequency takes large amounts of power, and NESO's control room works around the clock to hold it.",
      fallback: "A month prints when NESO's file for it has one reading for each of the month's seconds, in order, from the first to the last. Until then it stays open. A month that never gets there is void.",
      precision: "Whole seconds: the readings strictly below 49.8 or strictly above 50.2 hertz, in GMT months.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "GALLON",
    slug: "gallon",
    lead: true,
    name: "US gas price a gallon",
    counts: "What a gallon of regular gasoline costs on average at US gas stations on a Monday, in dollars, taxes included. The Energy Information Administration asks a sample of stations for their price at 8 a.m. that day and weights each by how much gasoline it sells.",
    why: "Kalshi's gas price markets settle on AAA's average, a different number from this one.",
    unit: ["dollar a gallon", "dollars a gallon"],
    format: "count",
    price: true,
    decimals: 3,
    source: {
      name: "US Energy Information Administration, Weekly U.S. Regular All Formulations Retail Gasoline Prices (series EMM_EPMR_PTE_NUS_DPG, form EIA-878)",
      url: "https://www.eia.gov/dnav/pet/hist/LeafHandler.ashx?n=PET&s=EMM_EPMR_PTE_NUS_DPG&f=W",
      terms: "US government work. EIA: U.S. government publications are in the public domain and are not subject to copyright protection.",
      termsUrl: "https://www.eia.gov/about/copyrights_reuse.php",
      attribution: "Source: U.S. Energy Information Administration ([year]), Weekly U.S. Regular All Formulations Retail Gasoline Prices.",
    },
    fetch: { kind: "eia_gasoline_weekly", from: "1990-08-20" },
    cadence: "Weekly. EIA posts a Monday's price at about 10 a.m. Eastern on Tuesday, or on Wednesday in a week with a government holiday.",
    step: 7,
    // The week is named by the day priced, a Monday.
    weekEnds: 1,
    oneDay: true,
    baseline: "weekly",
    trailingPartial: 0,
    live: false,
    // Not a row of the Close: its rows go on two chains, so one is added on purpose, never by joining the board.
    close: false,
    everyHours: 12,
    // The weekly read window: the shared board has room for no more (homeResilience.test.ts). The years from 1990 are
    // one run of scripts/indices-backfill.ts with WINDOW=14600.
    window: 700,
    // When on, calls on a Monday's price would close six days before it, at 00:00 UTC on the Tuesday.
    predict: { on: false, why: "No forecast of this index has been tested yet, so it takes no calls." },
    linked: ["XOM", "CVX", "VLO", "MPC", "PSX"],
    settlement: {
      grade: "reference",
      why: "The federal energy agency's own weekly survey, published on a schedule since 1990.",
      manipulation: "Not practical. EIA samples about 1,000 stations across the country and weights each by its sales, so moving the average means changing prices at many large stations at 8 a.m. on a Monday.",
      fallback: "A Monday prints when EIA posts it. A Monday EIA marks as having no number stays open, and one it never posts is void. If EIA corrects a price later, the record keeps the correction beside the original number.",
      precision: "Dollars a gallon to three decimals, as EIA publishes it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "LITRE",
    slug: "litre",
    lead: true,
    name: "French petrol price a litre",
    counts: "What a litre of SP95-E10 petrol costs on average in mainland France on a Friday, in euros, taxes included. The ecology ministry works it out from the prices each fuel distributor reports, weighted by the litres sold. Corsica is not counted.",
    why: "A driver in France can compare the price at a station with the country's average.",
    unit: ["euro a litre", "euros a litre"],
    format: "count",
    price: true,
    decimals: 4,
    source: {
      name: "French Ministry for the Ecological Transition (DGEC), Prix des produits pétroliers, Super SP95-E10, prix de vente T.T.C.",
      url: "https://www.ecologie.gouv.fr/politiques-publiques/prix-produits-petroliers",
      terms: "Etalab Open Licence 2.0: the ministry's site may be copied, changed, redistributed and used, with its source and the date of its last update named.",
      termsUrl: "https://www.ecologie.gouv.fr/mentions-legales",
      attribution: "Source: Ministère de la Transition écologique (DGEC), Prix des produits pétroliers, Licence Ouverte Etalab 2.0. Last updated by the source: [updated:litre].",
    },
    fetch: { kind: "dgec_petrol_weekly", from: "2020-01-03" },
    cadence: "Weekly. The ministry posts a Friday's price on the Monday after it.",
    step: 7,
    // The week is named by the day priced, a Friday.
    weekEnds: 5,
    oneDay: true,
    baseline: "weekly",
    trailingPartial: 0,
    live: false,
    // Not a row of the Close, as $GALLON.
    close: false,
    everyHours: 12,
    // As $GALLON. The years from 2020 are the same run of the backfill script.
    window: 700,
    // When on, calls on a Friday's price would close six days before it, at 00:00 UTC on the Saturday.
    predict: { on: false, why: "No forecast of this index has been tested yet, so it takes no calls." },
    linked: [],
    settlement: {
      grade: "display",
      why: "The ministry's own average of what distributors report they charged, in a file anyone can download. The ministry writes each week over the file before it and marks no corrections, so only the record here shows a number as it was first published.",
      manipulation: "Not practical from outside. Each distributor's price is weighted by its share of the market, so only a large one could move the average, by changing what drivers pay or by reporting a wrong price to the state.",
      fallback: "A Friday prints when the ministry posts it. A Friday it leaves blank stays open, and one it never posts is void. If the ministry corrects a price later, the record keeps the correction beside the original number.",
      precision: "Euros a litre to four decimals, as the ministry publishes it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "BENZINA",
    slug: "benzina",
    lead: true,
    name: "Italian petrol price a litre",
    counts: "What a litre of self-service petrol costs on average in Italy over a week, Monday to Sunday, in euros, taxes included. The energy ministry works it out from the average price each oil company reports, weighted by the litres sold the year before. Regional fuel taxes are left out.",
    why: "A driver in Italy can compare the price at a station with the country's average.",
    unit: ["euro a litre", "euros a litre"],
    format: "count",
    price: true,
    decimals: 5,
    source: {
      name: "Italian Ministry of Environment and Energy Security (MASE), Prezzi medi settimanali dei carburanti e combustibili, Benzina",
      url: "https://sisen.mase.gov.it/dgsaie/prezzi-settimanali-carburanti",
      terms: "Italian Open Data Licence (IODL) 2.0: the ministry's data may be copied, changed, redistributed and used, with its source named.",
      termsUrl: "https://sisen.mase.gov.it/dgsaie/open-data",
      attribution: "Source: Ministero dell'ambiente e della sicurezza energetica, Direzione generale fonti energetiche e titoli abilitativi, Prezzi medi settimanali dei carburanti e combustibili, IODL 2.0.",
    },
    fetch: { kind: "mase_petrol_weekly", from: "2020-01-05" },
    cadence: "Weekly. The ministry posts a week, Monday to Sunday, on the Tuesday after it, after noon in Rome.",
    step: 7,
    // The week ends on its Sunday.
    weekEnds: 0,
    baseline: "weekly",
    trailingPartial: 0,
    live: false,
    // Not a row of the Close, as $GALLON.
    close: false,
    everyHours: 12,
    // As $GALLON. The years from 2020 are the same run of the backfill script.
    window: 700,
    predict: { on: false, why: "No forecast of this index has been tested yet, so it takes no calls." },
    linked: [],
    settlement: {
      grade: "display",
      why: "The ministry's own average of what oil companies report they charged, in a file anyone can download. The file is written over each week and marks no corrections, so only the record here shows a number as it was first published.",
      manipulation: "Not practical from outside. Each company's price is weighted by its share of the market, so only a large one could move the average, by changing what drivers pay or by reporting a wrong price to the state.",
      fallback: "A week prints when the ministry posts it. A week it leaves blank stays open, and one it never posts is void. If the ministry corrects a price later, the record keeps the correction beside the original number.",
      precision: "Euros a litre to five decimals. The ministry publishes euros per 1,000 litres to two.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "MODBOT",
    slug: "modbot",
    lead: true,
    name: "Content moderation done by machines",
    counts: "The average platform's share of content moderation decisions made fully by machines, in percent to one decimal. Online platforms, except micro and small companies, must report each decision to restrict something a user posted or listed to the European Commission's DSA Transparency Database, and say whether it was fully automated. Each platform that filed at least 1,000 decisions that day counts once, whatever its size, so the one that files most does not set the number. The shares are what platforms report; the Commission does not check them. Counted by day from January 2025.",
    why: "When a post or a listing is taken down in the EU, all but the smallest platforms have to say whether a machine made the decision.",
    unit: ["percent", "percent"],
    format: "percent",
    moves: "difference",
    source: {
      name: "European Commission, DSA Transparency Database, statements of reasons by day and platform",
      url: "https://transparency.dsa.ec.europa.eu/explore-data/download",
      terms: "Creative Commons Attribution 4.0 (CC BY 4.0): reuse is allowed with credit, and changes must be indicated.",
      termsUrl: "https://transparency.dsa.ec.europa.eu/page/data-license",
      attribution: "Source: European Commission-DG CONNECT, Digital Services Act transparency database, https://doi.org/10.2906/134353607485211, CC BY 4.0. The shares and their average are worked out by Tickerz.",
    },
    fetch: { kind: "dsa_day", from: "2025-01-01", historyBefore: "2026-12-28" },
    cadence: "Daily. The Commission posts a day about nine hours after it ends, and Tickerz reads it the next morning.",
    step: 1,
    baseline: "weekday",
    trailingPartial: 0,
    live: false,
    close: false,
    everyHours: 24,
    // 703 days of 2025 and 2026 print. Four hourly runs fill them, and the next daily ones the months since September 2023.
    fillTo: 690,
    window: 800,
    // Leaving out any one platform moved the average by 1.25 points at most, before rounding, on every day from July to December 2026. A revision past 5 is looked at first.
    reviseHold: 5,
    predict: { on: false, why: "A day lands after calls on it would open, and a day whose totals disagree may never print." },
    linked: ["META", "GOOGL", "AMZN", "PINS", "SNAP"],
    companion: { ticker: "MODBOT.TOTAL", label: "Decisions reported, all platforms", format: "count" },
    settlement: {
      grade: "display",
      why: "Platforms file their own decisions and the Commission does not check them. Shown, not settled on; a revision is kept beside the original number.",
      manipulation: "Possible: a platform writes its own statements. Changing what it reports, one platform can move the average by 5.0 points at most while it stays at 1,000 decisions or more. Leaving one out moved it by at most 1.25 points, before rounding, on any day from July to December 2026.",
      fallback: "A day prints when the Commission's two totals for it agree to 0.1%: the sum of its daily aggregate and the count on its list of daily files. Until then it stays open. A day whose totals never agree is void.",
      precision: "Percent to one decimal. Each platform's share is rounded to a tenth, a half up; the number is the average of those shares, rounded the same way. The platforms are those with at least 1,000 decisions that day, 20 or more of them.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "JINGLE",
    slug: "jingle",
    lead: true,
    name: "Ice cream truck noise complaints in New York",
    counts: "Noise complaints about ice cream trucks made to New York City's 311 line in a month, by the date each was made. In July 2026 the city renamed Noise, Ice Cream Truck (NR4) to Ice Cream Truck. Both are counted. Counted from January 2020, the first month of the city's current 311 file. A complaint is not a truck: one truck can bring many.",
    why: "Ice cream truck noise is something New Yorkers call the city about.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, descriptors for ice cream truck noise",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: { kind: "socrata_months", from: "2020-01-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "descriptor in('Ice Cream Truck', 'Noise, Ice Cream Truck (NR4)')", zeroMonths: ["12", "01", "02"] }] },
    cadence: "Monthly. 311 posts complaints a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Small numbers that anyone can add to with a phone call. Shown, not settled on.",
      manipulation: "Cheap: in winter a few calls move the month.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with descriptor Ice Cream Truck or Noise, Ice Cream Truck (NR4), by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "BARF",
    slug: "barf",
    lead: true,
    name: "Food poisoning reports in New York",
    counts: "Food poisoning reports made to New York City's 311, online or by phone, in a month, by the date each was made. Counted from January 2020, the first month of the city's current 311 file. A report is what someone told the city, not a confirmed case. One report can cover several people.",
    why: "People who think a meal made them sick can tell the city.",
    unit: ["report", "reports"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, complaint type Food Poisoning",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: { kind: "socrata_months", from: "2020-01-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "complaint_type = 'Food Poisoning'" }] },
    cadence: "Monthly. 311 posts reports a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Small numbers that anyone can add to with a call or an online form. Shown, not settled on.",
      manipulation: "Cheap: a few dozen reports move the month.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole reports with complaint type Food Poisoning, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "HONK",
    slug: "honk",
    lead: true,
    name: "Car horn complaints in New York",
    counts: "Noise complaints about car and truck horns made to New York City's 311 line in a month, by the date each was made. Vehicle and business noise filings are both counted. Counted from January 2020, the first month of the city's current 311 file. A complaint is not a honk: one long horn can bring many.",
    why: "A horn is loud enough for New Yorkers to call the city about.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, descriptor Car/Truck Horn",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: { kind: "socrata_months", from: "2020-01-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "descriptor='Car/Truck Horn'" }] },
    cadence: "Monthly. 311 posts complaints a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Anyone can add a complaint. Shown, not settled on.",
      manipulation: "Cheap in small numbers. A complaint is a phone call or a form in the city's app.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with descriptor Car/Truck Horn, under any complaint type, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "BARKING",
    slug: "barking",
    lead: true,
    name: "Barking dog complaints in New York",
    counts: "Noise complaints about barking dogs made to New York City's 311 line in a month, by the date each was made. In July 2026 the city renamed Noise, Barking Dog (NR5) to Dog. Both are counted. Complaints about a dog that are not about noise are left out. Counted from January 2020, the first month of the city's current 311 file. A complaint is not a dog: one dog can bring many.",
    why: "When a dog will not stop barking, some neighbors call the city.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, noise complaints with descriptor Dog or Noise, Barking Dog (NR5)",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: { kind: "socrata_months", from: "2020-01-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "complaint_type='Noise' AND descriptor in('Dog', 'Noise, Barking Dog (NR5)')" }] },
    cadence: "Monthly. 311 posts complaints a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "One neighbor can call many times. Shown, not settled on.",
      manipulation: "Cheap in small numbers. A complaint is a phone call or a form in the city's app.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints of type Noise with descriptor Dog or Noise, Barking Dog (NR5), by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "DRAGRACE",
    slug: "dragrace",
    lead: true,
    name: "Drag racing complaints in New York",
    counts: "Complaints about drag racing made to New York City's 311 line in a month, by the date each was made. Counted from January 2020, the first month of the city's current 311 file. A complaint is not a race: one race can bring many, and a race nobody reports brings none.",
    why: "Street racing is loud enough for New Yorkers to call the city about.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, descriptor Drag Racing",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: { kind: "socrata_months", from: "2020-01-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "descriptor='Drag Racing'" }] },
    cadence: "Monthly. 311 posts complaints a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Small numbers that anyone can add to with a phone call. Shown, not settled on.",
      manipulation: "Cheap in small numbers. A complaint is a phone call or a form in the city's app.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with descriptor Drag Racing, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "PLATES",
    slug: "plates",
    lead: true,
    name: "Covered license plate complaints in New York",
    counts: "Illegal parking complaints about an obscured license plate made to New York City's 311 line in a month, by the date each was made. Counted from August 2023, the first full month of the category in the city's 311 file. Paper license plates are a separate category and are left out. A complaint is not a car: one parked car can bring many.",
    why: "Toll and speed cameras cannot bill a plate they cannot read.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, descriptor License Plate Obscured",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: { kind: "socrata_months", from: "2023-08-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "descriptor='License Plate Obscured'" }] },
    cadence: "Monthly. 311 posts complaints a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Anyone can add a complaint. Shown, not settled on.",
      manipulation: "Cheap in small numbers. A complaint is a phone call or a form in the city's app.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with descriptor License Plate Obscured, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "SCOOTER",
    slug: "scooter",
    lead: true,
    name: "E-scooter parking complaints in Chicago",
    counts: "Complaints about how a shared e-scooter is parked, made to Chicago's 311 service in a month, by the date each was made. Every complaint counts, including those the city marks as duplicates. Counted from May 2022, the first full month of the code in the city's 311 file. A complaint is not a scooter: one scooter can bring many.",
    why: "A scooter left across a sidewalk is in somebody's way.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "City of Chicago, 311 Service Requests, service code ESPC",
      url: "https://data.cityofchicago.org/d/v6vf-nfxy",
      terms: "City of Chicago Data Terms of Use: derivative use is allowed with the city's disclaimer on the page.",
      termsUrl: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
      attribution: "This site provides applications using data that has been modified for use from its original source, www.cityofchicago.org, the official website of the City of Chicago. The City of Chicago makes no claims as to the content, accuracy, timeliness, or completeness of any of the data provided at this site. The data provided at this site is subject to change at any time. It is understood that the data provided at this site is being used at one's own risk.",
    },
    fetch: { kind: "socrata_months", from: "2022-05-01", lagDays: 3, backfillMonths: 6, sources: [{ domain: "data.cityofchicago.org", dataset: "v6vf-nfxy", record: { id: "sr_number" }, dateField: "created_date", where: "sr_short_code='ESPC'" }] },
    cadence: "Monthly. 311 posts complaints within a day; a month prints three days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3000,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "The city marks many as duplicates. Shown, not settled on.",
      manipulation: "Cheap. A complaint is a phone call or a web form, and one ward has made more than half of a month.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with service code ESPC, duplicates included, by created date, Chicago time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "LOST",
    slug: "lost",
    lead: true,
    name: "Things lost in New York taxis",
    counts: "Reports of things lost in a yellow or green taxi, made to New York City's 311 in a month, by the date each was made. Reports the city closes as duplicates count too. Riders who call the taxi's garage instead are not counted, and the city sends Uber and Lyft riders to the company. Counted from January 2020, the first month of the city's current 311 file.",
    why: "People leave wallets, phones and now and then a musical instrument on the back seat.",
    unit: ["report", "reports"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, complaint type Lost Property",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: { kind: "socrata_months", from: "2020-01-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "complaint_type = 'Lost Property'" }] },
    cadence: "Monthly. 311 posts reports a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Small numbers that anyone can add to with a call or an online form. Shown, not settled on.",
      manipulation: "Cheap: a few dozen reports move the month.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole reports with complaint type Lost Property, duplicates included, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "SHAFT",
    slug: "shaft",
    lead: true,
    name: "Elevator complaints in New York",
    counts: "Complaints about elevators in buildings, made to New York City's 311 in a month, by the date each was made. Those the city sends to the Department of Buildings and to the housing department both count. A complaint is not a broken elevator: one elevator can bring many. Subway elevators are not in it. Counted from January 2020, the first month of the city's current 311 file.",
    why: "In a tall building, one broken elevator is everybody's problem.",
    unit: ["complaint", "complaints"],
    format: "count",
    seasonal: true,
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, complaint type Elevator",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: { kind: "socrata_months", from: "2020-01-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "complaint_type in('Elevator', 'ELEVATOR')" }] },
    cadence: "Monthly. 311 posts complaints a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Anyone can add a complaint with a call or an online form. Shown, not settled on.",
      manipulation: "Cheap: a building's tenants can file together.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with complaint type Elevator or ELEVATOR, whichever department takes them, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "YAP",
    slug: "yap",
    lead: true,
    name: "Loud talking complaints in New York",
    counts: "Complaints about people talking loudly, made to New York City's 311 in a month, by the date each was made. Talking on the street, in homes, in bars, in parks and at houses of worship all count. A complaint is not a loud talker: one person can bring many. Counted from January 2020, the first month of the city's current 311 file.",
    why: "In a city this loud, some people still call about the talking.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, descriptor Loud Talking",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: { kind: "socrata_months", from: "2020-01-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "descriptor = 'Loud Talking'" }] },
    cadence: "Monthly. 311 posts complaints a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Anyone can add a complaint with a call or an online form. Shown, not settled on.",
      manipulation: "Cheap: a complaint is a phone call or a web form.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with descriptor Loud Talking under any complaint type, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "TIMBER",
    slug: "timber",
    lead: true,
    name: "Fallen trees reported in New York",
    counts: "Reports of a whole tree fallen down, made to New York City's 311 in a month, by the date each was made. Fallen branches are not counted. A report is not a tree: one tree can bring many. Counted from January 2020, the first month of the city's current 311 file.",
    why: "A bad storm shows up in its month.",
    unit: ["report", "reports"],
    format: "count",
    seasonal: true,
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, complaint type Damaged Tree, descriptor Entire Tree Has Fallen Down",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: { kind: "socrata_months", from: "2020-01-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "complaint_type = 'Damaged Tree' AND descriptor = 'Entire Tree Has Fallen Down'" }] },
    cadence: "Monthly. 311 posts reports a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Anyone can add a report with a call or an online form. Shown, not settled on.",
      manipulation: "Cheap: a report is a phone call or a web form.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole reports with complaint type Damaged Tree and descriptor Entire Tree Has Fallen Down, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "ROBOCALL",
    slug: "robocall",
    lead: true,
    name: "Unwanted call complaints in the US",
    counts: "Complaints about unwanted calls and texts that people file with the Federal Communications Commission in a month, by the date each was made. Robocalls, telemarketing calls and spam texts are all in it. The commission does not check what a complaint says. Counted from November 2016, the first full month of this category. The complaint desk closed in the government shutdowns of January 2019 and October and November 2025, so those months are low.",
    why: "Anyone who gets a call they did not want can tell the FCC.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "Federal Communications Commission, Consumer Complaints Data, issue Unwanted Calls",
      url: "https://opendata.fcc.gov/d/3xyp-aqkj",
      terms: "The commission's open data portal marks this dataset Public Domain U.S. Government.",
      termsUrl: "https://opendata.fcc.gov/d/3xyp-aqkj",
    },
    fetch: { kind: "socrata_months", from: "2016-11-01", lagDays: 5, backfillMonths: 6, sources: [{ domain: "opendata.fcc.gov", dataset: "3xyp-aqkj", record: { id: "id" }, dateField: "date_created", where: "issue = 'Unwanted Calls'" }] },
    cadence: "Monthly. The commission adds complaints daily, a day or two late; a month prints five days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 4200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Anyone can file a complaint online. Shown, not settled on.",
      manipulation: "Cheap: a few hundred complaints move the month.",
      fallback: "If the commission posts nothing for the month, it stays open. A month it never posts is void.",
      precision: "Whole complaints with issue Unwanted Calls, by date created, as the commission records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "POKIES",
    slug: "pokies",
    lead: true,
    name: "Money lost on slot machines in Queensland's clubs and hotels",
    counts: "What players lost on electronic gaming machines in Queensland's clubs and hotels in a month, in Australian dollars. The state's gambling regulator calls it metered win. Casinos are not in it. Counted from July 2004. April, May and June 2020 are blank: the venues were shut.",
    why: "Australians call them pokies.",
    unit: ["Australian dollar", "Australian dollars"],
    format: "count",
    source: {
      name: "Queensland Office of Liquor and Gaming Regulation, Total Queensland Gaming Machine Data",
      url: "https://www.data.qld.gov.au/dataset/total-queensland-gaming-machine-data",
      terms: "Creative Commons Attribution 3.0 Australia: commercial use allowed with credit.",
      termsUrl: "https://creativecommons.org/licenses/by/3.0/au/",
      attribution: "Source: State of Queensland, Total Queensland Gaming Machine Data, CC BY 3.0 AU, adapted by Tickerz.",
    },
    fetch: { kind: "qld_pokies", from: "2004-07-01" },
    cadence: "Monthly, about two weeks after the month ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 8700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "The regulator's own total. Shown, not settled on.",
      manipulation: "Expensive. Moving a month one percent takes millions of dollars in real losses.",
      fallback: "A month prints when the state's file carries it. Until then it stays open. A month it never publishes is void.",
      precision: "Metered win as published, rounded to the whole Australian dollar.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "PYRAMID",
    slug: "pyramid",
    lead: true,
    name: "Visitors to Chichén Itzá",
    counts: "Visits to the ruins of Chichén Itzá in Mexico in a month, national and foreign added together, from the country's archaeology institute. A person who comes twice is in the total twice. Counted from January 2012: the institute's file repeats whole months in 2010 and 2011. April to August 2020, when the site was closed, are left out.",
    why: "The most visited ruin in Mexico's own count in 2024 and 2025.",
    unit: ["visitor", "visitors"],
    format: "count",
    seasonal: true,
    source: {
      name: "Instituto Nacional de Antropología e Historia, Visitantes a zonas arqueológicas",
      url: "https://www.datos.gob.mx/dataset/visitantes_zonas_arqueologicas",
      terms: "Creative Commons Attribution 4.0: commercial use allowed with credit.",
      termsUrl: "https://creativecommons.org/licenses/by/4.0/",
      attribution: "Source: INAH, Visitantes a zonas arqueológicas, CC BY 4.0, adapted by Tickerz.",
    },
    fetch: { kind: "inah_zone", key: "3110008", from: "2012-01-01" },
    cadence: "Monthly, two to six weeks after the month ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 5900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "The institute's own count. Shown, not settled on.",
      manipulation: "Expensive. Moving a month one percent takes about a thousand extra visits or more.",
      fallback: "A month prints when the institute's file carries it. Until then it stays open. A month it never publishes is void.",
      precision: "National plus foreign visitors at site 3110008, as published.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "BLOOD",
    slug: "blood",
    lead: true,
    name: "Blood donations at Malaysia's main sites",
    counts: "Blood donations made in a month at the 22 main donation sites in Malaysia that report to the national blood bank system. The Ministry of Health says these sites take about 80% of the country's donations. It counts donations, not people. Counted from July 2019, the first month all 22 took donations steadily.",
    why: "Giving can nearly stop for a day at Hari Raya.",
    unit: ["donation", "donations"],
    format: "count",
    source: {
      name: "Ministry of Health Malaysia, National Blood Centre, Daily Blood Donations, on data.gov.my",
      url: "https://data.gov.my/data-catalogue/blood_donations",
      terms: "Creative Commons Attribution 4.0: commercial use allowed with credit.",
      termsUrl: "https://creativecommons.org/licenses/by/4.0/",
      attribution: "Source: Ministry of Health Malaysia, Daily Blood Donations by Blood Group, on data.gov.my, CC BY 4.0, adapted by Tickerz.",
    },
    fetch: { kind: "my_blood", from: "2019-07-01", lagDays: 5 },
    cadence: "Daily at the source. A month prints five days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3400,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "The ministry's own daily count. Shown, not settled on.",
      manipulation: "Expensive. Moving a month one percent takes about 500 extra donations.",
      fallback: "A month prints when the ministry's file has every day of it. Until then it stays open. A month it never completes is void.",
      precision: "Whole donations, all blood types, summed over the days of the month.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "TOLL",
    slug: "toll",
    lead: true,
    name: "Vehicle entries to Manhattan's congestion zone",
    counts: "Vehicle entries to Manhattan's congestion zone in a month, as the Metropolitan Transportation Authority's toll readers count them. Cars, taxis, trucks, buses and motorcycles are all in it. One vehicle can come in many times. Counted from February 2025, the first full month of the toll.",
    why: "The count starts with the toll, so it has no month from before it.",
    unit: ["entry", "entries"],
    format: "count",
    source: {
      name: "Metropolitan Transportation Authority, Congestion Relief Zone Vehicle Entries, on data.ny.gov",
      url: "https://data.ny.gov/d/t6yz-b64h",
      terms: "OPEN-NY Terms of Use: a non-exclusive, revocable licence, with no attribution or pre-approval required.",
      termsUrl: "https://data.ny.gov/download/77gx-ii52/application%2Fpdf",
      attribution: "Source: Metropolitan Transportation Authority.",
    },
    fetch: { kind: "socrata_months", from: "2025-02-01", lagDays: 19, backfillMonths: 6, sources: [{ domain: "data.ny.gov", dataset: "t6yz-b64h", dateField: "toll_date", where: "crz_entries IS NOT NULL", sum: "crz_entries" }] },
    cadence: "Weekly at the source, about a week late. A month prints from nineteen days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3000,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "The agency's own count from its toll readers. Shown, not settled on.",
      manipulation: "Expensive. Moving a month one percent takes well over a hundred thousand extra trips.",
      fallback: "If the agency posts nothing for the month, it stays open. A month it never posts is void.",
      precision: "Entries to the zone (crz_entries), every crossing and vehicle class, by toll date. Vehicles that stay on the excluded roadways are not in it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "HYDRANT",
    slug: "hydrant",
    lead: true,
    name: "Blocked hydrant complaints in New York",
    counts: "Complaints about vehicles parked at a fire hydrant, made to New York City's 311 in a month, by the date each was made. A complaint is not a parked car: one car can bring many. Counted from January 2020, the first month of the city's current 311 file.",
    why: "Firefighters need the hydrant that somebody parked at.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, descriptor Blocked Hydrant",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: { kind: "socrata_months", from: "2020-01-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "descriptor='Blocked Hydrant'" }] },
    cadence: "Monthly. 311 posts complaints a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Anyone can add a complaint with a call or an online form. Shown, not settled on.",
      manipulation: "The count is in the thousands, so moving a month takes many complaints.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with descriptor Blocked Hydrant, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "BIKELANE",
    slug: "bikelane",
    lead: true,
    name: "Blocked bike lane complaints in New York",
    counts: "Complaints about vehicles parked in a bike lane, made to New York City's 311 in a month, by the date each was made. A complaint is not a parked car: one car can bring many. Counted from January 2020, the first month of the city's current 311 file.",
    why: "A car in the bike lane puts the rider in traffic.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, descriptor Blocked Bike Lane",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: { kind: "socrata_months", from: "2020-01-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "descriptor='Blocked Bike Lane'" }] },
    cadence: "Monthly. 311 posts complaints a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Anyone can add a complaint with a call or an online form. Shown, not settled on.",
      manipulation: "Cheap: a few hundred complaints move the month.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with descriptor Blocked Bike Lane, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "DRIVEWAY",
    slug: "driveway",
    lead: true,
    name: "Blocked driveway complaints in New York",
    counts: "Complaints about vehicles blocking all or part of a driveway, made to New York City's 311 in a month, by the date each was made. A complaint is not a parked car: one car can bring many. Counted from January 2020, the first month of the city's current 311 file.",
    why: "Somebody parked, and somebody else cannot get out.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, complaint type Blocked Driveway",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: { kind: "socrata_months", from: "2020-01-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "complaint_type='Blocked Driveway'" }] },
    cadence: "Monthly. 311 posts complaints a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Anyone can add a complaint with a call or an online form. Shown, not settled on.",
      manipulation: "The count is in the thousands, so moving a month takes many complaints.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with complaint type Blocked Driveway, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "MOLD",
    slug: "mold",
    lead: true,
    name: "Mold complaints about homes in New York",
    counts: "Complaints about mold in residential buildings, made to New York City's 311 in a month and sent to the housing department, by the date each was made. A complaint is what someone reported, not mold the city confirmed. Counted from November 2023: the city's file holds many complaints from the two months before twice.",
    why: "Mold in a rental is the landlord's to fix, and 311 is where the tenant asks.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "NYC Open Data, 311 Service Requests from 2020 to present, descriptor Mold",
      url: "https://data.cityofnewyork.us/d/erm2-nwe9",
      terms: "NYC Open Data. The city says there are no restrictions on the use of Open Data.",
      termsUrl: "https://www.nyc.gov/opendata/get-started/FAQs",
    },
    fetch: { kind: "socrata_months", from: "2023-11-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.cityofnewyork.us", dataset: "erm2-nwe9", record: { id: "unique_key" }, dateField: "created_date", where: "descriptor in('MOLD', 'Mold')" }] },
    cadence: "Monthly. 311 posts complaints a day or two late; a month prints four days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Anyone can add a complaint with a call or an online form. Shown, not settled on.",
      manipulation: "Cheap: a few hundred complaints move the month.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with descriptor Mold or MOLD, by created date, New York time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "SPLINT",
    slug: "splint",
    lead: true,
    name: "Injured animal reports in Chicago",
    counts: "Reports of an injured animal made to Chicago's 311 service in a month, by the date each was made. Every report counts, including those the city marks as duplicates. A report is not an animal: one animal can bring many. Counted from March 2019, the first full month of the code in the city's 311 file.",
    why: "Someone saw a hurt animal and asked the city for help.",
    unit: ["report", "reports"],
    format: "count",
    source: {
      name: "City of Chicago, 311 Service Requests, service code EAQ",
      url: "https://data.cityofchicago.org/d/v6vf-nfxy",
      terms: "City of Chicago Data Terms of Use: derivative use is allowed with the city's disclaimer on the page.",
      termsUrl: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
      attribution: "This site provides applications using data that has been modified for use from its original source, www.cityofchicago.org, the official website of the City of Chicago. The City of Chicago makes no claims as to the content, accuracy, timeliness, or completeness of any of the data provided at this site. The data provided at this site is subject to change at any time. It is understood that the data provided at this site is being used at one's own risk.",
    },
    fetch: { kind: "socrata_months", from: "2019-03-01", lagDays: 3, backfillMonths: 6, sources: [{ domain: "data.cityofchicago.org", dataset: "v6vf-nfxy", record: { id: "sr_number" }, dateField: "created_date", where: "sr_short_code='EAQ'" }] },
    cadence: "Monthly. 311 posts reports within a day; a month prints three days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Small numbers that anyone can add to with a call or an online form. Shown, not settled on.",
      manipulation: "Cheap: a few dozen reports move the month.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole reports with service code EAQ, duplicates included, by created date, Chicago time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "BOLT",
    slug: "bolt",
    lead: true,
    name: "Lightning seen from space",
    counts: "Lightning flashes NOAA's GOES-19 satellite saw in a UTC day, over the Atlantic and most of North and South America. A flash can stay in the clouds or hit the ground. The camera sees about four in five. Counted from June 2026.",
    why: "Storms make lightning, so a stormy day over the Americas shows up as a high number.",
    unit: ["flash", "flashes"],
    format: "count",
    source: {
      name: "NOAA, GOES-19 Geostationary Lightning Mapper, counted by Tickerz in tickerz-open",
      url: "https://registry.opendata.aws/noaa-goes/",
      terms: "NOAA data, open to the public. The count is Tickerz's own, made from NOAA's files.",
      termsUrl: "https://registry.opendata.aws/noaa-goes/",
      attribution: "Counted by Tickerz from NOAA GOES-19 data. NOAA has not reviewed or endorsed it.",
    },
    fetch: { kind: "senses_day", file: "bolt", column: "flashes" },
    cadence: "Daily, about two and a half hours after the UTC day ends.",
    step: 1,
    baseline: "daily",
    close: false,
    trailingPartial: 0,
    live: false,
    everyHours: 6,
    window: 370,
    predict: { on: false, why: "This index is for reading. Calls are closed." },
    linked: [],
    settlement: {
      grade: "display",
      why: "The camera misses some flashes and reports some that are glare. Shown, not settled on.",
      manipulation: "Not practical: it would take a storm.",
      fallback: "A day waits open until tickerz-open's job has counted it. A day with fewer than 4,277 of its 4,320 files is void.",
      precision: "Whole flashes in GOES-19's lightning files (GLM-L2-LCFA) whose start time is in the UTC day.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "THRUM",
    slug: "thrum",
    lead: true,
    name: "Ground shaking at one Los Angeles station",
    counts: "Up and down ground speed at one Los Angeles seismometer, station USC, at 4 to 14 hertz. The day's number is its median minute from 8 am to 4 pm, in nanometers a second. This page shows the last year; the public file goes back to September 2023.",
    why: "Traffic, trains and machines shake the ground. It is usually quieter on weekends and holidays.",
    unit: ["nanometer a second", "nanometers a second"],
    format: "count",
    source: {
      name: "Southern California Earthquake Data Center, station CI.USC, measured by Tickerz in tickerz-open",
      url: "https://registry.opendata.aws/southern-california-earthquakes/",
      terms: "Free to use, reproduce and show in all media, with a citation. The measurement is Tickerz's own.",
      termsUrl: "https://registry.opendata.aws/southern-california-earthquakes/",
      attribution: "Data: SCEDC (doi:10.7909/C3WD3xH1) and SCSN (doi:10.7914/SN/CI).",
    },
    fetch: { kind: "senses_day", file: "hum", column: "nm_per_s" },
    cadence: "Daily. The station's file is whole about nine hours after the UTC day ends.",
    step: 1,
    baseline: "weekday",
    close: false,
    trailingPartial: 0,
    live: false,
    everyHours: 6,
    window: 370,
    predict: { on: false, why: "This index is for reading. Calls are closed." },
    linked: [],
    settlement: {
      grade: "display",
      why: "Work beside the station would change the number. Shown, not settled on.",
      manipulation: "Cheap: a heavy machine running beside the station all day would move it.",
      fallback: "A day with minutes missing stays open three days for the rest. With fewer than 432 of its 480 minutes it is void.",
      precision: "Whole nanometers a second: the median of the day's one-minute root mean square ground speeds, 4 to 14 hertz, 8 am to 4 pm Los Angeles time.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "JAM",
    slug: "jam",
    lead: true,
    name: "Traffic on London's cameras",
    counts: "Vehicles in view per 100 pictures from about 800 London traffic cameras, five times a day, 11:00 to 15:00 UTC. A vision model counts them, parked ones too, and misses some. It shows busier or quieter, not how many London has. No plate, face or person is read. Counted from December 2026.",
    why: "One number for how full London's streets look at midday.",
    unit: ["vehicle in 100 pictures", "vehicles in 100 pictures"],
    format: "count",
    decimals: 1,
    source: {
      name: "Transport for London, JamCam pictures, counted by Tickerz in tickerz-open",
      url: "https://tfl.gov.uk/info-for/open-data-users/",
      terms: "Transport Data Service licence. It allows commercial use from the date of registration, and Tickerz has not registered yet.",
      termsUrl: "https://tfl.gov.uk/corporate/terms-and-conditions/transport-data-service",
      attribution: "Powered by TfL Open Data. Contains OS data © Crown copyright and database rights 2016 and Geomni UK Map data © and database rights 2019.",
    },
    fetch: { kind: "senses_day", file: "london", column: "vehicles_per_100_pictures" },
    cadence: "Daily, after the UTC day ends.",
    step: 1,
    baseline: "weekday",
    close: false,
    trailingPartial: 0,
    live: false,
    everyHours: 6,
    window: 370,
    predict: { on: false, why: "This index is for reading. Calls are closed." },
    linked: [],
    settlement: {
      grade: "display",
      why: "The model misses small and hidden vehicles. Shown, not settled on.",
      manipulation: "Hard: it averages about 800 cameras. A camera that is moved or switched off shifts it a little.",
      fallback: "A day stays open until its last look. A day with fewer than four whole looks is void: the pictures are gone.",
      precision: "One decimal: vehicles the model is at least 50% sure of, for every 100 fresh pictures, over the day's whole looks.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "FLAWS",
    slug: "flaws",
    lead: true,
    name: "Software security flaws published",
    counts: "Security flaws in software and devices that the US National Vulnerability Database published in a month, by the date it published each. Every flaw has a CVE number. One the database has since rejected is left out. A flaw published is not an attack, and more flaws found is not proof that software got worse. Counted from January 2023.",
    why: "Each one gets its own CVE number, so anyone can look it up.",
    unit: ["flaw", "flaws"],
    format: "count",
    source: {
      name: "National Vulnerability Database, National Institute of Standards and Technology, CVE API 2.0",
      url: "https://nvd.nist.gov/vuln/search",
      terms: "NVD API terms: a public service of NIST, to search, display and analyze NVD data. Its notice is shown.",
      termsUrl: "https://nvd.nist.gov/developers/terms-of-use",
      attribution: "This product uses the NVD API but is not endorsed or certified by the NVD.",
    },
    fetch: { kind: "count_months", from: "2023-01-01", lagDays: 3, ask: "https://services.nvd.nist.gov/rest/json/cves/2.0?pubStartDate={first}T00:00:00.000Z&pubEndDate={last}T23:59:59.999Z&noRejected&resultsPerPage=1", all: "https://services.nvd.nist.gov/rest/json/cves/2.0?pubStartDate={first}T00:00:00.000Z&pubEndDate={last}T23:59:59.999Z&resultsPerPage=1", total: "totalResults", most: 100000, gapMs: 6100 },
    cadence: "Monthly. The database publishes every day; a month prints three days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    fillTo: 45,
    window: 1900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Many organizations can assign CVE numbers, and one can publish many at once. Shown, not settled on.",
      manipulation: "Possible: anyone can report flaws, and the organizations that number them choose when to publish.",
      fallback: "If the database does not answer for the month, it stays open. A month it never answers for is void.",
      precision: "Whole CVE records by the published date in the database's own API, rejected records left out.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "AITRIALS",
    slug: "aitrials",
    lead: true,
    name: "Medical studies that name AI",
    counts: "Studies in people first posted on ClinicalTrials.gov in a month whose record names artificial intelligence, by the date each was first posted. The search is the registry's own, which also finds the short form AI. A record that names AI may test an AI tool or only use one. Studies from any country can be in it. Counted from January 2020.",
    why: "Some test an AI tool on patients. Some only use one.",
    unit: ["study", "studies"],
    format: "count",
    source: {
      name: "ClinicalTrials.gov, National Library of Medicine, records that name artificial intelligence",
      url: "https://clinicaltrials.gov/search?term=%22artificial%20intelligence%22",
      terms: "ClinicalTrials.gov terms: available to all at no charge; name the source, show the date and state any change.",
      termsUrl: "https://clinicaltrials.gov/about-site/terms-conditions",
      attribution: "Source: ClinicalTrials.gov, a United States Government database. Each number is what the registry answered on the day it was recorded. Tickerz counts the records and changes none.",
    },
    fetch: { kind: "count_months", from: "2020-01-01", lagDays: 3, ask: "https://clinicaltrials.gov/api/v2/studies?countTotal=true&fields=NCTId&filter.advanced=AREA[StudyFirstPostDate]RANGE[{first},{last}]&pageSize=1&query.term=%22artificial%20intelligence%22", all: "https://clinicaltrials.gov/api/v2/studies?countTotal=true&fields=NCTId&filter.advanced=AREA[StudyFirstPostDate]RANGE[{first},{last}]&pageSize=1", total: "totalCount", most: 50000, gapMs: 1200 },
    cadence: "Monthly. The registry posts new studies on working days; a month prints three days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    fillTo: 81,
    window: 3000,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "A sponsor writes its own record and can edit it later. Shown, not settled on.",
      manipulation: "Possible: a record is free to file, and a few dozen move the month.",
      fallback: "If the registry does not answer for the month, it stays open. A month it never answers for is void.",
      precision: "Whole study records the registry's own search finds for \"artificial intelligence\", by first posted date.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "GLP1",
    slug: "glp1",
    lead: true,
    name: "New papers on Ozempic-type drugs",
    counts: "Papers added to PubMed in a month whose title or abstract names semaglutide, tirzepatide or retatrutide, by the date PubMed added each. Semaglutide is the drug in Ozempic and Wegovy, and tirzepatide the one in Mounjaro and Zepbound. A paper that names one can be about anything to do with it, good or bad. Counted from January 2020.",
    why: "Semaglutide and tirzepatide went from diabetes clinics to dinner table talk.",
    unit: ["paper", "papers"],
    format: "count",
    source: {
      name: "PubMed, National Library of Medicine, titles and abstracts that name semaglutide, tirzepatide or retatrutide",
      url: "https://pubmed.ncbi.nlm.nih.gov/",
      terms: "National Library of Medicine terms: no charge, credit the Library, do not imply it endorses the use.",
      termsUrl: "https://www.nlm.nih.gov/databases/download/terms_and_conditions.html",
      attribution: "Courtesy of the U.S. National Library of Medicine, which does not endorse Tickerz. Each number is what PubMed answered on the day it was recorded, and may not reflect the most current data available from NLM.",
    },
    fetch: { kind: "count_months", from: "2020-01-01", lagDays: 3, ask: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&datetype=crdt&mindate={first/}&maxdate={last/}&tool=tickerz&email=desk@tickerz.com&retmax=0&term=semaglutide[tiab]+OR+tirzepatide[tiab]+OR+retatrutide[tiab]", all: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&datetype=crdt&mindate={first/}&maxdate={last/}&tool=tickerz&email=desk@tickerz.com&retmax=0&term=all[sb]", total: "esearchresult.count", refuse: "\"ERROR\"", most: 500000, gapMs: 400 },
    cadence: "Monthly. PubMed adds papers every day; a month prints three days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    fillTo: 81,
    window: 3000,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "PubMed can add a journal's papers in batches. Shown, not settled on.",
      manipulation: "Hard: a paper has to appear in a journal PubMed carries.",
      fallback: "If PubMed does not answer for the month, it stays open. A month it never answers for is void.",
      precision: "Whole PubMed records with semaglutide, tirzepatide or retatrutide in the title or abstract, by PubMed's create date.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "DELVE",
    slug: "delve",
    lead: true,
    name: "Medical papers that say delve",
    counts: "Papers added to PubMed in a month whose title or abstract says delve, delves, delved or delving, by the date PubMed added each. A 2025 study in Science Advances found delves among the words that jumped in these abstracts after ChatGPT came out. One paper that says it is not proof a chatbot wrote it. Counted from January 2020.",
    why: "Scientists picked up a word, then dropped it.",
    unit: ["paper", "papers"],
    format: "count",
    source: {
      name: "PubMed, National Library of Medicine, titles and abstracts that say delve",
      url: "https://pubmed.ncbi.nlm.nih.gov/",
      terms: "National Library of Medicine terms: no charge, credit the Library, do not imply it endorses the use.",
      termsUrl: "https://www.nlm.nih.gov/databases/download/terms_and_conditions.html",
      attribution: "Courtesy of the U.S. National Library of Medicine, which does not endorse Tickerz. Each number is what PubMed answered on the day it was recorded, and may not reflect the most current data available from NLM.",
    },
    fetch: { kind: "count_months", from: "2020-01-01", lagDays: 3, ask: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&datetype=crdt&mindate={first/}&maxdate={last/}&tool=tickerz&email=desk@tickerz.com&retmax=0&term=delve[tiab]+OR+delves[tiab]+OR+delved[tiab]+OR+delving[tiab]", all: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&datetype=crdt&mindate={first/}&maxdate={last/}&tool=tickerz&email=desk@tickerz.com&retmax=0&term=all[sb]", total: "esearchresult.count", refuse: "\"ERROR\"", most: 500000, gapMs: 400 },
    cadence: "Monthly. PubMed adds papers every day; a month prints three days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    fillTo: 81,
    window: 3000,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "A count of one word, which any author can use. Shown, not settled on.",
      manipulation: "Possible: a few dozen papers move the month.",
      fallback: "If PubMed does not answer for the month, it stays open. A month it never answers for is void.",
      precision: "Whole PubMed records with delve, delves, delved or delving in the title or abstract, by PubMed's create date.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "AIAGENTS",
    slug: "aiagents",
    lead: true,
    name: "New papers on AI agents",
    counts: "Papers sent to arXiv in a month whose abstract names an AI agent or an LLM agent, by the date the first version was sent. arXiv's search ignores endings, so agents counts as agent. arXiv does not peer review them. Counted from January 2023.",
    why: "An AI agent is software that acts on its own, not only answers.",
    unit: ["paper", "papers"],
    format: "count",
    source: {
      name: "arXiv, abstracts that name an AI agent or an LLM agent",
      url: "https://arxiv.org/",
      terms: "arXiv API terms: descriptive metadata, abstracts included, is CC0 1.0.",
      termsUrl: "https://info.arxiv.org/help/api/tou.html",
      attribution: "Thank you to arXiv for use of its open access interoperability. Tickerz is not endorsed or supported by arXiv.",
    },
    fetch: { kind: "count_months", from: "2023-01-01", lagDays: 7, ask: "https://export.arxiv.org/api/query?max_results=1&search_query=(abs:%22AI+agent%22+OR+abs:%22LLM+agent%22)+AND+submittedDate:[{first8}0000+TO+{last8}2359]", all: "https://export.arxiv.org/api/query?max_results=1&search_query=submittedDate:[{first8}0000+TO+{last8}2359]", total: "<opensearch:totalResults>", refuse: "arxiv.org/api/errors", most: 200000, gapMs: 3500 },
    cadence: "Monthly. A paper can wait days to be posted; a month prints seven days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    fillTo: 45,
    window: 1900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Posting a paper is free, and a late one joins the month it was sent. Shown, not settled on.",
      manipulation: "Possible: a few dozen papers move the month.",
      fallback: "If arXiv does not answer for the month, it stays open. A month it never answers for is void.",
      precision: "Whole papers arXiv's search finds for \"AI agent\" or \"LLM agent\" in the abstract, by first submission date, GMT.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "HUMANOID",
    slug: "humanoid",
    lead: true,
    name: "New papers on humanoid robots",
    counts: "Papers sent to arXiv in a month whose abstract says humanoid, by the date the first version was sent. Most are about robots built like people; some are about digital bodies on a screen. arXiv does not peer review them. Counted from January 2023.",
    why: "Research on robots shaped like people, counted as it is posted.",
    unit: ["paper", "papers"],
    format: "count",
    source: {
      name: "arXiv, abstracts that say humanoid",
      url: "https://arxiv.org/",
      terms: "arXiv API terms: descriptive metadata, abstracts included, is CC0 1.0.",
      termsUrl: "https://info.arxiv.org/help/api/tou.html",
      attribution: "Thank you to arXiv for use of its open access interoperability. Tickerz is not endorsed or supported by arXiv.",
    },
    fetch: { kind: "count_months", from: "2023-01-01", lagDays: 7, ask: "https://export.arxiv.org/api/query?max_results=1&search_query=abs:humanoid+AND+submittedDate:[{first8}0000+TO+{last8}2359]", all: "https://export.arxiv.org/api/query?max_results=1&search_query=submittedDate:[{first8}0000+TO+{last8}2359]", total: "<opensearch:totalResults>", refuse: "arxiv.org/api/errors", most: 200000, gapMs: 3500 },
    cadence: "Monthly. A paper can wait days to be posted; a month prints seven days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    fillTo: 45,
    window: 1900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Small numbers, and posting a paper is free. Shown, not settled on.",
      manipulation: "Possible: a dozen papers move the month.",
      fallback: "If arXiv does not answer for the month, it stays open. A month it never answers for is void.",
      precision: "Whole papers arXiv's search finds for humanoid in the abstract, by first submission date, GMT.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "PASSUP",
    slug: "passup",
    lead: true,
    name: "Winnipeg buses too full to stop",
    counts: "Times in a month a Winnipeg Transit driver pressed the button for a bus too full to pick up people waiting at a stop. The city calls it a full bus pass-up. It does not count the people left behind, and one full bus can count at several stops. Wheelchair users passed up are logged apart and not counted. Counted from September 2022.",
    why: "It usually peaks in September, when classes start.",
    unit: ["pass-up", "pass-ups"],
    format: "count",
    source: {
      name: "City of Winnipeg Open Data, Transit Pass-ups, Full Bus Pass-Up",
      url: "https://data.winnipeg.ca/d/mer2-irmb",
      terms: "Open Government Licence - Winnipeg: commercial use allowed with credit.",
      termsUrl: "https://data.winnipeg.ca/open-data-licence",
      attribution: "Contains information licensed under the Open Government Licence - Winnipeg.",
    },
    fetch: { kind: "socrata_months", from: "2022-09-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.winnipeg.ca", dataset: "mer2-irmb", record: { id: "pass_up_id" }, dateField: "time", where: "pass_up_type='Full Bus Pass-Up'" }] },
    cadence: "Daily at the source, about two days late. A month prints from four days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "It depends on drivers pressing a button. Shown, not settled on.",
      manipulation: "Cheap for drivers: a few more presses, or fewer, move a month.",
      fallback: "If the city posts nothing for the month, it stays open. A month it never posts is void.",
      precision: "Whole rows of type Full Bus Pass-Up, by the time the driver logged it, Winnipeg time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "SIGHTING",
    slug: "sighting",
    lead: true,
    name: "Wildlife sightings in Calgary",
    counts: "Reports of wildlife made to the City of Calgary's 311 service in a month. It counts reports, not animals. Problem wildlife is filed apart and not counted. Counted from March 2018.",
    why: "It is highest from June to August and lowest in December.",
    unit: ["sighting", "sightings"],
    format: "count",
    source: {
      name: "City of Calgary, 311 Service Requests, Parks - Wildlife Sightings",
      url: "https://data.calgary.ca/d/iahh-g8bj",
      terms: "Open Government Licence - City of Calgary: commercial use allowed with credit.",
      termsUrl: "https://data.calgary.ca/d/u45n-7awa",
      attribution: "Contains information licensed under the Open Government Licence - City of Calgary.",
    },
    fetch: { kind: "socrata_months", from: "2018-03-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.calgary.ca", dataset: "iahh-g8bj", record: { id: "service_request_id" }, dateField: "requested_date", where: "service_name='Parks - Wildlife Sightings'" }] },
    cadence: "Daily at the source, about two days late. A month prints from four days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 4700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Anyone can add a report. Shown, not settled on.",
      manipulation: "Cheap in small numbers.",
      fallback: "If the city posts nothing for the month, it stays open. A month it never posts is void.",
      precision: "Whole requests with the service name Parks - Wildlife Sightings, by requested date, Calgary time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "DESAL",
    slug: "desal",
    lead: true,
    name: "Drinking water Catalonia makes from the sea",
    counts: "A month's output of drinking water at Catalonia's two desalination plants, El Prat de Llobregat and La Tordera. Counted from January 2017.",
    why: "The plants make more in a drought.",
    unit: ["million cubic metres", "million cubic metres"],
    format: "count",
    decimals: 2,
    source: {
      name: "Generalitat de Catalunya, Dessalinitzadores de Catalunya",
      url: "https://analisi.transparenciacatalunya.cat/d/k8sn-8pqw",
      terms: "Open information licence of Catalonia: reuse and derived works allowed with credit.",
      termsUrl: "https://web.gencat.cat/ca/generalitat/dades-indicadors/dades-obertes/llicencies",
      attribution: "Source: Generalitat de Catalunya. Departament de Territori, Habitatge i Transició Ecològica. Last updated by the source: [updated:desal]. Monthly totals by Tickerz.",
    },
    fetch: { kind: "socrata_months", from: "2017-01-01", lagDays: 22, backfillMonths: 6, sources: [{ domain: "analisi.transparenciacatalunya.cat", dataset: "k8sn-8pqw", dateField: "dia", where: "codi_estaci in('F019603', 'F019289')", sum: "volum_hm3", everyDay: { key: "codi_estaci", values: ["F019603", "F019289"] }, updated: true }] },
    cadence: "Daily at the source. It goes over each month again, usually by the 21st of the next. A month prints from 22 days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    reviseHold: 0.1,
    window: 4200,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Posted by the government. Shown, not settled on.",
      manipulation: "The operator decides how much the plants make.",
      fallback: "A month stays open until the file has both plants for every day of it. A month it never completes is void.",
      precision: "Millions of cubic metres (hm3), two places.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "JETNOISE",
    slug: "jetnoise",
    lead: true,
    name: "Aircraft noise complaints to Chicago",
    counts: "Aircraft noise complaints made to Chicago's 311 service in a month, by the date each was made. Counted from March 2019. It counts complaints, not people: one person can file many. Some can come from the suburbs, and the file does not say which.",
    why: "It is the most common complaint in Chicago's 311 file.",
    unit: ["complaint", "complaints"],
    format: "count",
    source: {
      name: "City of Chicago, 311 Service Requests, service code AVN",
      url: "https://data.cityofchicago.org/d/v6vf-nfxy",
      terms: "City of Chicago Data Terms of Use: derivative use is allowed with the city's disclaimer on the page.",
      termsUrl: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
      attribution: "This site provides applications using data that has been modified for use from its original source, www.cityofchicago.org, the official website of the City of Chicago. The City of Chicago makes no claims as to the content, accuracy, timeliness, or completeness of any of the data provided at this site. The data provided at this site is subject to change at any time. It is understood that the data provided at this site is being used at one's own risk.",
    },
    fetch: { kind: "socrata_months", from: "2019-03-01", lagDays: 3, backfillMonths: 6, sources: [{ domain: "data.cityofchicago.org", dataset: "v6vf-nfxy", record: { id: "sr_number" }, dateField: "created_date", where: "sr_short_code='AVN'" }] },
    cadence: "Monthly. 311 posts complaints within a day; a month prints three days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3300,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Shown, not settled on.",
      manipulation: "Cheap. A complaint is a web form.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole complaints with service code AVN, by created date, Chicago time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "STING",
    slug: "sting",
    lead: true,
    name: "Bee and wasp removal requests in Chicago",
    counts: "Requests to remove bees or wasps made to Chicago's 311 service in a month, by the date each was made. Counted from March 2019.",
    why: "It is highest in August and September.",
    unit: ["request", "requests"],
    format: "count",
    source: {
      name: "City of Chicago, 311 Service Requests, service code SGG",
      url: "https://data.cityofchicago.org/d/v6vf-nfxy",
      terms: "City of Chicago Data Terms of Use: derivative use is allowed with the city's disclaimer on the page.",
      termsUrl: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
      attribution: "This site provides applications using data that has been modified for use from its original source, www.cityofchicago.org, the official website of the City of Chicago. The City of Chicago makes no claims as to the content, accuracy, timeliness, or completeness of any of the data provided at this site. The data provided at this site is subject to change at any time. It is understood that the data provided at this site is being used at one's own risk.",
    },
    fetch: { kind: "socrata_months", from: "2019-03-01", lagDays: 3, backfillMonths: 6, sources: [{ domain: "data.cityofchicago.org", dataset: "v6vf-nfxy", record: { id: "sr_number" }, dateField: "created_date", where: "sr_short_code='SGG'" }] },
    cadence: "Monthly. 311 posts requests within a day; a month prints three days after it ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3300,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Small numbers that anyone can add to with a phone call. Shown, not settled on.",
      manipulation: "Cheap. A request is a phone call or a web form.",
      fallback: "If 311 posts nothing for the month, it stays open. A month 311 never posts is void.",
      precision: "Whole requests with service code SGG, duplicates included, by created date, Chicago time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "LEFTBEHIND",
    slug: "leftbehind",
    lead: true,
    name: "Lost property requests about Calgary Transit",
    counts: "Lost property requests about Calgary Transit made to the City of Calgary's 311 service in a month, by the date each was made. It counts requests, not items. Counted from May 2021, the first full month of the service in the city's file.",
    why: "It is usually highest in September.",
    unit: ["request", "requests"],
    format: "count",
    source: {
      name: "City of Calgary, 311 Service Requests, CT - Lost Property",
      url: "https://data.calgary.ca/d/iahh-g8bj",
      terms: "Open Government Licence - City of Calgary: commercial use allowed with credit.",
      termsUrl: "https://data.calgary.ca/d/u45n-7awa",
      attribution: "Contains information licensed under the Open Government Licence - City of Calgary.",
    },
    fetch: { kind: "socrata_months", from: "2021-05-01", lagDays: 4, backfillMonths: 6, sources: [{ domain: "data.calgary.ca", dataset: "iahh-g8bj", record: { id: "service_request_id" }, dateField: "requested_date", where: "service_name='CT - Lost Property'" }] },
    cadence: "Daily at the source, about two days late. A month prints from four days after it ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 2500,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Anyone can add a report. Shown, not settled on.",
      manipulation: "Cheap in small numbers.",
      fallback: "If the city posts nothing for the month, it stays open. A month it never posts is void.",
      precision: "Whole requests with the service name CT - Lost Property, by requested date, Calgary time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "REENTRY",
    slug: "reentry",
    lead: true,
    name: "Space objects that fell back to Earth",
    counts: "Satellites, rocket stages and pieces of debris that fell from orbit into the atmosphere in a month, by the UTC date, in Jonathan McDowell's General Catalog of Artificial Space Objects. Satellites that operators lowered and then let fall are counted. Craft brought down by a last engine burn, or landed, are not. Counted from January 2010.",
    why: "It jumps when a satellite breaks up and the pieces come down.",
    unit: ["object", "objects"],
    format: "count",
    source: {
      name: "General Catalog of Artificial Space Objects, Jonathan McDowell",
      url: "https://planet4589.org/space/gcat",
      terms: "Creative Commons Attribution 4.0: use allowed with credit.",
      termsUrl: "https://planet4589.org/space/gcat",
      attribution: "Data from GCAT (J. McDowell, planet4589.org/space/gcat), CC BY 4.0. Monthly counts by Tickerz.",
    },
    fetch: { kind: "gcat_reentries", from: "2010-01-01", lagDays: 14 },
    cadence: "The catalog is updated every few days. A month prints from 14 days after it ends.",
    step: "month",
    baseline: "monthly",
    record: { id: "JCAT" },
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 6600,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "One astronomer keeps the catalog, and late finds change a month. Shown, not settled on.",
      manipulation: "Low. An operator would have to lower many satellites at once.",
      fallback: "If the catalog is not updated past the month's end, the month stays open. A month it never covers is void.",
      precision: "Whole objects with status R and primary body Earth in both files of the standard catalog, by the UTC month of the descent date.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "DIBS",
    slug: "dibs",
    lead: true,
    name: "Requests to clear dibs in Chicago, 12-month total",
    counts: "Requests to Chicago's 311 service to clear dibs: chairs and other things left in the street to hold a parking spot dug out of the snow. Each month's number is the total of the 12 months ending with it, by the date each request was made. The first total is February 2020.",
    why: "It depends on the snow. From May to October the total is last winter's count.",
    unit: ["request", "requests"],
    format: "count",
    source: {
      name: "City of Chicago, 311 Service Requests, service code SDW",
      url: "https://data.cityofchicago.org/d/v6vf-nfxy",
      terms: "City of Chicago Data Terms of Use: derivative use is allowed with the city's disclaimer on the page.",
      termsUrl: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
      attribution: "This site provides applications using data that has been modified for use from its original source, www.cityofchicago.org, the official website of the City of Chicago. The City of Chicago makes no claims as to the content, accuracy, timeliness, or completeness of any of the data provided at this site. The data provided at this site is subject to change at any time. It is understood that the data provided at this site is being used at one's own risk.",
    },
    fetch: { kind: "socrata_months", from: "2019-03-01", lagDays: 3, backfillMonths: 24, sources: [{ domain: "data.cityofchicago.org", dataset: "v6vf-nfxy", record: { id: "sr_number" }, dateField: "created_date", where: "sr_short_code='SDW'", zeroMonths: ["04", "05", "06", "07", "08", "09", "10", "11", "12"] }], months: 12 },
    cadence: "Monthly. 311 posts requests within a day; a total prints three days after its last month ends.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    yearTotal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 3300,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "Small numbers that anyone can add to with a phone call. Shown, not settled on.",
      manipulation: "Cheap: in a mild winter a few hundred requests move the total.",
      fallback: "If 311 posts nothing for a month from January to March, that month's total stays open. A total missing a month 311 never posts is void.",
      precision: "Whole requests with service code SDW over 12 calendar months, duplicates included, by created date, Chicago time as the city records it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "SNOWED",
    slug: "snowed",
    lead: true,
    name: "US river cameras looking at snow",
    counts: "The share of US Geological Survey river cameras, from a fixed list of 697, whose picture at noon local time shows snow or ice. Cameras that sent no picture are left out. An open vision model decides. A quarter of the cameras are in Wisconsin, so this is what the cameras see, not how much of the country is white. Counted from October 2025.",
    why: "A storm turns many cameras white in a day. A thaw takes longer.",
    unit: ["percent", "percent"],
    format: "percent",
    decimals: 1,
    moves: "difference",
    // One point is about six cameras. From July to September 2026 the number moved between 0 and 1 with no snow about.
    minSpread: 1,
    source: {
      name: "US Geological Survey river cameras, counted by Tickerz in tickerz-open",
      url: "https://apps.usgs.gov/hivis/",
      terms: "USGS data, public domain. The count is Tickerz's own, made from USGS pictures.",
      termsUrl: "https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits",
      attribution: "Counted by Tickerz from pictures by the U.S. Geological Survey, which has not reviewed or endorsed it.",
    },
    fetch: { kind: "senses_day", file: "snow", column: "per_100_cameras" },
    cadence: "Daily, the morning after.",
    step: 1,
    baseline: "daily",
    close: false,
    trailingPartial: 0,
    live: false,
    everyHours: 6,
    window: 820,
    predict: { on: false, why: "This index is for reading. Calls are closed." },
    linked: [],
    settlement: {
      grade: "display",
      why: "A model decides what is snow, and it is sometimes wrong. Shown, not settled on.",
      manipulation: "Not practical: it would take snow in front of many cameras.",
      fallback: "A day waits open until tickerz-open's job has counted it. A day with pictures from fewer than three in four cameras is void.",
      precision: "One decimal: cameras showing snow or ice for every 100 that sent a picture in their own noon hour.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "BARITONE",
    slug: "baritone",
    lead: true,
    name: "Blue whale song off California",
    counts: "The sound power at the pitch of blue whale song, as a multiple of the power just above and below it, at one microphone 891 metres down off Monterey Bay, California. The month's number is its median day. 1 means no song stands out. It measures song, not the number of whales. Counted from August 2015, with none from August 2024 to May 2025. The microphone changed in June 2017 and April 2025, so compare seasons across those with care.",
    why: "The whales sing from summer to winter. Their song has dropped in pitch, from 43.7 hertz in 2016 to 41.3 in late 2026 by MBARI's measure.",
    unit: ["times", "times"],
    format: "count",
    decimals: 1,
    source: {
      name: "Monterey Bay Aquarium Research Institute, Pacific Ocean Sound Recordings, measured by Tickerz in tickerz-open",
      url: "https://registry.opendata.aws/pacific-sound/",
      terms: "Creative Commons Attribution 4.0. The measurement is Tickerz's own, made from MBARI's recordings by MBARI's method.",
      termsUrl: "https://creativecommons.org/licenses/by/4.0/",
      attribution: "Sound: Pacific Ocean Sound Recordings, MBARI, CC BY 4.0. Measured by Tickerz, which MBARI has not reviewed or endorsed.",
    },
    fetch: { kind: "senses_day", file: "whale-months", column: "times_background" },
    cadence: "Monthly, once every recording of the month is posted: often days after it ends, sometimes three months.",
    step: "month",
    baseline: "monthly",
    seasonal: true,
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 4700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "One microphone, and it has stopped for months before. Shown, not settled on.",
      manipulation: "Not practical: it would take a loudspeaker in the deep sea.",
      fallback: "A month stays open until its recordings are posted, up to 120 days. With fewer than 20 days of sound it is void.",
      precision: "One decimal: the median day of the month. A day is the median of one minute in every 15, as the power at the song's pitch over the power 6.5 hertz either side of it.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "ROVER",
    slug: "rover",
    lead: true,
    name: "Metres driven on Mars",
    counts: "Metres NASA's Curiosity and Perseverance rovers drove on Mars in a month, added up from NASA's record of every drive. Counted from August 2012, when Curiosity landed. Perseverance joined in February 2021. Opportunity, which worked until 2018, is not counted.",
    why: "A long straight run can beat months of careful work at one rock.",
    unit: ["metre", "metres"],
    format: "count",
    source: {
      name: "NASA JPL, Curiosity and Perseverance drive files, added up by Tickerz in tickerz-open",
      url: "https://mars.nasa.gov/maps/location/?mission=M20",
      terms: "NASA and JPL material may be used for any purpose with a credit line, without implying endorsement.",
      termsUrl: "https://www.jpl.nasa.gov/jpl-image-use-policy/",
      attribution: "Drives: courtesy NASA/JPL-Caltech. Added up by Tickerz, which NASA has not reviewed or endorsed.",
    },
    fetch: { kind: "senses_day", file: "rover-months", column: "metres", settleDays: 14 },
    cadence: "Monthly, two weeks after the month ends, so late drives are in.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 5700,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "NASA can post a drive late or correct one. Shown, not settled on.",
      manipulation: "Only by the people who drive the rovers.",
      fallback: "A month stays open until each rover's file is known to be up to date, and is void if NASA stops posting. A month with no drives is 0.",
      precision: "Whole metres: the sum of both rovers' drives, by the UTC month of the Mars day each happened on.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "WISH",
    slug: "wish",
    lead: true,
    name: "Shooting stars caught on camera",
    counts: "Shooting stars that two or more cameras of the Global Meteor Network caught in a UTC day, anywhere in the world. Hundreds of cameras took part, run by volunteers in many countries. Counted from January 2024. The network keeps adding cameras, so compare a night with the weeks around it, not with years ago.",
    why: "Meteor showers raise it, the Perseids in August and the Geminids in December most. Clouds and moonlight hide some.",
    unit: ["shooting star", "shooting stars"],
    format: "count",
    source: {
      name: "Global Meteor Network, counted by Tickerz in tickerz-open",
      url: "https://globalmeteornetwork.org/data/",
      terms: "Creative Commons Attribution 4.0. The count by day is Tickerz's own, made from the network's list of meteors.",
      termsUrl: "https://creativecommons.org/licenses/by/4.0/",
      attribution: "Meteors: Global Meteor Network, CC BY 4.0. Counted by day by Tickerz, which the network has not reviewed or endorsed.",
    },
    fetch: { kind: "senses_day", file: "meteors", column: "meteors", settleDays: 16 },
    cadence: "Daily, about 16 days later. The network corrects each night for 14 days as late cameras report.",
    step: 1,
    baseline: "daily",
    close: false,
    trailingPartial: 0,
    live: false,
    everyHours: 6,
    window: 1200,
    predict: { on: false, why: "This index is for reading. Calls are closed." },
    linked: [],
    settlement: {
      grade: "display",
      why: "Clouds, moonlight and the number of cameras all move it. Shown, not settled on.",
      manipulation: "Hard: a false meteor needs two cameras that agree on its path, and a day has hundreds or thousands of real ones.",
      fallback: "A day stays open until the network's files for it are 14 days old. A day with over four hours in a row without one meteor, anywhere, is void: that is the network, not the sky.",
      precision: "Whole meteors, each counted once, by the UTC day it began.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "STRAIT",
    slug: "strait",
    lead: true,
    name: "Large ships in view in the Strait of Hormuz",
    counts: "Large ships in view at one moment, averaged over about 15 radar satellite passes a month. It covers about 3,800 square kilometres of the strait. Ships at anchor count, and crossings are not counted. Radar sees a steel ship at night and through cloud, whether or not the ship says where it is. Counted from October 2025.",
    why: "Before March 2026, more than a quarter of the world's seaborne oil trade went through this strait, by the US Energy Information Administration's figures. That month it was effectively closed to most ships.",
    unit: ["large ship", "large ships"],
    format: "count",
    decimals: 1,
    source: {
      name: "Copernicus Sentinel-1 radar, counted by Tickerz in tickerz-open",
      url: "https://dataspace.copernicus.eu/data-collections/copernicus-sentinel-data/sentinel-1",
      terms: "Copernicus Sentinel data is free to use, copy and adapt for any lawful purpose, with a notice. The count is Tickerz's own.",
      termsUrl: "https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice",
      attribution: "Contains modified Copernicus Sentinel data from 2025 on. Counted by Tickerz, which the European Union and ESA have not reviewed or endorsed.",
    },
    fetch: { kind: "senses_day", file: "hormuz-months", column: "large_ships_in_view", settleDays: 5 },
    cadence: "Monthly, five days after the month ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "A cutoff decides what is a large ship. Shown, not settled on.",
      manipulation: "Hard: it would take moving large ships.",
      fallback: "A month stays open until every pass in it that can be read is counted. A month with fewer than eight passes is void.",
      precision: "One decimal: the average over the month's passes of the ships whose radar echo fills 25 or more squares of 20 metres, in about 3,800 square kilometres of water. A pass with a storm on the water is left out.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "BURNOFF",
    slug: "burnoff",
    lead: true,
    name: "Places burning gas in southern Iraq",
    counts: "Places in southern Iraq where a satellite sees gas burning at oil and gas sites. Rank the month's clear nights by count: this is the one in the middle. Oil wells bring up gas, and what nobody collects is often burned. A place is a square about 5 kilometres wide. Only sites on a list kept by NOAA, the US weather agency, count. It does not track small changes in oil output. Counted from July 2024.",
    why: "Most of Iraq's oil comes from the south. When Iraq shut fields in March 2026, about half of these places went dark within days.",
    unit: ["place", "places"],
    format: "count",
    source: {
      name: "NOAA-20 VIIRS active fire files, counted by Tickerz in tickerz-open",
      url: "https://registry.opendata.aws/noaa-jpss/",
      terms: "NOAA data, open to the public. The count is Tickerz's own, made from NOAA's files.",
      termsUrl: "https://registry.opendata.aws/noaa-jpss/",
      attribution: "Counted by Tickerz from NOAA-20 data. NOAA has not reviewed or endorsed it.",
    },
    fetch: { kind: "senses_day", file: "flares-months", column: "places_burning", settleDays: 2 },
    cadence: "Monthly, 2 to 12 days after the month ends.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    everyHours: 24,
    window: 900,
    predict: MONTHLY_CALLS_OFF,
    linked: [],
    settlement: {
      grade: "display",
      why: "NOAA keeps the list of known flares, and a change to it can move the count. Shown, not settled on.",
      manipulation: "Hard: it would take lighting or putting out flares across the oil fields.",
      fallback: "A month stays open until every night in it has been read, for up to 12 days. A month with fewer than five clear nights is void.",
      precision: "Whole squares of 0.05 degrees in Iraq, south of 33 north and from 46 to 48.6 east, with a spot of heat NOAA marks as an oil or gas flare, on the month's median clear night by count. With an even number of clear nights, the lower of the middle two. A night with more than 5% of the land hidden is left out.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    // The stablecoin FX batch (fx.ts): stablecoin FX fixes counted from the chain by Tickerz.
    ticker: "NAIRA",
    slug: "naira",
    name: "Naira per dollar on chain",
    counts: "How many naira one US dollar bought on chain in the UTC day: the price of the cNGN / USDT pool on Celo, averaged over the day's blocks from its first swap. USDT is taken as one dollar and cNGN as one naira. Swaps under a dollar are left out. A day with less than $5,000 traded or fewer than 20 swaps has no fix. Nor has a day when the pool's price goes above one and a half times its median for the day or below two thirds of it. Counted from November 2026.",
    why: "Naira move between people and businesses on stablecoin rails at a rate that can differ from the official one.",
    constituents: NAIRA_POOLS.map((p) => p.pair),
    unit: ["naira per dollar", "naira per dollar"],
    format: "count",
    decimals: 2,
    price: true,
    source: {
      name: "Celo mainnet, the cNGN / USDT Uniswap v3 pool",
      url: "https://celoscan.io/address/0x6519d56Eb0A69FC0338657784c783B169b8f7d32",
      terms: FX_SOURCE_TERMS,
    },
    fetch: { kind: "evm_fx_fix", currency: "NGN", from: FX_FROM, pools: NAIRA_POOLS, minUsd: 5_000, minSwaps: 20, decimals: 2 },
    cadence: FX_CADENCE,
    farTimes: 1.5,
    step: 1,
    baseline: "daily",
    trailingPartial: 0,
    live: false,
    window: 40,
    predict: { on: true },
    linked: [],
    settlement: {
      grade: "display",
      why: "Counted from the chain by Tickerz with no third party in the path, but from one pool that trades thousands of dollars a day, not millions. Shown, not settled on, until a second pool trades in size.",
      manipulation: "Cheap. Each block counts at the price it ends on, so a push swapped back inside one block counts for nothing; but the pool is small, and a trader with tens of thousands of dollars can hold its price away from the market for hours, paying the fee and whatever arbitrage takes back.",
      fallback: FX_FALLBACK,
      precision: "Naira per US dollar to two decimals, half away from zero, from the pool's price averaged over blocks.",
      version: FX_RULE_VERSION,
    },
  },
  {
    ticker: "REAIS",
    slug: "reais",
    name: "Reais per dollar on chain",
    counts: "How many Brazilian reais one US dollar bought on chain in the UTC day, counted by Tickerz from the Swap events of three public pools: BRLA / USDC and BRZ / USDT0 on Polygon and BRLA / USDT on Celo. Each pool's price is averaged over the day's blocks from its first swap; a pool whose price goes above one and a half times its median for the day, or below two thirds of it, is left out. So is a pool more than 2% from the median of the rest, weighted by dollars traded. The fix is the mean of the rest weighted by dollars traded, each block counting its net flow. USDC and USDT are taken as one dollar, BRLA and BRZ as one real. Swaps under a dollar are left out. A day with less than $5,000 traded or fewer than 20 swaps has no fix. Counted from November 2026.",
    why: "Two Brazilian issuers' real tokens trade against dollar stablecoins every day, weekends included, when the official market is shut.",
    constituents: REAIS_POOLS.map((p) => p.pair),
    unit: ["reais per dollar", "reais per dollar"],
    format: "count",
    decimals: 4,
    price: true,
    source: {
      name: "Polygon and Celo mainnet, three Uniswap v3 pools of BRLA and BRZ against dollar stablecoins",
      url: "https://polygonscan.com/address/0x0E7754127dEDd4097be750825Dbb4669bc32c956",
      terms: FX_SOURCE_TERMS,
    },
    fetch: { kind: "evm_fx_fix", currency: "BRL", from: FX_FROM, pools: REAIS_POOLS, minUsd: 5_000, minSwaps: 20, decimals: 4 },
    cadence: FX_CADENCE,
    farTimes: 1.5,
    step: 1,
    baseline: "daily",
    trailingPartial: 0,
    live: false,
    window: 40,
    predict: { on: true },
    linked: [],
    settlement: {
      grade: "display",
      why: "Counted from the chain by Tickerz with no third party in the path, across two issuers' tokens and two chains, so one pool cannot set the day alone, and a venue can count the same swaps itself. Shown, not settled on, while the record is weeks long.",
      manipulation: "Moderate. Each block counts at the price it ends on, so a push swapped back inside one block counts for nothing. Moving the day means holding the price of the busiest pool away from the market for hours against everyone who arbitrages it back, and a pool pushed more than 2% from the others, or drained on one side, is left out.",
      fallback: FX_FALLBACK,
      precision: "Reais per US dollar to four decimals, half away from zero, from each pool's price averaged over blocks, the pools weighted by dollars traded.",
      version: FX_RULE_VERSION,
    },
  },
  {
    ticker: "LAYOFFS",
    slug: "layoffs",
    name: "US initial jobless claims",
    counts: "People filing a first claim for unemployment insurance in the week, added across the 50 states, DC, Puerto Rico and the Virgin Islands. Not seasonally adjusted. The week ends Saturday.",
    unit: ["claim", "claims"],
    format: "count",
    source: {
      name: "US Department of Labor, ETA 539 weekly claims file, state rows",
      url: "https://oui.doleta.gov/unemploy/claims.asp",
      terms: "US government work, public domain.",
    },
    fetch: { kind: "dol_claims" },
    cadence: "Weekly. The states' file lands about ten days after the week ends.",
    step: 7,
    baseline: "weekly",
    trailingPartial: 0,
    live: false,
    // A 13 MB file that changes once a week: read once a day, at 06:40 UTC, never in the seal run.
    everyHours: 24,
    window: 700,
    predict: { on: true },
    linked: [],
    settlement: {
      grade: "reference",
      why: "A government series. A venue can read the Department of Labor file directly and settle on it. Tickerz adds the score and the record, not the number.",
      manipulation: "Not practical. Moving a week means filing unemployment claims with state agencies, by the thousand.",
      fallback: "The states' file lands about ten days after the week ends. Until all 53 jurisdictions are in it, the week stays open. A week that never lands is void.",
      precision: "Whole claims, not seasonally adjusted, summed across 53 jurisdictions. The week ends Saturday. No rounding.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    // The index Tickerz owns outright: counted from the chain by Tickerz, no vendor dataset in the path. The accounts
    // are from pump-fun/pump-public-docs: the mint authority PDA signs only create transactions on the bonding curve
    // program (6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P); the migrator holds graduations, where many competing
    // attempts fail, so only successful signatures count on both.
    ticker: "MINTS",
    slug: "mints",
    name: "Memecoin launches",
    counts: "New coins created on the pump.fun program per UTC day, counted by Tickerz from the Solana chain: one per successful create transaction on the program's mint authority. Graduations (curves that completed and moved to pump.fun's own exchange) print as a second line. Rulebook v0.1: finalized transactions only, each counted on the UTC day of its block time.",
    unit: ["coin", "coins"],
    format: "count",
    source: {
      name: "Solana mainnet, the pump.fun program",
      url: "https://github.com/pump-fun/pump-public-docs",
      terms: "Public chain data read by Tickerz over the Solana JSON RPC. No vendor dataset. The count is Tickerz's own and is licensed by Tickerz.",
    },
    fetch: { kind: "solana_sigs", account: "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM", graduations: "39azUYFWPz3VHgKCf3VChUwbpURdCHRxjWVowf5jUJjg" },
    cadence: "Hourly, from the chain",
    step: 1,
    baseline: "daily",
    record: { why: "Solana lists a transaction once per account, and the reader starts each run where the last one stopped." },
    trailingPartial: 0,
    live: true,
    window: 60,
    predict: { on: true },
    linked: ["PUMP", "SOL", "BONK"],
    companion: { ticker: "MINTS.GRADS", label: "Graduations" },
    settlement: {
      grade: "candidate",
      why: "Counted from the chain by Tickerz with no third party in the path, so the number is Tickerz's own to license. The count is of creates, not of coins that traded; rulebook v0.2 adds a survival filter and the graduation line already prints beside it.",
      manipulation: "Cheap for the raw count: creating a coin costs about a transaction fee, so a bot can push creates. The graduation line costs real liquidity to move. A venue should settle on the line the rulebook names.",
      fallback: "If the RPC is down the hour is retried on the next run and the day stays open, marked provisional, and nothing settles. A day is complete at 00:00 UTC; a day that cannot be read is void.",
      precision: "Whole coins, one per successful create transaction, counted on the UTC day of its block time.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "JOBS",
    slug: "jobs",
    name: "US jobs added",
    counts: "The monthly change in total nonfarm payroll employment in the United States, seasonally adjusted, in jobs. The Bureau of Labor Statistics publishes the level in thousands. This index stores the change from the previous month, in jobs.",
    unit: ["job", "jobs"],
    format: "count",
    source: {
      name: "US Bureau of Labor Statistics, Current Employment Statistics, series CES0000000001",
      url: "https://data.bls.gov/timeseries/CES0000000001",
      terms: "US government work, public domain.",
      termsUrl: "https://www.bls.gov/bls/linksite.htm",
    },
    fetch: { kind: "bls", series: "CES0000000001", transform: "change_x1000", release: "empsit" },
    moves: "difference",
    cadence: "Monthly. The Bureau publishes at 8:30 ET, usually the first Friday. Read at 12:35, 13:35 and 14:35 UTC on weekdays.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    window: 800,
    predict: { on: false, why: "Calls stay off until Tickerz has read a month on the day it was published." },
    linked: [],
    settlement: {
      grade: "reference",
      why: "The Bureau of Labor Statistics publishes the number, and a venue can read it. Tickerz keeps the first number of each month it reads at release. The Bureau revises the prior two months with each release and benchmarks payrolls once a year.",
      manipulation: "Not practical. Moving the month means changing the establishment survey the Bureau runs.",
      fallback: "A month that has not been published stays open. A month the Bureau never publishes is void. A revision is shown beside the number as first published.",
      precision: "Whole jobs. The Bureau publishes the level in thousands. The index is this month's level minus the previous month's level in the same release, times 1,000.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "UNEMP",
    slug: "unemp",
    name: "US unemployment rate",
    counts: "The US unemployment rate, U-3, seasonally adjusted, in percent to one decimal.",
    unit: ["percent", "percent"],
    format: "percent",
    source: {
      name: "US Bureau of Labor Statistics, Current Population Survey, series LNS14000000",
      url: "https://data.bls.gov/timeseries/LNS14000000",
      terms: "US government work, public domain.",
      termsUrl: "https://www.bls.gov/bls/linksite.htm",
    },
    fetch: { kind: "bls", series: "LNS14000000", transform: "level", release: "empsit" },
    moves: "difference",
    cadence: "Monthly. The Bureau publishes at 8:30 ET, with the employment situation. Read at 12:35, 13:35 and 14:35 UTC on weekdays.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    window: 800,
    predict: { on: false, why: "Calls stay off until Tickerz has read a month on the day it was published." },
    linked: [],
    settlement: {
      grade: "reference",
      why: "The Bureau of Labor Statistics publishes the rate, and a venue can read it. Tickerz keeps the first number of each month it reads at release. The Bureau does not revise the rate month to month. It sets the seasonal factors again each January, and that can move the last five years.",
      manipulation: "Not practical. Moving the month means changing the household survey the Bureau runs.",
      fallback: "A month that has not been published stays open. A month the Bureau never publishes is void. A revision is shown beside the number as first published.",
      precision: "Percent, one decimal, as published.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "CPI",
    slug: "cpi",
    name: "US inflation, month over month",
    counts: "The month over month percent change in the US Consumer Price Index for all urban consumers, seasonally adjusted, one decimal, computed from the published index.",
    unit: ["percent", "percent"],
    format: "percent",
    source: {
      name: "US Bureau of Labor Statistics, Consumer Price Index, series CUSR0000SA0",
      url: "https://data.bls.gov/timeseries/CUSR0000SA0",
      terms: "US government work, public domain.",
      termsUrl: "https://www.bls.gov/bls/linksite.htm",
    },
    fetch: { kind: "bls", series: "CUSR0000SA0", transform: "pct_mom_1dp", release: "cpi" },
    moves: "difference",
    cadence: "Monthly. The Bureau publishes at 8:30 ET, usually the second week. Read at 12:35, 13:35 and 14:35 UTC on weekdays.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    window: 800,
    predict: { on: false, why: "Calls stay off until Tickerz has read a month on the day it was published." },
    linked: [],
    settlement: {
      grade: "reference",
      why: "The Bureau of Labor Statistics publishes the index, and a venue can read it. Tickerz keeps the first percent change of each month it reads at release. The Bureau sets the seasonal factors again each February and revises the last five years of the seasonally adjusted index.",
      manipulation: "Not practical. Moving the month means changing the prices the Bureau collects.",
      fallback: "A month that has not been published stays open. A month the Bureau never publishes is void. A revision is shown beside the number as first published.",
      precision: "Percent, one decimal, half away from zero, computed from the index the Bureau publishes to three decimals. The Bureau's public API carries the index and not the percent change, so a venue should check the figure against the Bureau's release.",
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "CORECPI",
    slug: "corecpi",
    name: "US core inflation, month over month",
    counts: "The month over month percent change in the US Consumer Price Index for all items less food and energy, seasonally adjusted, one decimal, computed from the published index.",
    unit: ["percent", "percent"],
    format: "percent",
    source: {
      name: "US Bureau of Labor Statistics, Consumer Price Index, series CUSR0000SA0L1E",
      url: "https://data.bls.gov/timeseries/CUSR0000SA0L1E",
      terms: "US government work, public domain.",
      termsUrl: "https://www.bls.gov/bls/linksite.htm",
    },
    fetch: { kind: "bls", series: "CUSR0000SA0L1E", transform: "pct_mom_1dp", release: "cpi" },
    moves: "difference",
    cadence: "Monthly. The Bureau publishes at 8:30 ET, with the Consumer Price Index. Read at 12:35, 13:35 and 14:35 UTC on weekdays.",
    step: "month",
    baseline: "monthly",
    trailingPartial: 0,
    live: false,
    window: 800,
    predict: { on: false, why: "Calls stay off until Tickerz has read a month on the day it was published." },
    linked: [],
    settlement: {
      grade: "reference",
      why: "The Bureau of Labor Statistics publishes the index, and a venue can read it. Tickerz keeps the first percent change of each month it reads at release. The Bureau sets the seasonal factors again each February and revises the last five years of the seasonally adjusted index.",
      manipulation: "Not practical. Moving the month means changing the prices the Bureau collects.",
      fallback: "A month that has not been published stays open. A month the Bureau never publishes is void. A revision is shown beside the number as first published.",
      precision: "Percent, one decimal, half away from zero, computed from the index the Bureau publishes to three decimals. The Bureau's public API carries the index and not the percent change, so a venue should check the figure against the Bureau's release.",
      version: RULEBOOK_VERSION,
    },
  },
];

/**
 * $GIGS and $WAGE as they stood until they were retired on 2026-11-12 with Index Machina (founder: "retire machines too"; the machine
 * reader broke for a week when Base moved to 0.2 second blocks, its log source needs consent, and on-chain counts are
 * not the company's lead). Not in INDICES, so no page, list, API, call, Close row, forecast or cron carries them.
 * Kept here because past Closes, the redirects and their hashed oracle rules read these definitions. The reader code
 * was removed on 2026-11-18 (founder: "delete dogez and machines"); to bring them back, restore it from the branch
 * claude/archive-machines-dogez-2026-11-18, move the two back into INDICES and restore the crons. Their rows in
 * index_levels and every past Close stay.
 *
 * $YESNO and $TRENCHES follow, retired on 2026-12-27 (founder, Dec 26: a crypto or stock source is "either frontier or
 * get rid of it", DefiLlama named). DefiLlama's terms bar commercial use, Kalshi's and Polymarket's bar an index on
 * their data, and no launchpad was found to publish its daily fees (docs/Source Contract YESNO and TRENCHES, Venue
 * check). Their words are version 1's, the only ones a report was signed under. The reader is in git before this change.
 */
export const RETIRED_INDICES: readonly IndexDef[] = [
  {
    ticker: "GIGS",
    slug: "gigs",
    name: "Paid gigs over x402",
    counts: `Paid calls settled over x402 on Base, per UTC day, between paying wallets and the services they pay; whether a person, a script or an AI agent holds a wallet is not on the chain. ${MACHINE_METHOD} The level is the estimate, every signed transfer times the payments per sampled transaction; its 95% range prints beside it.`,
    unit: ["gig", "gigs"],
    format: "count",
    source: MACHINE_SOURCE,
    fetch: { kind: "base_x402", series: "gigs" },
    cadence: "Hourly, from the chain; a day prints once it is complete",
    step: 1,
    baseline: "daily",
    trailingPartial: 0,
    live: false,
    window: 45,
    predict: { on: true },
    linked: ["COIN"],
    settlement: {
      grade: "display",
      why: "Counted by Tickerz from the chain with no vendor in the path, but estimated from a one in sixteen sample on a free public node. It becomes a candidate when every transaction is read.",
      manipulation: "Moderate. A payment costs a transaction and the amount paid, so pushing thousands of fake gigs costs real money and shows up as a few payers with many calls.",
      fallback: "An hour the node cannot serve is retried on the next run and the day stays open, so nothing settles. A day is complete once its 24 hours are read; a day that cannot be read is void.",
      precision: `Whole gigs, rounded from the estimate, with the 95% range beside it. ${THIN_PRECISION}`,
      version: RULEBOOK_VERSION,
    },
  },
  {
    ticker: "WAGE",
    slug: "wage",
    name: "The machine wage",
    counts: `What a paying wallet paid per call, per UTC day: the payer-balanced median price of a settled x402 payment on Base. Each payer's median price first, weighted by its calls, then the median across payers, so one wallet firing thousands of calls counts once. From October 5 2026 (rule v2) the payers of any one service hold at most 5% of that vote, so a fleet of wallets paying one service cannot set it either; days before keep their print. The 25th and 75th percentiles print beside it, on the same vote. ${MACHINE_METHOD} No level prints on a day with fewer than 50 payers in the sample.`,
    unit: ["dollar", "dollars"],
    format: "usd",
    source: MACHINE_SOURCE,
    fetch: { kind: "base_x402", series: "wage" },
    cadence: "Hourly, from the chain; a day prints once it is complete",
    step: 1,
    baseline: "daily",
    trailingPartial: 0,
    live: false,
    window: 45,
    predict: { on: true },
    linked: ["COIN"],
    settlement: {
      grade: "display",
      why: "A median of settled prices read from the chain by Tickerz, the machine version of a wage. Payer balanced, so one busy wallet cannot set it. Under rule v1 many small wallets paying one service could: on Oct 3 one service's $0.001 payers printed $0.0050, against $0.0102 without them. Rule v2 holds any one service's payers to 5% of the vote. Estimated from a sample until the full count runs.",
      manipulation: "Moderate. Moving the median takes many distinct paying wallets, each paying real money, spread across many services: one service's payers count for at most 5% of the vote.",
      fallback: "An hour the node cannot serve is retried on the next run and the day stays open, so nothing settles. A day with fewer than 50 sampled payers prints no level and is void.",
      precision: `US dollars to six decimals, the unit USDC settles in. ${THIN_PRECISION} Fewer than 50 still prints no level.`,
      version: WAGE_RULE_VERSION,
    },
  },
  {
    // Replaced $TILT (Wikipedia pageviews of four betting and prediction venues) on 2026-10-01: money traded, not
    // lookups. $TILT's history stays in the database under its own ticker.
    ticker: "YESNO",
    slug: "yesno",
    name: "Prediction market volume",
    counts: "Dollars traded per day on Kalshi and Polymarket, added together, as DefiLlama counts each venue's notional volume.",
    constituents: ["Kalshi", "Polymarket"],
    unit: ["dollar", "dollars"],
    format: "usd",
    source: {
      name: "DefiLlama, daily notional volume of Kalshi and Polymarket",
      url: "https://defillama.com/protocols/prediction-market",
      terms: "DefiLlama open API. Volumes are computed and published by DefiLlama; Tickerz adds the two venues once an hour.",
      termsUrl: "https://api-docs.defillama.com/",
      attribution: "Volume figures are computed and published by DefiLlama.",
    },
    // The venues by DefiLlama slug, in the order of `constituents`.
    fetch: { kind: "defillama_volume", slugs: ["kalshi", "polymarket"] },
    cadence: "Daily, two days late",
    step: 1,
    baseline: "daily",
    // From Oct 6 2026: the newest day both venues have is still filling in at DefiLlama, so it is left out until the next one lands.
    trailingPartial: 1,
    live: false,
    window: 130,
    predict: { on: true },
    linked: ["HOOD", "ICE", "CME", "DKNG"],
    settlement: {
      grade: "candidate",
      why: "Money traded on two venues, one regulated by the CFTC. Moving the number means trading, and paying the venues' fees, in public. Not for settlement yet. DefiLlama's terms bar commercial use without its written consent. Kalshi's data terms bar building an index on its volume without Kalshi's. Polymarket's terms bar calculating an index from its data without its written agreement. No source with clean terms has been found (checked Dec 24 2026).",
      manipulation: "Expensive. Adding a dollar of volume means trading a dollar of contracts on Kalshi or Polymarket.",
      fallback: "DefiLlama publishes a day about a day late and keeps filling it in for hours after. From Oct 6 2026 a day prints only once both venues also have the day after it, about two days late. Until then it stays open and nothing settles. A day that never lands is void.",
      precision: "US dollars of notional volume, as DefiLlama reports each venue, summed and rounded to the cent.",
      version: YESNO_RULE_VERSION,
    },
  },
  {
    ticker: "TRENCHES",
    slug: "trenches",
    name: "Memecoin launchpad fees",
    counts: "Fees paid on memecoin launchpads per day, in dollars, added across thirteen launchpads on Solana, BNB Chain, Base, Tron and other chains, as DefiLlama counts them.",
    // Display names, one per slug below, in the same order.
    constituents: ["pump.fun", "Raydium LaunchLab", "Bonk.fun", "Flap", "Graphite Protocol", "Meteora Dynamic Bonding Curve", "Four.meme", "Clanker", "Moonshot", "Jupiter Studio", "Bags", "Zora Coins", "SunPump"],
    unit: ["dollar", "dollars"],
    format: "usd",
    source: {
      name: "DefiLlama, daily fees by protocol, Launchpad category",
      url: "https://defillama.com/fees/chains",
      terms: "DefiLlama open API. Fees are computed and published by DefiLlama; Tickerz adds up the launchpads listed on this page once an hour.",
      termsUrl: "https://api-docs.defillama.com/",
      attribution: "Fee figures are computed and published by DefiLlama.",
    },
    // The launchpads by DefiLlama slug, in the order of `constituents`, which names them on the page.
    fetch: {
      kind: "defillama_fees",
      slugs: [
        "pump.fun",
        "launchlab",
        "bonk.fun-launchpad",
        "flap-sh",
        "graphite-protocol",
        "meteora-dynamic-bonding-curve",
        "four.meme",
        "clanker",
        "moonshot-create",
        "jupiter-studio",
        "bags",
        "zora-coins",
        "sunpump",
      ],
    },
    cadence: "Daily, one day late",
    step: 1,
    baseline: "daily",
    trailingPartial: 0,
    live: false,
    window: 130,
    predict: { on: true },
    linked: ["HOOD", "COIN", "SOL", "BNB", "PUMP", "BONK"],
    settlement: {
      grade: "candidate",
      why: "Fees are money paid on chain, so moving the number means paying them in public, though a launchpad's operator or a coin's creator can get part back. Not for settlement yet. DefiLlama's terms bar commercial use without its written consent. No launchpad was found to publish its own daily fees (checked Dec 24 2026). Reading fees from the chains needs a node whose terms allow it (checked Oct 5 2026). The thirteen constituents are named on this page; a change to them is a new rulebook version.",
      manipulation: "Moderate. Adding a dollar to the day means paying a dollar in launchpad fees, in public, but not every payer loses it: a launchpad's operator gets its own share back, and a coin's creator gets the creator fees and token taxes sent to them. For them the cost is only the part that goes to others.",
      fallback: "DefiLlama publishes a day about a day late. Until the day lands, it stays open and nothing settles. A day that never lands is void.",
      precision: "US dollars, as DefiLlama reports each launchpad, summed across the thirteen and rounded to the cent.",
      version: RULEBOOK_VERSION,
    },
  },
];

/**
 * Indexes with a yearly cycle that the score does not adjust, so it is not set as `seasonal`: Arctic sea ice grows every
 * winter, Mauna Loa CO2 peaks every May, the Earth turns fastest around July and Britain's morning climb runs latest around
 * December. Their usual (src/lib/usual.ts) reads the same time of year all the same.
 */
export const YEARLY_CYCLE: ReadonlySet<string> = new Set(["ICE", "PPM", "LONGDAY", "MORNING"]);
/** Whether an index's usual reads the same time of year in earlier years (usualsBySeason) rather than the readings just before. */
export function usualBySeason(def: Pick<IndexDef, "ticker" | "seasonal">): boolean {
  return Boolean(def.seasonal) || YEARLY_CYCLE.has(def.ticker);
}
/** How an index's usual is read (usual.ts), for its page and for the public API, which the iPhone app reads. */
export function usualRuleOf(def: Pick<IndexDef, "ticker" | "seasonal" | "step" | "baseline">): { season: boolean; monthly: boolean; stride: number } {
  return { season: usualBySeason(def), monthly: def.step === "month", stride: def.baseline === "weekday" ? 7 : 1 };
}

/** A retired index's last definition, for the kept reader code and for replaying history. Null for a live ticker. */
export function retiredIndexByTicker(ticker: string): IndexDef | null {
  const t = ticker.replace(/^\$/, "").toUpperCase();
  return RETIRED_INDICES.find((d) => d.ticker === t) ?? null;
}

/** Slugs of the first prototype that continue as a ticker of this set. Old links redirect to the new page. */
export const SLUG_ALIASES: Record<string, string> = {
  // The first prototype's porn slugs continue as $GOON, rebuilt November 11 2026 on Chrome's own list.
  onlyfans: "goon",
  porntraffic: "goon",
};

/**
 * Slugs with no successor: the first prototype's; $RATS, removed September 24 2026; and $GOON, $SINGLE and $TILT,
 * removed October 1 2026 with their Wikipedia pageview source; $CRIME (Chicago only, which nobody settles on),
 * retired October 5 2026; and $MODELS with its old slugs hftrend and agi, retired October 6 2026 (the Hugging Face
 * trending score is not a clean source to settle on); and $GIGS and $WAGE, retired November 12 2026 with Index
 * Machina, and $YESNO (with its first slug, predict) and $TRENCHES, retired December 27 2026 with DefiLlama
 * (RETIRED_INDICES above). Their pages redirect to /x; their history stays.
 * $GOON and $TILT came back on November 11 2026 on real sources (Chrome's top sites, New York's betting handle),
 * so their slugs are live again; the Wikipedia rows stay under the old keys and are never read (IndexDef.store).
 */
export const RETIRED_SLUGS: readonly string[] = ["cannabis-ma", "nycnoise", "steam", "ghai", "rats", "nycrats", "single", "crime", "chicrime", "models", "hftrend", "agi", "gigs", "wage", "yesno", "trenches", "predict"];

/** The index for a URL segment: its slug, its ticker, or an old slug that continues as it (SLUG_ALIASES). */
export function indexBySlug(slug: string): IndexDef | null {
  const s = slug.toLowerCase();
  const target = SLUG_ALIASES[s] ?? s;
  return INDICES.find((d) => d.slug === target || d.ticker.toLowerCase() === target) ?? null;
}

/** Whether a URL segment is a retired slug of the first prototype (or its old ticker, CANNABIS.MA). */
export function isRetiredSlug(slug: string): boolean {
  const s = slug.toLowerCase().replace(/\./g, "-");
  return RETIRED_SLUGS.includes(s);
}

/**
 * The first period an index counts: its reader's `from`, or null when it has none. A row on file from before it is not
 * shown, scored, listed or served (store.ts); the table and the daily proofs keep it as recorded. $DUMP has such rows
 * since its start moved to May 2023 (Dec 24 2026).
 */
export function startOf(ticker: string): string | null {
  const f = indexByTicker(ticker)?.fetch;
  return f && "from" in f && f.from ? f.from : null;
}

/**
 * Numbers Tickerz published and took back because they were wrong, with nothing right to put in their place. The row
 * stays in index_levels as it was recorded, and nothing reads it: countsPeriod is false for it, so no page, score,
 * series, forecast, call or signed report uses the number, and the cron never writes over it (store.ts). The number
 * itself is kept here, and /api/indices/{ticker} serves this list as `withdrawn`. A number that can be counted again is
 * corrected instead (oracle/rules.ts RULE_CORRECTIONS). Lines are added, never edited or removed.
 */
export type Withdrawn = { ticker: string; period: string; value: number; recorded_at: string; withdrawn: string; why: string };
export const WITHDRAWN: readonly Withdrawn[] = [
  {
    ticker: "NAIRA",
    period: "2026-12-25",
    value: 80782100293.48,
    recorded_at: "2026-12-26T00:40:30.278Z",
    withdrawn: "2026-12-26",
    why: "One sale took nearly every dollar out of the one pool the index reads. For 23 blocks the pool's price was hundreds of trillions of naira per dollar. The day has no fix.",
  },
];
export const withdrawnOf = (ticker: string): Withdrawn[] => WITHDRAWN.filter((w) => w.ticker === ticker);
const WITHDRAWN_KEYS: ReadonlySet<string> = new Set(WITHDRAWN.map((w) => `${w.ticker}:${w.period}`));

/** Numbers Tickerz first published because it misread the source: in a file of its own, small enough for a browser. */
export { MISREAD, misreadOf, type Misread } from "./misreads";

/** Whether an index still counts a period: not one withdrawn, and true for a key that is not a live index (a companion, a retired one). */
const starts = new Map<string, string | null>();
export function countsPeriod(ticker: string, period: string): boolean {
  if (WITHDRAWN_KEYS.has(`${ticker}:${period}`)) return false;
  // Asked for every row of the board, so each index is looked up once.
  if (!starts.has(ticker)) starts.set(ticker, startOf(ticker));
  const start = starts.get(ticker) ?? null;
  return start === null || period >= start;
}

export function indexByTicker(ticker: string): IndexDef | null {
  const t = ticker.replace(/^\$/, "").toUpperCase();
  return INDICES.find((d) => d.ticker === t) ?? null;
}

/** The key an index's rows are stored and sealed under: its ticker, unless a retired index used that ticker first. */
export function storeKey(def: Pick<IndexDef, "ticker" | "store">): string {
  return def.store ?? def.ticker;
}

/** Tickers whose rows live under another key, as store key to ticker and ticker to store key. */
export const STORE_TO_TICKER: ReadonlyMap<string, string> = new Map(INDICES.filter((d) => d.store).map((d) => [d.store!, d.ticker]));
export const TICKER_TO_STORE: ReadonlyMap<string, string> = new Map(INDICES.filter((d) => d.store).map((d) => [d.ticker, d.store!]));

/** Rows as the store keys them: an index with its own store key is written and sealed under it. */
export function toStoreRows<T extends { ticker: string }>(rows: readonly T[]): T[] {
  return rows.map((r) => (TICKER_TO_STORE.has(r.ticker) ? { ...r, ticker: TICKER_TO_STORE.get(r.ticker)! } : r));
}

/**
 * Rows as everything outside the store sees them: a row under a store key is handed out under its ticker, and a row
 * a retired index left under a ticker that is in use again is dropped.
 */
export function fromStoreRows<T extends { ticker: string }>(rows: readonly T[]): T[] {
  return rows.filter((r) => !TICKER_TO_STORE.has(r.ticker)).map((r) => (STORE_TO_TICKER.has(r.ticker) ? { ...r, ticker: STORE_TO_TICKER.get(r.ticker)! } : r));
}

/** Whether something stored on `day` under `ticker` belongs to the index of that name today, not to a retired one that used the ticker first. */
export function sameIndexOn(ticker: string, day: string): boolean {
  const def = indexByTicker(ticker);
  return def != null && (!def.since || day >= def.since);
}

/** The human indexes first, in the registry's order, then the rest: the order a list leads with. */
export function leadFirst<T>(items: readonly T[], defOf: (x: T) => Pick<IndexDef, "lead">): T[] {
  return [...items.filter((x) => defOf(x).lead), ...items.filter((x) => !defOf(x).lead)];
}

/** Retired tickers that counted harm to people. Frozen history (past Closes, cards, emails) still carries their rows. */
export const RETIRED_SEE_ONLY: readonly string[] = ["CRIME"];

/**
 * Whether a row's ticker is see only: a live index with the harm flag, or a retired one that had it, so a past Close
 * replayed after $CRIME's retirement (2026-10-05) never leads with it or offers it as a call.
 */
export function seeOnlyTicker(ticker: string): boolean {
  const t = ticker.replace(/^\$/, "").toUpperCase();
  return Boolean(indexByTicker(t)?.harm) || RETIRED_SEE_ONLY.includes(t);
}

/** What a run's report says for an index whose source key is unset (IndexDef.sourceKey): skipped, not failed. */
export const SOURCE_KEY_NOT_SET = "source_key_not_set";
/** Whether an index's source key, if it needs one, is set. Reads the variable's presence only; the value is never shown. */
export function sourceKeySet(def: Pick<IndexDef, "sourceKey">, env: Record<string, string | undefined> = process.env): boolean {
  return !def.sourceKey || Boolean(env[def.sourceKey.env]?.trim());
}

/** A level as the API may serve it: null when the source's terms keep levels out of the API (source.withheld). */
export function apiLevel(def: Pick<IndexDef, "source">, v: number | null | undefined): number | null {
  return def.source.withheld || v == null ? null : v;
}

/** The grade word shown after the name on the board: "see only" for a count of harm to people, the grade otherwise. */
export function gradeWord(def: Pick<IndexDef, "harm" | "settlement">): string {
  return def.harm ? "see only" : def.settlement.grade;
}

/** The level formatters live in format.ts, which has no imports, so client code can use them without the registry. */
export { formatExact, formatLevel } from "./format";
