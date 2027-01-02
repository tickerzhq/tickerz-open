/**
 * The machine-readable rule of each Tickerz index: what is read, how it becomes the number, when it prints, how it is
 * revised, and whether its source's terms let a market settle on it. Built from the registry (registry.ts), which stays
 * the one place an index is defined; this file adds only what the registry does not say in a form code can check.
 *
 * A rule has an integer version and a hash: sha256 of its canonical JSON (canonical.ts). Every signed report names
 * both, and the Solana feed holds the hash, so a reader can check which rule a print was counted under. A change to any
 * field below is a new version, announced on /methodology before it applies (docs/Methodology.md, Rule changes).
 *
 * Settleable means all of these together: the Oracle reads it again before it signs (coverage.ts RECOUNTED), the source's terms
 * allow it (rights "clean", with the clause quoted), the grade is not display, it is not about deaths or violence (the
 * harm flag), it has no other exclusion under coverage.ts OFF_SETTLEMENT or AWAITING_ANNOUNCEMENT, and no announced rule version is still pending (coverage.ts
 * settleablePending). Anything else is still published and signed, as display: a contract should not settle on it,
 * and the feed says so (grade 0).
 *
 * The signing rule (founder, Dec 7 2026): if Tickerz publishes the number, the oracle signs it. That includes sources
 * that need consent, blocked ones ($YESNO, $TRENCHES) and counts of harm ($OD). A signature proves what Tickerz
 * published and when; it never makes a number settleable. Grade and settleable come only from the rule below. The
 * numbers are already published on the site, so a signed display copy adds no new rights question. A Solana feed is
 * made only for a settleable rule (and the six that have one): a display feed has no reader.
 */
import BITE_RECOUNT from "../../data/bite-recount.json";
import { FX_MAX_SWING } from "../indices/fx";
import { DSA_DAYS, PLATFORMS_NEEDED, PLATFORM_MIN, dsaFileUrl } from "../indices/dsa";
import { DGEC_PAGE, DGEC_SHEET, EIA_GASOLINE_TITLE, EIA_GASOLINE_URL, MASE_PRICES_URL } from "../indices/fuel";
import { INDEC_CPI_URL, SSB_PXWEB_API } from "../indices/world";
import { ELEXON_DEMAND, LICHESS_COUNTS, MORNING_MIN_DAYS, SG_PAWN_SERIES, SG_PAWN_URL, SWPC_CYCLE, USNO_FINALS } from "../indices/strange";
import {
  DKTECH_CODE, DKTECH_MIN_TENTHS, ENERGINET_API, JP_BEARS_PDF, MY_PLEDGES_CSV, ZURICH_COUNTS, ZURICH_LOCATION,
  ZURICH_SQL_API, ZURICH_WALK_FROM,
} from "../indices/traces";
import { GIFT_API, LFB_DATASET, LFB_TAIL_DAYS, NESO_HIGH, NESO_LOW, NESO_PACKAGE, NESO_SQL_API } from "../indices/oddities";
import { INAH_ZONES_CSV, MY_BLOOD_CSV, QLD_POKIES_CSV } from "../indices/ledgers";
import { EFTS, textQueries } from "../indices/edgar";
import { TOCK_ROW_LIMIT, TOCK_ROW_RULES } from "../indices/tockRows";
import { MACHINE_DAYS, OPENROUTER_DAILY } from "../indices/aiUse";
import { INDICES, RETIRED_INDICES, indexByTicker, type IndexDef } from "../indices/registry";
import { SENSES_PAGE, sensesUrl } from "../indices/senses";
import { canonicalHash, canonicalJson } from "./canonical";
import type { Cadence } from "./solanaFeed";
import { GRADE_RAISED, SETTLEABLE_FROM, SETTLEMENT_CHANGES, appliesAfter, changeFrom, settleablePending, isRecounted, offSettlement } from "./coverage";
import { must } from "../must";

export type Rights = {
  status: "clean" | "consent_needed" | "blocked";
  /** The terms page the clause is from. */
  url: string;
  /** The clause, word for word, as read on `checked`. */
  clause: string;
  checked: string;
};

const BLS_RIGHTS: Rights = {
  status: "clean",
  url: "https://www.bls.gov/opub/copyright-information.htm",
  clause: "You are free to use our public domain material without specific permission, although we do ask that you cite the Bureau of Labor Statistics as the source.",
  checked: "2026-10-07",
};

/** The stablecoin FX fixes (fx.ts): chain data Tickerz counts itself, read only through endpoints whose terms allow it. */
const FX_RIGHTS: Rights = {
  status: "clean",
  url: "https://www.publicnode.com/terms",
  clause: "Swap events read from the chain and counted by Tickerz; no exchange or vendor data. PublicNode's terms: \"Blockchain data returned by the Endpoints is not Service Content. You may use it in your own applications and services, including displaying it to your users, but you may not resell access to the Endpoints or such data as a standalone product, such as an RPC or data API service, without our prior written consent.\" Celo's Forno (docs.celo.org/build/tools/nodes/forno): \"Forno is a free service with no terms of service or uptime guarantees, and is rate limited.\" (both read December 7 2026).",
  checked: "2026-12-07",
};

const NOLA_RIGHTS: Rights = {
  status: "clean",
  url: "https://creativecommons.org/publicdomain/zero/1.0/legalcode",
  clause: "Affirmer hereby overtly, fully, permanently, irrevocably and unconditionally waives, abandons, and surrenders all of Affirmer's Copyright and Related Rights and associated claims and causes of action",
  checked: "2026-12-10",
};

const EDGAR_RIGHTS: Rights = {
  status: "clean",
  url: "https://www.sec.gov/about/privacy-information",
  clause: "Information presented on sec.gov is considered public information and may be copied or further distributed by users of the web site without the SEC’s permission. Please consider appropriate citation to the SEC as the source.",
  checked: "2026-12-12",
};

const RIGHTS: Record<string, Rights> = {
  QFEAR: EDGAR_RIGHTS,
  AIFIRED: EDGAR_RIGHTS,
  RESTATED: EDGAR_RIGHTS,
  CHAPTER11: EDGAR_RIGHTS,
  DELIST: EDGAR_RIGHTS,
  GOINGCONCERN: EDGAR_RIGHTS,
  PERM: NOLA_RIGHTS,
  STRPA: NOLA_RIGHTS,
  NAIRA: FX_RIGHTS,
  REAIS: FX_RIGHTS,
  LAYOFFS: {
    status: "clean",
    url: "https://www.dol.gov/general/aboutdol/copyright",
    clause: "Materials created by the federal government are generally part of the public domain and may be used, reproduced and distributed without permission.",
    checked: "2026-10-07",
  },
  JOBS: BLS_RIGHTS,
  UNEMP: BLS_RIGHTS,
  CPI: BLS_RIGHTS,
  CORECPI: BLS_RIGHTS,
  MINTS: {
    status: "consent_needed",
    url: "https://www.alchemy.com/terms-conditions",
    clause: "Read through Alchemy, whose terms have not confirmed in writing that derived counts may be published for settlement. Clean once two providers whose terms allow it are wired (tickerz-kit Research/oracle-sources-2026-10-07).",
    checked: "2026-10-07",
  },
  YESNO: {
    status: "blocked",
    url: "https://api-docs.defillama.com/",
    clause: "DefiLlama's terms bar commercial use without its written consent, and Kalshi's data terms bar building an index on its volume without Kalshi's (tickerz-kit Research/sources-2026-10-05).",
    checked: "2026-10-05",
  },
  TRENCHES: {
    status: "blocked",
    url: "https://api-docs.defillama.com/",
    clause: "DefiLlama's terms bar commercial use without its written consent (tickerz-kit Research/sources-2026-10-05).",
    checked: "2026-10-05",
  },
  GIGS: {
    status: "clean",
    url: "https://base.org/terms-of-service",
    clause: "Read from Base's public node. Base's terms cover \"the Coinbase Sequencer, Base Testnet, Basenames Interface, Basenames Profile Pages, and Dashboard\" and have no scraping or data mining clause (tickerz-kit Research/sources-2026-10-05, second run).",
    checked: "2026-10-05",
  },
  WAGE: {
    status: "clean",
    url: "https://base.org/terms-of-service",
    clause: "Read from Base's public node. Base's terms cover \"the Coinbase Sequencer, Base Testnet, Basenames Interface, Basenames Profile Pages, and Dashboard\" and have no scraping or data mining clause (tickerz-kit Research/sources-2026-10-05, second run).",
    checked: "2026-10-05",
  },
  // The human indexes (November 11 2026). Clauses read that day: tickerz-kit Research/human-indexes-2026-11-11.
  GOON: {
    status: "consent_needed",
    url: "https://developer.chrome.com/docs/crux/methodology",
    clause: "\"CrUX datasets by Google are licensed under a Creative Commons Attribution 4.0 International License.\" The licence allows the use. The file is read from a public copy of Google's table that states no licence of its own, and the count rests on Tickerz's own name patterns, so it is not offered for settlement.",
    checked: "2026-11-11",
  },
  AIGF: {
    status: "consent_needed",
    url: "https://developer.chrome.com/docs/crux/methodology",
    clause: "\"CrUX datasets by Google are licensed under a Creative Commons Attribution 4.0 International License.\" The licence allows the use. The file is read from a public copy of Google's table that states no licence of its own, and the count rests on Tickerz's own list of sites, so it is not offered for settlement.",
    checked: "2026-11-11",
  },
  LONELY: {
    status: "clean",
    url: "https://www.census.gov/data/tables/2026/demo/hhp/2607.html",
    clause: "A work of the US government. 17 U.S.C. 105: \"Copyright protection under this title is not available for any work of the United States Government\".",
    checked: "2026-11-11",
  },
  TILT: {
    status: "consent_needed",
    url: "https://gaming.ny.gov/revenue-reports",
    clause: "The New York State Gaming Commission states no licence for its report files and its site says \"All rights reserved\". The figures are facts reported to a regulator. Settlement on them needs the Commission's word.",
    checked: "2026-11-11",
  },
  BROKE: {
    status: "clean",
    url: "https://www.consumerfinance.gov/data-research/consumer-complaints/",
    clause: "The Consumer Complaint Database API states its licence in its own metadata: \"license\": \"CC0\".",
    checked: "2026-11-11",
  },
  STRAPPED: {
    status: "clean",
    url: "https://www.fbi.gov/file-repository/cjis/nics_firearm_checks_-_month_year.pdf",
    clause: "A work of the US government. 17 U.S.C. 105: \"Copyright protection under this title is not available for any work of the United States Government\".",
    checked: "2026-11-11",
  },
  LASTCALL: {
    status: "clean",
    url: "https://comptroller.texas.gov/about/policies/privacy.php",
    clause: "\"Information on CPA's sites is public domain and may be copied and used as permitted by law\".",
    checked: "2026-11-11",
  },
  OD: {
    status: "clean",
    url: "https://data.cdc.gov/d/xkb8-kh2a",
    clause: "The dataset's licence field reads \"Public Domain U.S. Government\". See only: a count of deaths is published and never settled on.",
    checked: "2026-11-11",
  },
  SHELTER: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"There are no restrictions on the use of Open Data\" (NYC Open Data, as quoted in the November 11 2026 research; the page was not reread when the index was built).",
    checked: "2026-11-11",
  },
  SAD: {
    status: "clean",
    url: "https://data.cdc.gov/d/eze9-ahe5",
    clause: "A CDC product, a work of the US government (17 U.S.C. 105). The dataset's own licence field is empty; its sister datasets read \"Public Domain U.S. Government\".",
    checked: "2026-11-11",
  },
  // The second batch (November 12 2026). Clauses read that day: tickerz-kit Research/fringe-deep-2026-11-12.
  SURRENDER: {
    status: "consent_needed",
    url: "https://data.montgomerycountymd.gov/d/kme5-zqck",
    clause: "Montgomery County's file states its licence as \"Public Domain\". The Austin and Dallas files state no licence in their metadata (read November 12 2026), so the sum is not offered for settlement.",
    checked: "2026-11-12",
  },
  DARKWEB: {
    status: "clean",
    url: "https://metrics.torproject.org/about.html",
    clause: "\"Data on this site is freely available under a CC0 no copyright declaration\" (as quoted in the November 12 2026 research).",
    checked: "2026-11-12",
  },
  PWNED: {
    status: "clean",
    url: "https://haveibeenpwned.com/API/v3",
    clause: "\"This work is licensed under a Creative Commons Attribution 4.0 International License ... you must identify Have I Been Pwned as the source\" (as quoted in the November 12 2026 research).",
    checked: "2026-11-12",
  },
  ZERODAY: {
    status: "clean",
    url: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
    clause: "A work of the US government. 17 U.S.C. 105: \"Copyright protection under this title is not available for any work of the United States Government\".",
    checked: "2026-11-12",
  },
  BOOM: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"There are no restrictions on the use of Open Data\" (NYC Open Data, as quoted in the November 11 2026 research).",
    checked: "2026-11-12",
  },
  COE: {
    status: "clean",
    url: "https://data.gov.sg/open-data-licence",
    clause: "\"You can use, access, download, copy, distribute, transmit, modify and adapt the datasets, or any derived analyses or applications, whether commercially or non-commercially\", with a notice naming the dataset and the licence (read November 12 2026).",
    checked: "2026-11-12",
  },
  // The third batch (November 12 2026).
  ROADKILL: {
    status: "clean",
    url: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
    clause: "\"Any user of this website providing any software application, or other secondary or derivative application using data supplied at this website shall\" include the city's disclaimer, which the source carries. The city may order a use to stop (read November 12 2026; the same terms as $CRIME).",
    checked: "2026-11-12",
  },
  POTHOLE: {
    status: "clean",
    url: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
    clause: "\"Any user of this website providing any software application, or other secondary or derivative application using data supplied at this website shall\" include the city's disclaimer, which the source carries. The city may order a use to stop (read November 12 2026; the same terms as $CRIME).",
    checked: "2026-11-12",
  },
  JUNKER: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"There are no restrictions on the use of Open Data\" (NYC Open Data, as quoted in the November 11 2026 research).",
    checked: "2026-11-12",
  },
  LEAF: {
    status: "clean",
    url: "https://www.statcan.gc.ca/en/terms-conditions/open-licence",
    clause: "\"Statistics Canada grants you a worldwide, royalty-free, non-exclusive licence to: use, reproduce, publish, freely distribute, or sell the Information\", with a source notice that it does not endorse the product (read November 12 2026).",
    checked: "2026-11-12",
  },
  ICE: {
    status: "clean",
    url: "https://nsidc.org/data/g02135/versions/4",
    clause: "\"As a condition of using these data, you must cite the use of this data set\" (read November 12 2026). No other restriction is stated; the citation is carried with the source.",
    checked: "2026-11-12",
  },
  // The fourth batch (November 13 2026).
  EVICTED: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"There are no restrictions on the use of Open Data\" (NYC Open Data, as quoted in the November 11 2026 research).",
    checked: "2026-11-13",
  },
  TAXMAN: {
    status: "clean",
    url: "https://data.ny.gov/download/77gx-ii52/application%2Fpdf",
    clause: "OPEN-NY Terms of Use: \"The State grants you a non-exclusive, revocable license to use the Content contained on this website in a manner consistent with the Terms of Use\", and the terms \"do not contain restrictions requiring members of the public to use attribution, to re-post the license terms with any re-uses of the data, to impose share-alike or technical restrictions, nor require the public to obtain pre-approval before re-use of the data\" (read November 13 2026). The licence can be revoked.",
    checked: "2026-11-13",
  },
  TENTS: {
    status: "clean",
    url: "https://opendatacommons.org/licenses/pddl/1-0/",
    clause: "San Francisco's 311 file carries the Open Data Commons Public Domain Dedication and License; Seattle's encampment file is marked Public Domain, and Seattle's Open Data Policy says an open license means \"no restrictions on copying, publishing, further distributing, modifying or using the data for a noncommercial or commercial purpose\" (both read November 13 2026).",
    checked: "2026-11-13",
  },
  EBT: {
    status: "clean",
    url: "https://data.ny.gov/download/77gx-ii52/application%2Fpdf",
    clause: "OPEN-NY Terms of Use: \"The State grants you a non-exclusive, revocable license to use the Content contained on this website in a manner consistent with the Terms of Use\", and the terms \"do not contain restrictions requiring members of the public to use attribution, to re-post the license terms with any re-uses of the data, to impose share-alike or technical restrictions, nor require the public to obtain pre-approval before re-use of the data\" (read November 13 2026). The licence can be revoked.",
    checked: "2026-11-13",
  },
  // The fifth batch (November 13 2026).
  COYOTE: { status: "clean", url: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html", clause: "\"Any user of this website providing any software application, or other secondary or derivative application using data supplied at this website shall\" include the city's disclaimer, which the source carries. The city may order a use to stop (read November 12 2026; the same terms as $CRIME).", checked: "2026-11-13" },
  UNDERWATER: {
    status: "consent_needed",
    url: "https://opendata.maryland.gov/d/w3bc-8mnv",
    clause: "The file's licence field is empty and no terms of use for Maryland's open data portal could be found on November 13 2026 (its footer links Contact, Privacy and Accessibility only). The figures are filings reported to a regulator. Settlement on them needs the state's word.",
    checked: "2026-11-13",
  },
  TAG: {
    status: "clean",
    url: "https://opendatacommons.org/licenses/pddl/1-0/",
    clause: "San Francisco's 311 file carries the Open Data Commons Public Domain Dedication and License (read November 13 2026).",
    checked: "2026-11-13",
  },
  PARLAY: {
    status: "clean",
    url: "https://data.ct.gov/d/xf6g-659c",
    clause: "The file's licence field on Connecticut's open data portal reads Public Domain (read November 13 2026).",
    checked: "2026-11-13",
  },
  KENO: {
    status: "clean",
    url: "https://data.ny.gov/download/77gx-ii52/application%2Fpdf",
    clause: "OPEN-NY Terms of Use: \"The State grants you a non-exclusive, revocable license to use the Content contained on this website in a manner consistent with the Terms of Use\", and the terms \"do not contain restrictions requiring members of the public to use attribution, to re-post the license terms with any re-uses of the data, to impose share-alike or technical restrictions, nor require the public to obtain pre-approval before re-use of the data\" (read November 13 2026). The licence can be revoked.",
    checked: "2026-11-13",
  },
  BITE: {
    status: "consent_needed",
    url: "https://www.dallasopendata.com/stories/s/Terms-of-Use-for-Dallas-OpenData/5dr7-2kgq",
    clause: "Dallas OpenData Terms of Use: \"Your use of the Data is subject to these terms of use, which constitute a legal agreement between You and the City of Dallas\". They name no licence, bar no derivative work and make the user indemnify the city; the file's own licence field is empty (read November 13 2026). Settlement on it needs the city's word.",
    checked: "2026-11-13",
  },
  DUMP: {
    status: "clean",
    url: "https://data.oaklandca.gov/d/quth-gb8e",
    clause: "The file's licence field on Oakland's open data portal reads Public Domain (read November 13 2026).",
    checked: "2026-11-13",
  },
  ROBOCAR: {
    status: "clean",
    url: "https://opendatacommons.org/licenses/pddl/1-0/",
    clause: "San Francisco's 311 file carries the Open Data Commons Public Domain Dedication and License (read November 13 2026).",
    checked: "2026-11-13",
  },
  STRAY: { status: "clean", url: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html", clause: "\"Any user of this website providing any software application, or other secondary or derivative application using data supplied at this website shall\" include the city's disclaimer, which the source carries. The city may order a use to stop (read November 12 2026; the same terms as $CRIME).", checked: "2026-11-13" },
  ROCKS: {
    status: "consent_needed",
    url: "https://ssd.jpl.nasa.gov/about/",
    clause: "JPL Solar System Dynamics asks users to cite the data (\"Solar System Dynamics. (Downloaded Year, Month, Date). (Title of the Page). https://ssd.jpl.nasa.gov\") and names no licence for its APIs; JPL is run by Caltech, so its work is not automatically a US government work (read November 13 2026). Settlement on it needs JPL's word.",
    checked: "2026-11-13",
  },
  FLYBY: {
    status: "consent_needed",
    url: "https://ssd.jpl.nasa.gov/about/",
    clause: "JPL Solar System Dynamics asks users to cite the data (\"Solar System Dynamics. (Downloaded Year, Month, Date). (Title of the Page). https://ssd.jpl.nasa.gov\") and names no licence for its APIs; JPL is run by Caltech, so its work is not automatically a US government work (read November 13 2026). Settlement on it needs JPL's word.",
    checked: "2026-11-13",
  },
  BIGQUAKE: {
    status: "clean",
    url: "https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits",
    clause: "USGS: information produced by the US Geological Survey is in the US public domain; credit the USGS (read November 13 2026).",
    checked: "2026-11-13",
  },
  PPM: {
    status: "clean",
    url: "https://gml.noaa.gov/webdata/ccgg/trends/co2/co2_mm_mlo.csv",
    clause: "The file's own header: \"These data are made freely available to the public and the scientific community\"; NOAA asks for credit. A work of a US government laboratory (read November 13 2026).",
    checked: "2026-11-13",
  },
  KPSTORM: {
    status: "clean",
    url: "https://kp.gfz.de/app/files/Kp_ap_Ap_SN_F107_since_1932.txt",
    clause: "The file's own header: \"LICENSE: CC BY 4.0, except for the sunspot numbers contained in this file, which have the CC BY-NC 4.0 license\". Tickerz reads only the Kp columns and credits GFZ with the citation it asks for (read November 13 2026).",
    checked: "2026-11-13",
  },
  SPIN: {
    status: "clean",
    url: "https://data.ct.gov/d/imqd-at3c",
    clause: "The file's licence field on Connecticut's open data portal reads Public Domain (read November 13 2026).",
    checked: "2026-11-13",
  },
  TSA: {
    status: "clean",
    url: "https://www.tsa.gov/privacy-policy",
    clause: "TSA's website notice, under Ownership: \"Information presented on the website is considered public information and may be distributed or copied.\" The numbers are a US federal agency's own count (read November 18 2026).",
    checked: "2026-11-18",
  },
  EO: {
    status: "clean",
    url: "https://www.govinfo.gov/content/pkg/FR-2026-11-17/pdf/FR-2026-11-17-FrontMatter.pdf",
    clause: "The masthead of every daily Federal Register: \"There are no restrictions on the republication of material appearing in the Federal Register.\" FederalRegister.gov limits programmatic access to its developer API, which is what Tickerz reads (read November 18 2026).",
    checked: "2026-11-18",
  },
  GRID: {
    status: "clean",
    url: "https://www.eia.gov/about/copyrights_reuse.php",
    clause: "EIA's Copyrights and Reuse page, under Public domain and use of EIA content: \"U.S. government publications are in the public domain and are not subject to copyright protection. You may use and/or distribute any of our data, files, databases, reports, graphs, charts, and other information products that are on our website or that you receive through our email distribution service.\" EIA asks to be cited as the source; the index page names it (read December 7 2026).",
    checked: "2026-12-07",
  },
  GALLON: {
    status: "clean",
    url: "https://www.eia.gov/about/copyrights_reuse.php",
    clause: "EIA's Copyrights and Reuse page, under Public domain and use of EIA content: \"U.S. government publications are in the public domain and are not subject to copyright protection. You may use and/or distribute any of our data, files, databases, reports, graphs, charts, and other information products that are on our website or that you receive through our email distribution service.\" EIA asks to be named as the source with the publication date; the index page names it (read December 29 2026).",
    checked: "2026-12-29",
  },
  LITRE: {
    status: "clean",
    url: "https://www.ecologie.gouv.fr/mentions-legales",
    clause: "\"Sauf mention explicite de propriété intellectuelle détenue par des tiers, les contenus de ce site sont proposés sous licence ouverte Etalab 2.0. Vous êtes notamment libres de les reproduire, copier, modifier, extraire, transformer, communiquer diffuser, redistribuer, publier, transmettre et exploiter sous réserve de mentionner leur source, leur date de dernière mise à jour et ne pas induire en erreur des tiers quant aux informations qui y figurent.\" (the ministry's legal notice, updated October 5 2026, read December 29 2026). In English: the site's contents may be copied, changed, redistributed and used, if the source and the date of the last update are named and nobody is misled. The index names the ministry and when it updates the file.",
    checked: "2026-12-29",
  },
  BENZINA: {
    status: "clean",
    url: "https://sisen.mase.gov.it/dgsaie/open-data",
    clause: "\"Questo sito web mette a disposizione il proprio patrimonio informativo condividendo i dati in formato aperto. Questi dati possono essere riutilizzati liberamente secondo i termini della licenza IODL 2.0. In poche parole, si autorizza la riproduzione e la diffusione dei dati pubblicati in questo sito a condizione di citarne la fonte. Fonte: Ministero dell'ambiente e della sicurezza energetica - Direzione generale fonti energetiche e titoli abilitativi.\" (the ministry's open data page, read December 29 2026). In English: the site's data may be reused freely under the Italian Open Data Licence 2.0, if the source is named. The index names it.",
    checked: "2026-12-29",
  },
  FORMD: {
    status: "clean",
    url: "https://www.sec.gov/about/privacy-information",
    clause: "The SEC's privacy and website notice, under Website Dissemination: \"Information presented on sec.gov is considered public information and may be copied or further distributed by users of the web site without the SEC’s permission.\" EDGAR's form index is the SEC's own record of filings (read December 7 2026).",
    checked: "2026-12-07",
  },
  NEWBIZ: {
    status: "clean",
    url: "https://www2.census.gov/foia/ds_policies/ds027.pdf",
    clause: "The Census Bureau's policy DS027, Research Transparency and Public Access: \"Data/works created by Census Bureau employees generally are not subject to copyright protection within the United States.\" Business Formation Statistics are a Census Bureau product, a work of the US government (17 U.S.C. 105) (read December 7 2026).",
    checked: "2026-12-07",
  },
  DEFENSE: {
    status: "clean",
    url: "https://www.usaspending.gov/about",
    clause: "USAspending.gov's About page, under Licensing: \"The data on this site is available to copy, adapt, redistribute, or otherwise use for non-commercial or for commercial purposes, subject to the Limitation on Permissible Use of Dun & Bradstreet, Inc. Data noted on the homepage.\" That limitation covers D&B Open Data (business name and address fields) and D&B data; a department's monthly contract total carries none, and Tickerz reads it through USAspending's public API, the access USAspending publishes for programs (read December 7 2026).",
    checked: "2026-12-07",
  },
  LEMON: {
    status: "clean",
    url: "https://datahub.transportation.gov/d/6axg-epim",
    clause: "The dataset's licence field on the Department of Transportation's open data portal reads Public Domain U.S. Government, linking https://www.usa.gov/government-works (read December 7 2026).",
    checked: "2026-12-07",
  },
  RECALLED: {
    status: "clean",
    url: "https://www.cpsc.gov/Recalls/CPSC-Recalls-Application-Program-Interface-API-Information",
    clause: "The CPSC's recalls API page: \"The information is publicly available to consumers and businesses as well as software and application developers.\" The recalls are a US federal agency's own announcements, a work of the US government (17 U.S.C. 105) (read December 7 2026).",
    checked: "2026-12-07",
  },
  CLEARED: {
    status: "clean",
    url: "https://open.fda.gov/license/",
    clause: "openFDA's license page: \"unless otherwise noted, the content, data, documentation, code, and related materials on openFDA is public domain and made available with a Creative Commons CC0 1.0 Universal dedication.\" (read December 7 2026).",
    checked: "2026-12-07",
  },
  // The power batch (Dec 7 2026). Both terms pages read that day.
  MWH: {
    status: "clean",
    url: "https://www.ercot.com/help/terms",
    clause: "ERCOT's Terms of Use, section 5: \"Notwithstanding the foregoing, raw data provided in public portions of this website may be used, reproduced, and redistributed in compilations, charts, and analyses without maintaining such notices.\" California ISO's Privacy and Terms of Use (https://www.caiso.com/privacy-terms-of-use): its materials and information \"may be used by you provided that you keep intact all copyright, trademark and other proprietary notices and that you credit the California ISO when using such materials and/or information.\" The index carries the credit \"Source: California ISO OASIS\" (read December 7 2026).",
    checked: "2026-12-07",
  },
  QUEUE: {
    status: "clean",
    url: "https://www.ercot.com/help/terms",
    clause: "ERCOT's Terms of Use, section 5: \"Notwithstanding the foregoing, raw data provided in public portions of this website may be used, reproduced, and redistributed in compilations, charts, and analyses without maintaining such notices.\" (read December 7 2026).",
    checked: "2026-12-07",
  },
  // The tenth batch (Dec 7 2026). Each seller's terms page read that day, one request each; the clauses word for word.
  H100: {
    status: "consent_needed",
    url: "https://www.digitalocean.com/legal/acceptable-use-policy",
    clause: "Four sellers' own pricing pages; none grants a licence to reuse its prices. Google (https://policies.google.com/terms, effective July 30 2026) bars \"using automated means to access content from any of our services in violation of the machine-readable instructions on our web pages (for example, robots.txt files that disallow crawling, training, or other activities)\"; cloud.google.com/robots.txt does not disallow /products. Lambda (https://lambda.com/legal/terms-of-service, Website Terms of Use, last updated August 2025): \"You must use our Sites in strict compliance with these Terms and all applicable laws or regulations in the relevant jurisdiction(s).\" It grants no licence and bars nothing Tickerz does. DigitalOcean (https://www.digitalocean.com/legal/terms-of-service-agreement, last updated August 22 2026), 2.5: \"DigitalOcean grants you a limited, non-exclusive, non-transferable, non-sublicensable, revocable license to access and use the Websites and/or Services as described in and subject to this TOS.\" Its acceptable use policy (last updated March 20 2026) prohibits \"Monitoring or crawling of a System that impairs or disrupts the System being monitored or crawled, or other harvesting or scraping of any content of the Services.\" Nebius, the reserve (https://docs.nebius.com/legal/terms-of-use), defines the Platform as \"the Nebius Platform and its services and features\" available at https://nebius.com and bars users to \"(i) copy, modify, or create a derivative work of the Platform and services\". Grey for all four, close to against for DigitalOcean and Nebius: settlement needs the sellers' word (read December 7 2026).",
    checked: "2026-12-07",
  },
  // The world batch (Dec 14 2026). Each terms page read that day, one request each; the clauses word for word.
  TARIFF: {
    status: "clean",
    url: "https://fiscaldata.treasury.gov/api-documentation/",
    clause: "\"The data is offered free, without restriction, and available to copy, adapt, redistribute, or otherwise use for non-commercial or commercial purposes.\" (Fiscal Data API documentation, License and Authorization, read December 14 2026).",
    checked: "2026-12-14",
  },
  REFUNDS: {
    status: "clean",
    url: "https://fiscaldata.treasury.gov/api-documentation/",
    clause: "\"The data is offered free, without restriction, and available to copy, adapt, redistribute, or otherwise use for non-commercial or commercial purposes.\" (Fiscal Data API documentation, License and Authorization, read December 14 2026).",
    checked: "2026-12-14",
  },
  EUROCASH: {
    status: "clean",
    url: "https://www.ecb.europa.eu/stats/ecb_statistics/governance_and_quality_framework/html/usage_policy.en.html",
    clause: "\"All publicly available ESCB statistics may be reused free of charge on the condition that the source is quoted (e.g. 'Source: ECB statistics.') and that the statistics (including metadata) are not modified.\" The ESCB provides them \"irrespective of any subsequent commercial or non-commercial use.\" The index carries the source line and prints the published value times 10 to its UNIT_MULT, the value's own SDMX meaning (read December 14 2026).",
    checked: "2026-12-14",
  },
  IRISHHOMES: {
    status: "clean",
    url: "https://www.cso.ie/en/aboutus/whoweare/copyrightpolicy/",
    clause: "\"Statistical information on this website is accessible free of charge and licensed under Creative Commons Attribution (CC BY 4.0).\" The index carries the attribution (read December 14 2026).",
    checked: "2026-12-14",
  },
  IRISHCARS: {
    status: "clean",
    url: "https://www.cso.ie/en/aboutus/whoweare/copyrightpolicy/",
    clause: "\"Statistical information on this website is accessible free of charge and licensed under Creative Commons Attribution (CC BY 4.0).\" The index carries the attribution (read December 14 2026).",
    checked: "2026-12-14",
  },
  IRISHMILK: {
    status: "clean",
    url: "https://www.cso.ie/en/aboutus/whoweare/copyrightpolicy/",
    clause: "\"Statistical information on this website is accessible free of charge and licensed under Creative Commons Attribution (CC BY 4.0).\" The index carries the attribution (read December 14 2026).",
    checked: "2026-12-14",
  },
  ARGCPI: {
    status: "clean",
    url: "https://www.indec.gob.ar/ftp/cuadros/publicaciones/politica_difusion_indec.pdf",
    clause: "INDEC, Política de difusión: \"los datos publicados por el INDEC pueden clasificarse como datos abiertos\", defined there as data \"que cualquier persona puede utilizar, reutilizar y redistribuir libremente para cualquier propósito\" (anyone may use, reuse and redistribute them freely for any purpose). The index carries the source (read December 14 2026).",
    checked: "2026-12-14",
  },
  UKJOBLESS: {
    status: "clean",
    url: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
    clause: "\"If you wish to use or re-use ONS material, whether commercially or privately, you may do so freely without a specific application for a licence, subject to the conditions of the Open Government Licence\"; \"If you are reproducing ONS content you must include a source accreditation to ONS\" (ONS, Licences, https://www.ons.gov.uk/methodology/geography/licences, read December 14 2026). The index carries the accreditation.",
    checked: "2026-12-14",
  },
  GBONLINE: {
    status: "clean",
    url: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
    clause: "\"If you wish to use or re-use ONS material, whether commercially or privately, you may do so freely without a specific application for a licence, subject to the conditions of the Open Government Licence\"; \"If you are reproducing ONS content you must include a source accreditation to ONS\" (ONS, Licences, https://www.ons.gov.uk/methodology/geography/licences, read December 14 2026). The index carries the accreditation.",
    checked: "2026-12-14",
  },
  NORHYDRO: {
    status: "clean",
    url: "https://www.ssb.no/en/diverse/lisens",
    clause: "\"We use the licence Creative Commons Attribution 4.0 International (CC BY 4.0)\": share and adapt \"for any purpose, even commercially\", attributing \"Statistics Norway, SSB or Statistisk sentralbyå\". The index carries the attribution (read December 14 2026).",
    checked: "2026-12-14",
  },
  // The ninth batch, joined Dec 16 2026. Each terms page read again that day, one request each.
  LATER: {
    status: "clean",
    url: "https://www.consumerfinance.gov/data-research/consumer-complaints/",
    clause: "The Consumer Complaint Database API states its licence in its own metadata: \"license\": \"CC0\". The database page: \"All complaint data we publish is freely available for anyone to use, analyze, and build on\" (read December 16 2026).",
    checked: "2026-12-16",
  },
  DOTAI: {
    status: "consent_needed",
    url: "https://developer.chrome.com/docs/crux/methodology",
    clause: "\"CrUX datasets by Google are licensed under a Creative Commons Attribution 4.0 International License.\" The licence allows the use. The file is read from a public copy of Google's table (github.com/zakird/crux-top-lists) that states no licence of its own, so it is not offered for settlement (read December 16 2026).",
    checked: "2026-12-16",
  },
  NOHEAT: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 16 2026).",
    checked: "2026-12-16",
  },
  SCAMMED: {
    status: "clean",
    url: "https://www.consumerfinance.gov/data-research/consumer-complaints/",
    clause: "The Consumer Complaint Database API states its licence in its own metadata: \"license\": \"CC0\". The database page: \"All complaint data we publish is freely available for anyone to use, analyze, and build on\" (read December 16 2026).",
    checked: "2026-12-16",
  },
  SHARK: {
    status: "clean",
    url: "https://www.consumerfinance.gov/data-research/consumer-complaints/",
    clause: "The Consumer Complaint Database API states its licence in its own metadata: \"license\": \"CC0\". The database page: \"All complaint data we publish is freely available for anyone to use, analyze, and build on\" (read December 16 2026).",
    checked: "2026-12-16",
  },
  PARTY: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 16 2026).",
    checked: "2026-12-16",
  },
  // The strange numbers batch (Dec 24 2026). Each terms page read that day on the publisher's own site.
  PAWN: {
    status: "clean",
    url: "https://data.gov.sg/open-data-licence",
    clause: "\"The Agency grants you a worldwide, perpetual, royalty-free, non-exclusive licence to Use the datasets\", \"whether commercially or non-commercially\", with \"a conspicuous notice acknowledging the source of the datasets and including a link to the most recent version of this Licence\". The index carries the notice (read December 24 2026).",
    checked: "2026-12-24",
  },
  CHESS: {
    status: "clean",
    url: "https://database.lichess.org/",
    clause: "\"Database exports are released under the Creative Commons CC0 license. Use them for research, commercial purpose, publication, anything you like. You can download, modify and redistribute them, without asking for permission.\" (read December 24 2026).",
    checked: "2026-12-24",
  },
  STUCK: {
    status: "clean",
    url: "https://data.ny.gov/download/77gx-ii52/application%2Fpdf",
    clause: "The dataset names no licence, so the portal's terms apply. OPEN-NY Terms of Use: \"The State grants you a non-exclusive, revocable license to use the Content contained on this website in a manner consistent with the Terms of Use\", and the terms \"do not contain restrictions requiring members of the public to use attribution, to re-post the license terms with any re-uses of the data, to impose share-alike or technical restrictions, nor require the public to obtain pre-approval before re-use of the data\". The MTA's own overview of the file: \"There are no limitations on the data at this time\" (read December 24 2026). The licence can be revoked.",
    checked: "2026-12-24",
  },
  LONGDAY: {
    status: "clean",
    url: "https://maia.usno.navy.mil/products/daily.htm",
    clause: "\"Distribution Statement A. Approved for public release: distribution unlimited.\" on the Observatory's data products page (read December 24 2026). A work of the US government. 17 U.S.C. 105: \"Copyright protection under this title is not available for any work of the United States Government\".",
    checked: "2026-12-24",
  },
  MORNING: {
    status: "clean",
    url: "https://www.elexon.co.uk/bsc/data/balancing-mechanism-reporting-agent/copyright-licence-bmrs-data/",
    clause: "\"Elexon Limited hereby grants You a worldwide, royalty-free, perpetual, non-exclusive licence to Use the BMRS Data subject to the conditions below\", where Use includes \"distributing, copying, adapting\", with the statement \"Contains BMRS data © Elexon Limited copyright and database right [year]\". The index carries the statement (read December 24 2026).",
    checked: "2026-12-24",
  },
  SUNSPOT: {
    status: "clean",
    url: "https://www.weather.gov/disclaimer",
    clause: "\"The information on National Weather Service (NWS) Web pages are in the public domain, unless specifically noted otherwise, and may be used without charge for any lawful purpose\" (the disclaimer the Space Weather Prediction Center's pages link, read December 24 2026). Only NOAA's own count is read; the file's Brussels sunspot number and Canadian radio flux are not.",
    checked: "2026-12-24",
  },
  // The second strange numbers batch (Dec 24 2026).
  DKTECH: {
    status: "clean",
    url: "https://www.energidataservice.dk/terms-and-conditions",
    clause: "\"Data udstillet på Energi Data Service er underlagt vilkårene fra Creative Commons CC-BY 4.0. Brugere må kopiere, ændre og distribuere data frit, også til kommercielle formål.\" (free to copy, change and share, also for commercial purposes). The page lists the datasets the licence leaves out, all of them prices, and this one is not among them (read December 24 2026). The index carries the credit and says the averages are Tickerz's.",
    checked: "2026-12-24",
  },
  PLEDGE: {
    status: "clean",
    url: "https://data.gov.my/data-catalogue/organ_pledges",
    clause: "\"This data is made open under the Creative Commons Attribution 4.0 International License (CC BY 4.0).\" (the dataset's own page, read December 24 2026). The index carries the credit.",
    checked: "2026-12-24",
  },
  BEARS: {
    status: "clean",
    url: "https://www.env.go.jp/mail.html",
    clause: "The ministry's site: content is under 公共データ利用規約（第1.0版） (PDL1.0) unless marked otherwise, and the file carries no other mark. PDL1.0, on the Digital Agency's site: \"商用利用も可能です\" (commercial use is also possible), with the source named and any change stated, and it does not apply to \"数値データ、簡単な表・グラフ等\" (figures and simple tables), which may be used freely (both read December 24 2026). The index carries the credit and the note.",
    checked: "2026-12-24",
  },
  STROLL: {
    status: "clean",
    url: "https://opendefinition.org/licenses/cc-by/",
    clause: "The city's catalogue (https://data.stadt-zuerich.ch/api/3/action/package_show?id=hystreet_fussgaengerfrequenzen) names the dataset's licence: \"cc-by\", \"Creative Commons Attribution\", linking http://www.opendefinition.org/licenses/cc-by (read December 24 2026). It gives no version. The index credits the city and the company that runs the counters.",
    checked: "2026-12-24",
  },
  // The third strange numbers batch (Dec 24 2026).
  GIFT: {
    status: "clean",
    url: "https://fiscaldata.treasury.gov/api-documentation/",
    clause: "\"The data is offered free, without restriction, and available to copy, adapt, redistribute, or otherwise use for non-commercial or commercial purposes.\" (Fiscal Data, License and Authorization, read December 24 2026).",
    checked: "2026-12-24",
  },
  RESCUE: {
    status: "clean",
    url: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
    clause: "The London Datastore's record of the dataset names the \"Open Government Licence v3\", which lets anyone \"exploit the Information commercially and non-commercially\" with the source acknowledged (both read December 24 2026). The licence does not cover personal data, and only counts by month are kept: no address, description or map point. The index carries the credit.",
    checked: "2026-12-24",
  },
  WOBBLE: {
    status: "clean",
    url: "https://www.neso.energy/data-portal/neso-open-licence",
    clause: "The dataset names the NESO Open Data Licence, \"a worldwide, royalty-free, perpetual, non-exclusive licence to use the Information\", free to \"exploit the Information commercially and non-commercially\", with the statement \"Supported by National Energy SO Open Data\" (read December 24 2026). The index carries that statement.",
    checked: "2026-12-24",
  },
  JINGLE: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 24 2026).",
    checked: "2026-12-24",
  },
  BARF: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 24 2026).",
    checked: "2026-12-24",
  },
  HONK: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 24 2026).",
    checked: "2026-12-24",
  },
  BARKING: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 24 2026).",
    checked: "2026-12-24",
  },
  DRAGRACE: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 24 2026).",
    checked: "2026-12-24",
  },
  PLATES: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 24 2026).",
    checked: "2026-12-24",
  },
  SCOOTER: {
    status: "clean",
    url: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
    clause: "\"Any user of this website providing any software application, or other secondary or derivative application using data supplied at this website shall\" include the city's disclaimer, which the source carries. The city may order a use to stop (read December 24 2026; the same terms as $COYOTE).",
    checked: "2026-12-24",
  },
  LOST: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 24 2026).",
    checked: "2026-12-24",
  },
  SHAFT: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 24 2026).",
    checked: "2026-12-24",
  },
  YAP: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 24 2026).",
    checked: "2026-12-24",
  },
  TIMBER: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 24 2026).",
    checked: "2026-12-24",
  },
  ROBOCALL: {
    status: "clean",
    url: "https://opendata.fcc.gov/d/3xyp-aqkj",
    clause: "\"Public Domain U.S. Government\", the licence the commission sets on the dataset (read December 25 2026).",
    checked: "2026-12-25",
  },
  POKIES: {
    status: "clean",
    url: "https://www.data.qld.gov.au/dataset/total-queensland-gaming-machine-data",
    clause: "\"Creative Commons Attribution 3.0\", the licence the state sets on the dataset, credit required (read December 25 2026).",
    checked: "2026-12-25",
  },
  PYRAMID: {
    status: "clean",
    url: "https://www.datos.gob.mx/dataset/visitantes_zonas_arqueologicas",
    clause: "\"Creative Commons Attribution 4.0\", the licence set on the dataset in Mexico's open data portal, credit required (read December 25 2026).",
    checked: "2026-12-25",
  },
  BLOOD: {
    status: "clean",
    url: "https://data.gov.my/data-catalogue/blood_donations",
    clause: "\"This data is made open under the Creative Commons Attribution 4.0 International License (CC BY 4.0).\" Credit required (read December 25 2026).",
    checked: "2026-12-25",
  },
  TOLL: {
    status: "clean",
    url: "https://data.ny.gov/download/77gx-ii52/application%2Fpdf",
    clause: "The dataset names no licence, so the portal's terms apply. OPEN-NY Terms of Use: \"The State grants you a non-exclusive, revocable license to use the Content contained on this website in a manner consistent with the Terms of Use\", and the terms \"do not contain restrictions requiring members of the public to use attribution, to re-post the license terms with any re-uses of the data, to impose share-alike or technical restrictions, nor require the public to obtain pre-approval before re-use of the data\" (terms read December 24 2026). The licence can be revoked.",
    checked: "2026-12-24",
  },
  HYDRANT: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 25 2026).",
    checked: "2026-12-25",
  },
  BIKELANE: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 25 2026).",
    checked: "2026-12-25",
  },
  DRIVEWAY: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 25 2026).",
    checked: "2026-12-25",
  },
  MOLD: {
    status: "clean",
    url: "https://www.nyc.gov/opendata/get-started/FAQs",
    clause: "\"Open Data belongs to all New Yorkers. There are no restrictions on the use of Open Data.\" (NYC Open Data FAQ, read December 25 2026).",
    checked: "2026-12-25",
  },
  SPLINT: {
    status: "clean",
    url: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
    clause: "\"Any user of this website providing any software application, or other secondary or derivative application using data supplied at this website shall\" include the city's disclaimer, which the source carries. The city may order a use to stop (read December 25 2026; the same terms as $COYOTE).",
    checked: "2026-12-25",
  },
  BOLT: {
    status: "clean",
    url: "https://registry.opendata.aws/noaa-goes/",
    clause: "\"NOAA data disseminated through NODD are open to the public and can be used as desired.\" (Registry of Open Data on AWS, NOAA GOES, read December 25 2026).",
    checked: "2026-12-25",
  },
  THRUM: {
    status: "clean",
    url: "https://registry.opendata.aws/southern-california-earthquakes/",
    clause: "\"SCEDC herby grants the non-exclusive, royalty free, non-transferable, worldwide right and license to use, reproduce and publicly display in all media public data from the Southern California Seismic Network.\" (Registry of Open Data on AWS, read December 25 2026).",
    checked: "2026-12-25",
  },
  JAM: {
    status: "consent_needed",
    url: "https://tfl.gov.uk/corporate/terms-and-conditions/transport-data-service",
    clause: "\"You are free to: Copy, publish, distribute and transmit the Information; Adapt the Information and Exploit the Information commercially and non-commercially\". \"This Licence shall apply from the date of registration\", and Tickerz has not registered yet (read December 25 2026).",
    checked: "2026-12-25",
  },
  FLAWS: {
    status: "clean",
    url: "https://nvd.nist.gov/developers/terms-of-use",
    clause: "\"The NVD API is intended to be used to develop a service or services to search, display, analyze, retrieve, view and otherwise 'get' information from NVD data.\" Services are asked to display: \"This product uses the NVD API but is not endorsed or certified by the NVD.\" (NVD Terms of Use, read December 25 2026).",
    checked: "2026-12-25",
  },
  AITRIALS: {
    status: "clean",
    url: "https://clinicaltrials.gov/about-site/terms-conditions",
    clause: "\"ClinicalTrials.gov data are available to all requesters, both within and outside the United States, at no charge.\" \"In any publication or distribution of these data, you should: Attribute the source of the data as ClinicalTrials.gov\", keep them current, show the date they were processed and state any modification (Terms and Conditions, read December 25 2026).",
    checked: "2026-12-25",
  },
  GLP1: {
    status: "clean",
    url: "https://www.nlm.nih.gov/databases/download/terms_and_conditions.html",
    clause: "\"No charges, usage fees or royalties are paid to NLM for this data.\" Users agree to \"acknowledge NLM as the source of the data by including the phrase 'Courtesy of the U.S. National Library of Medicine'\" and \"not indicate or imply that NLM has endorsed its products/services/applications\" (NLM Terms and Conditions, read December 25 2026). Tickerz counts records and shows no abstract.",
    checked: "2026-12-25",
  },
  DELVE: {
    status: "clean",
    url: "https://www.nlm.nih.gov/databases/download/terms_and_conditions.html",
    clause: "\"No charges, usage fees or royalties are paid to NLM for this data.\" Users agree to \"acknowledge NLM as the source of the data by including the phrase 'Courtesy of the U.S. National Library of Medicine'\" and \"not indicate or imply that NLM has endorsed its products/services/applications\" (NLM Terms and Conditions, read December 25 2026). Tickerz counts records and shows no abstract.",
    checked: "2026-12-25",
  },
  AIAGENTS: {
    status: "clean",
    url: "https://info.arxiv.org/help/api/tou.html",
    clause: "\"You are free to use descriptive metadata about arXiv e-prints under the terms of the Creative Commons Universal (CC0 1.0) Public Domain Declaration.\" The terms ask for \"no more than one request every three seconds\" (Terms of Use for arXiv APIs, read December 25 2026).",
    checked: "2026-12-25",
  },
  HUMANOID: {
    status: "clean",
    url: "https://info.arxiv.org/help/api/tou.html",
    clause: "\"You are free to use descriptive metadata about arXiv e-prints under the terms of the Creative Commons Universal (CC0 1.0) Public Domain Declaration.\" The terms ask for \"no more than one request every three seconds\" (Terms of Use for arXiv APIs, read December 25 2026).",
    checked: "2026-12-25",
  },
  PASSUP: {
    status: "clean",
    url: "https://data.winnipeg.ca/open-data-licence",
    clause: "\"The Information Provider grants you a worldwide, royalty-free, perpetual, non-exclusive licence to use the Information, including for commercial purposes, subject to the terms below.\" Credit required (read December 25 2026).",
    checked: "2026-12-25",
  },
  SIGHTING: {
    status: "clean",
    url: "https://data.calgary.ca/d/u45n-7awa",
    clause: "\"The Information Provider grants you a worldwide, royalty-free, perpetual, non-exclusive license to use the Information, including for commercial purposes, subject to the terms below.\" Credit required (read December 25 2026).",
    checked: "2026-12-25",
  },
  DESAL: {
    status: "clean",
    url: "https://web.gencat.cat/ca/generalitat/dades-indicadors/dades-obertes/llicencies",
    clause: "The licence allows \"La transformació de la informació per fer-ne obres derivades, per a tot el món i sense cap limitació temporal\", and the legal notice covers reuse \"per a fins comercials o no comercials\" (web.gencat.cat/ca/avis-legal). It asks for the source and \"la darrera data d’actualització de la informació\", the content must not be altered, and the data itself may not be sublicensed (read December 25 2026).",
    checked: "2026-12-25",
  },
  JETNOISE: {
    status: "clean",
    url: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
    clause: "\"Any user of this website providing any software application, or other secondary or derivative application using data supplied at this website shall\" include the city's disclaimer, which the source carries. The city may order a use to stop (read December 25 2026; the same terms as $COYOTE).",
    checked: "2026-12-25",
  },
  STING: {
    status: "clean",
    url: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
    clause: "\"Any user of this website providing any software application, or other secondary or derivative application using data supplied at this website shall\" include the city's disclaimer, which the source carries. The city may order a use to stop (read December 25 2026; the same terms as $COYOTE).",
    checked: "2026-12-25",
  },
  LEFTBEHIND: {
    status: "clean",
    url: "https://data.calgary.ca/d/u45n-7awa",
    clause: "\"The Information Provider grants you a worldwide, royalty-free, perpetual, non-exclusive license to use the Information, including for commercial purposes, subject to the terms below.\" Credit required (read December 25 2026).",
    checked: "2026-12-25",
  },
  REENTRY: {
    status: "clean",
    url: "https://planet4589.org/space/gcat",
    clause: "\"GCAT is released under the Creative Commons CC-BY licence. You are free to use the data in GCAT as long as you include a citation to it.\" The page's notice names CC-BY-4.0 (read December 25 2026).",
    checked: "2026-12-25",
  },
  DIBS: {
    status: "clean",
    url: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
    clause: "\"Any user of this website providing any software application, or other secondary or derivative application using data supplied at this website shall\" include the city's disclaimer, which the source carries. The city may order a use to stop (read December 25 2026; the same terms as $COYOTE).",
    checked: "2026-12-25",
  },
  SNOWED: {
    status: "clean",
    url: "https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits",
    clause: "\"USGS-authored or produced data and information are considered to be in the U.S. Public Domain.\" It asks for credit (read December 26 2026).",
    checked: "2026-12-26",
  },
  BARITONE: {
    status: "clean",
    url: "https://registry.opendata.aws/pacific-sound/",
    clause: "\"License: CC-BY 4.0\" on the recordings' page in the Registry of Open Data on AWS, managed by the Monterey Bay Aquarium Research Institute (read December 26 2026).",
    checked: "2026-12-26",
  },
  ROVER: {
    status: "clean",
    url: "https://www.jpl.nasa.gov/jpl-image-use-policy/",
    clause: "JPL's policy, written for images: they \"may be used for any purpose without prior permission\" with the credit \"Courtesy NASA/JPL-Caltech\". The distances are facts in a file NASA publishes for its own map (read December 26 2026).",
    checked: "2026-12-26",
  },
  WISH: {
    status: "clean",
    url: "https://globalmeteornetwork.org/data/",
    clause: "\"The data are released under the CC BY 4.0 license\" (read December 26 2026).",
    checked: "2026-12-26",
  },
  STRAIT: {
    status: "clean",
    url: "https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice",
    clause: "\"EU law grants free access to Copernicus Sentinel Data\" for \"reproduction\", \"distribution\", \"communication to the public\" and \"adaptation, modification and combination with other data\", with the notice \"Contains modified Copernicus Sentinel data [Year]\" (read December 26 2026).",
    checked: "2026-12-26",
  },
  BURNOFF: {
    status: "clean",
    url: "https://registry.opendata.aws/noaa-jpss/",
    clause: "\"NOAA data disseminated through NODD are open to the public and can be used as desired.\" (Registry of Open Data on AWS, NOAA JPSS, read December 26 2026).",
    checked: "2026-12-26",
  },
  MODBOT: {
    status: "clean",
    url: "https://transparency.dsa.ec.europa.eu/page/data-license",
    clause: "\"Unless otherwise indicated (e.g. in individual copyright notices), content owned by the EU on this website is licensed under the Creative Commons Attribution 4.0 International (CC BY 4.0) licence. This means that reuse is allowed, provided appropriate credit is given and changes are indicated.\" (DSA Transparency Database, Data license, read December 29 2026). Only counts are read, never a statement itself. The index carries the credit and says what Tickerz worked out.",
    checked: "2026-12-29",
  },
  LOBBY: {
    status: "clean",
    url: "https://lda.gov/api/tos/",
    clause: "\"Data accessed through LDA.gov do not, and should not, include controls over its end use.\" Users \"should cite the date that data were accessed\" and \"must clearly state that 'Senate Office of Public Records cannot vouch for the data or analyses derived from these data after the data have been retrieved from LDA.gov.'\" The Senate seal may not be used (LDA.gov API terms of service, read December 29 2026). Tickerz publishes counts and names no lobbyist or client.",
    checked: "2026-12-29",
  },
  UNCLESAM: {
    status: "clean",
    url: "https://www.usaspending.gov/about",
    clause: "USAspending.gov's About page, under Licensing: \"The data on this site is available to copy, adapt, redistribute, or otherwise use for non-commercial or for commercial purposes, subject to the Limitation on Permissible Use of Dun & Bradstreet, Inc. Data noted on the homepage.\" That limitation covers D&B Open Data (business name and address fields) and D&B data; a day's count of actions carries none, and Tickerz reads it through USAspending's public API (read December 30 2026).",
    checked: "2026-12-30",
  },
  CLUNKER: {
    status: "clean",
    url: "https://www.nhtsa.gov/about-nhtsa/terms-use",
    clause: "NHTSA's Terms of Use, under Ownership: \"Information presented on this web site is considered public information and may be distributed or copied.\" What people send NHTSA belongs to NHTSA; Tickerz publishes a day's count and none of their words (read December 30 2026).",
    checked: "2026-12-30",
  },
  MEASLES: {
    status: "clean",
    url: "https://data.cdc.gov/d/x9gk-5huc",
    clause: "A CDC product, a work of the US government (17 U.S.C. 105). The dataset's own licence field is empty; other CDC datasets read \"Public Domain U.S. Government\". The page carries the credit, the line that the CDC does not endorse it and the line that the data is free at the source, as the CDC asks.",
    checked: "2026-12-30",
  },
  WALKIE: {
    status: "clean",
    url: "https://www.fcc.gov/developers/api-terms-of-service",
    clause: "A work of the US government, not subject to copyright (17 U.S.C. 105). The commission's API terms: \"You may use any FCC API to develop a service or service to search, display, analyze, retrieve, view and otherwise 'get' information from FCC data.\" No separate terms for its bulk files were found (read December 30 2026). Tickerz publishes a month's count and no call sign or name.",
    checked: "2026-12-30",
  },
  DISASTER: {
    status: "clean",
    url: "https://www.fema.gov/about/openfema/terms-conditions",
    clause: "OpenFEMA Terms and Conditions, Citing Data: users should cite the API endpoint and the date retrieved, and must state that \"This product uses the Federal Emergency Management Agency's OpenFEMA API, but is not endorsed by FEMA. The Federal Government or FEMA cannot vouch for the data or analyses derived from these data after the data have been retrieved from the Agency's website(s).\" Reidentification: the data \"will be used solely for statistical research or as a reporting record\" (read January 2 2027). The dataset page says one record per disaster. Tickerz publishes a month's count.",
    checked: "2027-01-02",
  },
  QUIT: {
    status: "clean",
    url: "https://www.opm.gov/data.json",
    clause: "OPM's data catalog gives its FedScope Separations Cubes, the older release of these records, \"license\": \"http://www.usa.gov/publicdomain/label/1.0/\" and \"accessLevel\": \"public\". Its Developer Center says: \"We also encourage you to contact us about your projects so that we may feature web applications built off of our APIs and open data.\" The new site, data.opm.gov, calls its API \"Open, programmatic access to Employment, Accessions, and Separations data. No authentication required\" and we found no terms of its own there (read December 31 2026). Tickerz publishes a month's count and nothing about a person.",
    checked: "2026-12-31",
  },
  MODELS: {
    status: "clean",
    url: "https://openrouter.ai/docs/cookbook/administration/data-api",
    clause: "\"Data returned by the Data API is licensed under Creative Commons Attribution 4.0 International (CC BY 4.0). You may copy, redistribute, and build on it, including commercially, with attribution to OpenRouter.\" The page also says the dataset \"is not intended to be re-served as a competing free API\" (OpenRouter Data API, read January 1 2027). Tickerz publishes one total a day and no model's figure.",
    checked: "2027-01-01",
  },
  AGENTPAY: {
    status: "consent_needed",
    url: "https://docs.cdp.coinbase.com/data/sql-api/welcome",
    clause: "The payments are public blockchain records. Tickerz reads them through Coinbase's SQL API, and Coinbase's terms do not say that counts made from its copy may be published (docs/Source Contracts Strange Numbers 2026-12-24.md). Tickerz publishes its own counts and no wallet.",
    checked: "2026-12-24",
  },
  AGENTRATE: {
    status: "consent_needed",
    url: "https://docs.cdp.coinbase.com/data/sql-api/welcome",
    clause: "The payments are public blockchain records. Tickerz reads them through Coinbase's SQL API, and Coinbase's terms do not say that counts made from its copy may be published (docs/Source Contracts Strange Numbers 2026-12-24.md). Tickerz publishes its own counts and no wallet.",
    checked: "2026-12-24",
  },
};

/** Decimals of the scaled integer a print carries: whole counts 0, dollars to the cent 2, $WAGE to six (USDC), percents 1. */
const DECIMALS: Record<string, number> = {
  QFEAR: 0, AIFIRED: 0, RESTATED: 0, CHAPTER11: 0, DELIST: 0, GOINGCONCERN: 0,
  PERM: 0, STRPA: 0, LAYOFFS: 0, YESNO: 2, TRENCHES: 2, MINTS: 0, GIGS: 0, WAGE: 6, JOBS: 0, UNEMP: 1, CPI: 1, CORECPI: 1, GOON: 0, AIGF: 0, LONELY: 0, TILT: 2, BROKE: 0, STRAPPED: 0, LASTCALL: 0, OD: 0, SHELTER: 0, SAD: 0, SURRENDER: 0, DARKWEB: 0, PWNED: 0, ZERODAY: 0, BOOM: 0, COE: 0, ROADKILL: 0, POTHOLE: 0, JUNKER: 0, LEAF: 0, ICE: 0, EVICTED: 0, TAXMAN: 0, TENTS: 0, EBT: 0, COYOTE: 0, UNDERWATER: 0, TAG: 0, SPIN: 0, PARLAY: 0, KENO: 0, BITE: 0, DUMP: 0, ROBOCAR: 0, STRAY: 0, ROCKS: 0, FLYBY: 0, BIGQUAKE: 0, PPM: 2, KPSTORM: 0, TSA: 0, EO: 0, DEFENSE: 2, FORMD: 0, NEWBIZ: 0, LEMON: 0, RECALLED: 0, CLEARED: 0, GRID: 0, GALLON: 3, LITRE: 4, BENZINA: 5, MWH: 2, QUEUE: 0, H100: 2, NAIRA: 2, REAIS: 4, TARIFF: 2, REFUNDS: 2, EUROCASH: 0, IRISHHOMES: 1, IRISHCARS: 0, IRISHMILK: 0, ARGCPI: 4, UKJOBLESS: 1, GBONLINE: 1, NORHYDRO: 0, LATER: 0, DOTAI: 0, NOHEAT: 0, SCAMMED: 0, SHARK: 0, PARTY: 0, PAWN: 0, CHESS: 0, LONGDAY: 2, MORNING: 0, SUNSPOT: 2, STUCK: 0, DKTECH: 1, PLEDGE: 0, BEARS: 0, STROLL: 0, GIFT: 2, RESCUE: 0, WOBBLE: 0, JINGLE: 0, BARF: 0, HONK: 0, BARKING: 0, DRAGRACE: 0, PLATES: 0, SCOOTER: 0, LOST: 0, SHAFT: 0, YAP: 0, TIMBER: 0, ROBOCALL: 0, POKIES: 0, PYRAMID: 0, BLOOD: 0, TOLL: 0, HYDRANT: 0, BIKELANE: 0, DRIVEWAY: 0, MOLD: 0, SPLINT: 0, BOLT: 0, THRUM: 0, JAM: 1, FLAWS: 0, AITRIALS: 0, GLP1: 0, DELVE: 0, AIAGENTS: 0, HUMANOID: 0, PASSUP: 0, SIGHTING: 0, DESAL: 2, JETNOISE: 0, STING: 0, LEFTBEHIND: 0, REENTRY: 0, DIBS: 0, SNOWED: 1, BARITONE: 1, ROVER: 0, WISH: 0, STRAIT: 1, BURNOFF: 0, MODBOT: 1, LOBBY: 0, UNCLESAM: 0, CLUNKER: 0, MEASLES: 0, WALKIE: 0, QUIT: 0, DISASTER: 0, MODELS: 2, AGENTPAY: 0, AGENTRATE: 6 };

/** How the source is read into the number, in code-checkable words, by source kind. */
function method(def: IndexDef, version = Infinity): { query: Record<string, unknown>; transform: string; aggregation: string } {
  const f = def.fetch;
  switch (f.kind) {
    case "dol_claims":
      return { query: { file: "https://oui.doleta.gov/unemploy/csv/ar539.csv", rows: "state rows, initial claims (c3), week ending Saturday" }, transform: "none", aggregation: "sum over the 53 jurisdictions" };
    case "bls":
      return {
        query: { api: "https://api.bls.gov/publicAPI/v1/timeseries/data/", series: f.series, release: f.release },
        transform: f.transform === "change_x1000" ? "level(month) - level(month - 1), in thousands, times 1000"
          : f.transform === "pct_mom_1dp" ? "100 * (index(month) / index(month - 1) - 1), rounded to 1 decimal, half away from zero" : "the published figure",
        aggregation: "none: one series",
      };
    case "solana_sigs":
      return {
        query: { method: "getSignaturesForAddress", account: f.account, commitment: "finalized", ...(f.graduations ? { companion: f.graduations } : {}) },
        transform: "keep signatures with err null",
        aggregation: "count per UTC day of blockTime",
      };
    case "base_x402":
      return {
        query: { chain: "base", method: "eth_getLogs + sampled receipts", sample: "1 in 16 by the low byte of keccak256(tx hash, block hash)" },
        transform: f.series === "gigs" ? "payments per sampled transaction times signed transfers" : "payer-balanced median price per call, one service at most 5% of the vote",
        aggregation: "per UTC day",
      };
    case "defillama_volume":
    case "defillama_fees": {
      return { query: { api: "https://api.llama.fi/", slugs: f.slugs }, transform: "none", aggregation: "sum over the slugs, per UTC day" };
    }
    case "crux_top":
      // $DOTAI (Dec 16 2026) has no list: the rule is the address alone. Guarded so the other CrUX rules keep their hashes.
      if (f.list === "dotai") return { query: { file: "https://raw.githubusercontent.com/zakird/crux-top-lists/main/data/global/YYYYMM.csv.gz", top: f.top }, transform: "keep origins whose host ends in .ai; a name is the host's last two labels, or last three under com.ai, net.ai, org.ai and off.ai", aggregation: "count of distinct names" };
      return { query: { file: "https://raw.githubusercontent.com/zakird/crux-top-lists/main/data/global/YYYYMM.csv.gz", top: f.top, list: `src/data/indices/crux-lists-v1.json, ${f.list}` }, transform: f.list === "adult" ? "keep origins whose host matches the adult patterns" : "map each origin to a listed companion site", aggregation: f.list === "adult" ? "count of origins" : "count of distinct sites" };
    case "ny_sports":
      return { query: { file: "https://gaming.ny.gov/statewide-sports-wagering-weekly-report-excel", column: "Handle", key: "Week-Ending" }, transform: "none", aggregation: "the Commission's statewide total for the week" };
    case "cfpb_weekly":
      // A company filter ($LATER, Dec 16 2026) is added only when set, so the product indexes keep their hashes.
      return { query: { api: "https://www.consumerfinance.gov/data-research/consumer-complaints/search/api/v1/", ...(f.companies ? { companies: f.companies } : f.products ? { products: f.products } : { product: f.product }), field: "date_received" }, transform: "none", aggregation: f.companies ? "count per Sunday to Saturday week, any of the companies" : f.products ? "count per Sunday to Saturday week, any of the products" : "count per Sunday to Saturday week" };
    case "cfpb_monthly":
      return { query: { api: "https://www.consumerfinance.gov/data-research/consumer-complaints/search/api/v1/", product: f.product, issue: f.issue, field: "date_received" }, transform: `months from ${f.from}, ${f.lagDays} days after they end`, aggregation: "count per calendar month" };
    case "nics":
      return { query: { file: "https://www.fbi.gov/file-repository/cjis/nics_firearm_checks_-_month_year.pdf" }, transform: "a year's row is read only when its months add up to its total", aggregation: "none: the month as printed" };
    case "tx_bars":
      return { query: { api: "https://data.texas.gov/resource/naix-2893.json", field: "total_receipts", key: "obligation_end_date_yyyymmdd" }, transform: "a month prints at 95% of the prior three months' median report count", aggregation: "sum over every report for the month" };
    case "cdc_overdose":
      return { query: { api: "https://data.cdc.gov/resource/xkb8-kh2a.json", state: "US", indicator: "Number of Drug Overdose Deaths", field: "data_value" }, transform: "none", aggregation: "none: 12 months ending the month" };
    case "cdc_mental_health":
      return { query: { api: "https://data.cdc.gov/resource/eze9-ahe5.json", condition: "Any Mental Health", demographics_type: "Total", field: "rate_per_100000_visits" }, transform: "none", aggregation: "none: one series" };
    case "cdc_nndss_weekly":
      return { query: { api: "https://data.cdc.gov/resource/x9gk-5huc.json", states: "Total", labels: f.labels.join("; "), field: "m3, the year's running total" }, transform: `weeks Sunday to Saturday from the week ending ${f.from}; a week only when its table and the one before have every label; "-" is 0, "N" and "U" leave the week open, and the next one of the same year`, aggregation: "the week's running total less the week before's, all labels added up; the first week of a year is its running total" };
    case "nyc_shelter":
      return { query: { api: "https://data.cityofnewyork.us/resource/k46n-sa2m.json", field: "total_individuals_in_shelter", key: "date_of_census" }, transform: "none", aggregation: "none: one night" };
    case "census_lonely":
      return { query: { file: "https://www2.census.gov/programs-surveys/demo/tables/hhp/YYYY/YYMM/health3a.xlsx", row: "Total", column: "Feelings of loneliness: Always or Usually" }, transform: "Always plus Usually where the table reports them apart", aggregation: "none: one cycle" };
    case "tor_onions":
      return { query: { file: "https://metrics.torproject.org/hidserv-dir-v3-onions-seen.csv", column: "onions" }, transform: "none", aggregation: "none: Tor's daily estimate" };
    case "hibp":
      return { query: { api: "https://haveibeenpwned.com/api/v3/breaches", field: "PwnCount", key: "AddedDate" }, transform: "breaches marked IsFabricated left out", aggregation: "sum per calendar month of AddedDate" };
    case "cisa_kev":
      return { query: { file: "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json", key: "dateAdded" }, transform: "none", aggregation: "count per calendar month" };
    case "sg_coe":
      return { query: { api: "https://data.gov.sg/api/action/datastore_search", resource: "d_69b3380ad7e51aff3a7dcc84eba52b8a", vehicle_class: f.category, field: "premium" }, transform: "the month's second bidding only", aggregation: "none: one bidding" };
    case "typeshi_rows": {
      const compiled = TOCK_ROW_RULES[f.rule];
      return {
        query: { file: compiled.FILE, typeshi_rule_sha256: compiled.RULE_HASH, typeshi_counter_sha256: compiled.CODE_HASH },
        transform: `exclude open dates and the latest ${def.trailingPartial} reported days; refuse a response of ${TOCK_ROW_LIMIT} rows or more`,
        aggregation: "count source rows by the calendar date supplied by the city",
      };
    }
    case "senses_day": {
      // The month files, whale-months.csv and the like, hold one line a month, dated the first.
      const per = f.file.endsWith("-months") ? "month" : "day";
      return { query: { file: sensesUrl(f.file), column: f.column, counter: `${SENSES_PAGE.replace("/tree/", "/blob/")}/count.py` }, transform: `the line tickerz-open's public job wrote for the ${per}; a ${per} whose source was not whole has no line, and a line is never changed`, aggregation: `none: one line a ${per}` };
    }
    case "socrata_months":
      return { query: { sources: f.sources.map((s) => `https://${s.domain}/resource/${s.dataset}.json where ${s.where}${s.distinct ? `, each ${s.distinct} once` : ""}${s.except ? `, leaving out ${s.except.where} dated before ${s.except.before}` : ""}${s.rows ? `, a month only with ${s.rows} rows` : ""}${s.everyDay ? `, a month only with exactly one ${s.sum} for every day of it and each ${s.everyDay.key} of ${s.everyDay.values.join(", ")}` : ""}`), key: f.sources.map((s) => s.dateField).join(", ") }, transform: `months from ${f.from ?? "the first in the window"}, ${f.lagDays} days after they end${f.sources.some((s) => s.zeroMonths) ? `; a month ${f.sources.flatMap((s) => s.zeroMonths ?? []).join(", ")} with no rows is 0 once the file holds a later row` : ""}`, aggregation: f.sources.some((s) => s.sum) ? `sum of ${f.sources.map((s) => s.sum ?? "rows").join(", ")} per calendar month, summed over the sources` : f.months ? "count of the 12 calendar months ending with each month, all 12 in, summed over the sources" : f.sources.some((s) => s.distinct) ? `count of different ${f.sources.map((s) => s.distinct ?? "rows").join(", ")} per calendar month, summed over the sources` : "count per calendar month, summed over the sources" };
    case "statcan_vector":
      return { query: { api: "https://www150.statcan.gc.ca/t1/wds/rest/getDataFromVectorByReferencePeriodRange", vector: f.vector }, transform: `months from ${f.from}; value in thousands times 1000; months marked unavailable or too unreliable left out`, aggregation: "none: one series" };
    case "nsidc_extent":
      return { query: { file: "https://noaadata.apps.nsidc.org/NOAA/G02135/north/daily/data/N_seaice_extent_daily_v4.0.csv", column: "Extent" }, transform: "millions of square kilometres times 1000000; days with missing area left out", aggregation: "none: one day" };
    case "ny_snap":
      return { query: { api: "https://data.ny.gov/resource/dq6j-8u8z.json", field: "total_snap_persons", key: "year, month_code" }, transform: `months from ${f.from}; a month prints only with every district in`, aggregation: "sum over the state's social services districts" };
    case "socrata_wide":
      return { query: { api: `https://${f.domain}/resource/${f.dataset}.json`, where: f.where, columns: f.columns, key: f.dateField }, transform: `months from ${f.from}`, aggregation: "sum across the columns of the month's one row" };
    case "jpl_neo_first_obs":
      return { query: { api: "https://ssd-api.jpl.nasa.gov/sbdb_query.api", group: "neo", field: "first_obs" }, transform: `months from ${f.from}, ${f.lagDays} days after they end; objects with no first observation date left out`, aggregation: "count of objects per calendar month of first observation" };
    case "jpl_close_approaches":
      return { query: { api: "https://ssd-api.jpl.nasa.gov/cad.api", body: "Earth", dist_max_au: String(f.distAu), key: "cd" }, transform: `months from ${f.from}, ${f.lagDays} days after they end, by JPL's time of closest approach`, aggregation: "count of close approaches per calendar month" };
    case "count_months":
      return {
        query: { ask: f.ask, total: f.total, ...(f.all ? { all: f.all } : {}) },
        transform: `months from ${f.from}, ${f.lagDays} days after they end; {first} and {last} are the month's first and last day and {next} the day after it; refused: a total of ${f.most} or more; any month while the source counts records on days still to come; a month that holds as many records as it does together with the month after it${f.all ? "; a count not under the same month's count without the filter is refused; a 0 prints only when that count is above 0" : "; a 0 is no answer"}`,
        aggregation: "the source's own total for the month",
      };
    case "count_days":
      return {
        query: { ask: f.ask, ...(f.body ? { method: "POST", body: f.body } : {}), ...(f.less ? { less: f.less } : {}), total: f.total },
        transform: `days from ${f.from}, in ${f.zone} time; {first} and {last} are both the day counted; a day prints once the source holds a record from ${f.settleDays ? `${f.settleDays} days or more after it` : "after it"}, and not while it counts records on days still to come, nor when the day and the days after it add up to more than the same days asked for at once; refused: a total of ${f.most} or more${f.less ? `; the records left out are asked for the same way and taken off; refused: as many of them as the whole day holds${f.lessDue ? `, or none on a day more than ${f.lessDue[1]} days ago; a day ${f.lessDue[0]} to ${f.lessDue[1]} days ago waits, since that is when they come in` : ""}` : ""}; a 0 is a count`,
        aggregation: f.less ? "the source's own total for the day, less its own total of the records left out" : "the source's own total for the day",
      };
    case "fema_declarations":
      return {
        query: { ask: "https://www.fema.gov/api/open/v1/FemaWebDisasterDeclarations", columns: "disasterNumber, declarationDate, declarationType" },
        transform: `months from ${f.from} by declarationDate; each disasterNumber once; a month prints 14 days after it ends; a month with none prints 0; refused: an answer that is not the list, a count that does not match the rows, a row that does not read, a disaster on two days, or a day still to come`,
        aggregation: "count of distinct disasterNumber per month",
      };
    case "opm_quits":
      return {
        query: { list: "https://data.opm.gov/api/v1/files/separations?current=true", file: "https://data.opm.gov/api/v1/files/separations/{year}/{month}/{version}/download", columns: "agency_code, count, department_code, personnel_action_effective_date_yyyymm, separation_category, separation_category_code" },
        transform: `months from ${f.from} by the file's month, the month the separation was processed, whatever month it took effect; each month's current version in the list; left out: rows with department_code DOD, which are the agencies AF, AR, DD and NV; refused: a file with rows missing, a row that does not read, a row whose agency and department disagree on being the Pentagon, under a quarter of its separations in effect in its own month, or fewer than 1,000 quits`,
        aggregation: "count of rows with separation_category_code SC (QUIT) per month",
      };
    case "fcc_radio_licenses":
      return {
        query: { file: "https://data.fcc.gov/download/pub/uls/complete/l_gmrs.zip", part: "HS.dat", columns: "unique system identifier, log date, code" },
        transform: `months from ${f.from} by the log date of the license's LIISS row, the earliest if it has two; a month prints once the file holds a row dated 7 days or more after the month ended; a month with none has no number; refused: a file whose history is not as many rows as the FCC's own note says, or that has a row that does not read or a day still to come`,
        aggregation: "count of distinct unique system identifiers with code LIISS per month",
      };
    case "nhtsa_complaints":
      return {
        query: { files: "https://static.nhtsa.gov/odi/ffdd/cmpl/COMPLAINTS_RECEIVED_YYYY-YYYY.zip", columns: "ODINO, LDATE" },
        transform: `days from ${f.from} by LDATE, the day NHTSA received the complaint; each file covers five years and its name ends with the newest year in it; a day prints once the file holds a complaint received 7 days or more after it; a day with no complaints has no number; refused: a file that is empty or not the size its zip states, or that has a row that does not read, a complaint with two days, a day outside the file's five years or a day still to come`,
        aggregation: "count of distinct ODINO per day",
      };
    case "usgs_quake_months":
      return { query: { api: "https://earthquake.usgs.gov/fdsnws/event/1/count", minmagnitude: f.minMagnitude, eventtype: "earthquake" }, transform: `UTC months from ${f.from}, ${f.lagDays} days after they end; an answer of 0 is no answer`, aggregation: "the service's count for the month" };
    case "noaa_co2_monthly":
      return { query: { file: "https://gml.noaa.gov/webdata/ccgg/trends/co2/co2_mm_mlo.csv", column: "average" }, transform: `months from ${f.from}, as NOAA prints them, to two decimals`, aggregation: "none: NOAA's monthly mean" };
    case "gcat_reentries":
      return { query: { files: "https://planet4589.org/space/gcat/tsv/cat/satcat.tsv and satcat100k.tsv", columns: "JCAT, LDate, Primary, DDate, Status" }, transform: `rows with Status R and Primary Earth, by the UTC month of DDate; a date with no month left out; months from ${f.from}, ${f.lagDays} days after they end`, aggregation: "count of objects per month, both files" };
    case "gfz_kp_storms":
      return { query: { file: "https://kp.gfz.de/app/files/Kp_ap_Ap_SN_F107_since_1932.txt", columns: "Kp1 to Kp8 only" }, transform: `UTC months from ${f.from}; a month only with all eight Kp of every day in`, aggregation: "count of days with any Kp of 5 or more" };
    case "tsa_checkpoint":
      return { query: { page: "https://www.tsa.gov/travel/passenger-volumes", past_years: "https://www.tsa.gov/travel/passenger-volumes/YYYY", columns: "Date, Numbers" }, transform: `weeks Monday to Sunday from the week ending ${f.from}; a week only with all seven days posted`, aggregation: "the seven daily numbers summed, divided by 7, rounded to the nearest integer" };
    case "fr_executive_orders":
      return { query: { api: "https://www.federalregister.gov/api/v1/documents.json", presidential_document_type: "executive_order", fields: "executive_order_number, signing_date" }, transform: `weeks Sunday to Saturday from ${f.from}; a week prints ${f.settleDays} days after it ends; documents without an order number left out`, aggregation: "count of distinct executive order numbers per week of signing date" };
    case "eia_grid_weekly":
      return { query: { api: "https://api.eia.gov/v2/electricity/rto/daily-region-data/data/", respondent: "US48", type: "D", timezone: "Eastern", field: "value (megawatthours)" }, transform: `weeks Sunday to Saturday from the week of ${f.from}; a week only with all seven days posted`, aggregation: "the seven daily totals summed, divided by 7 and by 1000, rounded to the nearest integer" };
    case "eia_gasoline_weekly":
      return { query: { page: EIA_GASOLINE_URL, title: EIA_GASOLINE_TITLE, columns: "Week 1 to Week 5: End Date, Value" }, transform: `Mondays from ${f.from}, each keyed by its own date; a Monday EIA marks -, --, NA or W has no number`, aggregation: "none: EIA's published average, dollars a gallon to three decimals" };
    case "mase_petrol_weekly":
      return { query: { file: MASE_PRICES_URL, column: "BENZINA" }, transform: `weeks ending on Sundays from ${f.from}, each keyed by its Sunday: a survey is dated the Monday after its week, or the Sunday itself; a week left blank has no number; euros per 1,000 litres divided by 1,000`, aggregation: "none: the ministry's published average, euros a litre to five decimals" };
    case "dgec_petrol_weekly":
      return { query: { page: DGEC_PAGE, workbook: "Prix HTT et TTC depuis janvier YYYY.xlsx, the one the page links", sheet: DGEC_SHEET, column: "PRIX DE VENTE T.T.C. (en euro par litre), Super SP95-E10" }, transform: `Fridays from ${f.from}, each keyed by its own date: the weekly rows only, never the monthly and yearly averages under them; a Friday left blank has no number`, aggregation: "none: the ministry's published average, euros a litre to four decimals" };
    case "edgar_8k_item":
    case "edgar_text": {
      const weekly = `EDGAR file_date, Sunday to Saturday from ${f.from}, keyed by Saturday, after ${f.settleDays} full day. Require all pages and an exact, stable total of distinct hits. Exclude amendments.`;
      if (f.kind === "edgar_8k_item") return {
        query: { api: EFTS, forms: ["8-K"], item: f.item },
        transform: weekly + ` Keep 8-Ks tagged Item ${f.item}.`,
        aggregation: "Count distinct filing accession numbers per week",
      };
      return {
        query: { api: EFTS, forms: f.forms, searches: textQueries(f), document_types: f.docTypes, excluded_sic: f.excludeSic },
        transform: weekly + " Combine hits from all searches. Each search must match within one document. A listed document type admits exact and dotted subtypes. Empty lists impose no filter.",
        aggregation: f.per === "company" ? "Count distinct primary filer CIKs per week" : "Count distinct filing accession numbers per week",
      };
    }
    case "edgar_form_d":
      return { query: { file: "https://www.sec.gov/Archives/edgar/full-index/YYYY/QTRn/form.gz", form_type: "D", columns: "Form Type, Date Filed" }, transform: `weeks Sunday to Saturday from ${f.from}; a week only once the index holds a filing dated after its Saturday; D/A left out`, aggregation: "count of rows of form type D per week of Date Filed" };
    case "census_bfs_weekly":
      return { query: { file: "https://www.census.gov/econ/bfs/csv/bfs_us_apps_weekly_nsa.csv", column: "BA_NSA", weeks: "https://www.census.gov/econ/bfs/csv/date_table.csv" }, transform: `weeks Sunday to Saturday from ${f.from}, keyed by the end date in the Bureau's date table`, aggregation: "none: the Bureau's weekly figure" };
    case "usaspending_defense":
      return { query: { api: "https://api.usaspending.gov/api/v2/search/spending_over_time/", method: "POST", group: "month", award_type_codes: "A, B, C, D", awarding_toptier_agency: "Department of Defense", field: "Contract_Obligations" }, transform: `calendar months from ${f.from}, ${f.lagDays} days after they end; fiscal month 1 is October; dollars rounded to the cent`, aggregation: "none: USAspending's monthly total" };
    case "cpsc_recalls":
      return { query: { api: "https://www.saferproducts.gov/RestWebServices/Recall", format: "json", range: "RecallDateStart, RecallDateEnd: one calendar year a request", fields: "RecallNumber, RecallDate" }, transform: `months from ${f.from}, ${f.lagDays} days after they end`, aggregation: "count of distinct recall numbers per calendar month of the recall date" };
    case "fda_clearances":
      return { query: { api: "https://api.fda.gov/device/510k.json", search: "decision_date:[YYYY0101 TO YYYY1231] AND decision_code:(SESE SESK SESU SEKD SESD DENG)", count: "decision_date" }, transform: `months from ${f.from}; a month once openFDA's meta.last_updated is 21 days past its end`, aggregation: "sum of the daily counts per calendar month of decision_date" };
    case "dam_hubs":
      return {
        query: { ercot: `https://www.ercot.com/misapp/servlets/IceDocListJsonWS?reportTypeId=12331, DAMSPNP4190_csv, SettlementPoint ${f.ercot.join(", ")}`, caiso: `https://oasis.caiso.com/oasisapi/SingleZip?queryname=PRC_LMP&market_run_id=DAM&node=${f.caiso}&resultformat=6, LMP_TYPE LMP` },
        transform: "each hub's mean of its hourly day-ahead prices for the delivery day (ERCOT by DeliveryDate, HourEnding and DSTFlag; CAISO by OPR_DT and OPR_HR); a day only with every hub in",
        aggregation: "the simple mean of the hub means, rounded to the cent, half away from zero",
      };
    case "dsa_day":
      return {
        query: { aggregate: dsaFileUrl("YYYY-MM-01"), columns: "created_at, platform_name, automated_decision, count", list: DSA_DAYS, field: "Statements of reasons", key: "Date" },
        transform: `days from ${f.from}; a day only when the aggregate's sum and the list's count agree to 0.1% of the list's; platforms with at least ${PLATFORM_MIN} statements that day, a day only with ${PLATFORMS_NEEDED} or more of them; share = statements marked AUTOMATED_DECISION_FULLY over all the platform's statements, in tenths of a percent, rounded half up; a decision type other than fully, partially or not automated fails the read`,
        aggregation: "the mean of the platforms' rounded shares, each platform once, rounded to a tenth of a percent, half up; the report signs every share",
      };
    case "ercot_gis_queue":
      return {
        query: { list: "https://www.ercot.com/misapp/servlets/IceDocListJsonWS?reportTypeId=15933", file: "GIS_Report_<Month><Year>.xlsx, the newest posted for the month", sheet: "Project Details - Large Gen", columns: "INR, Screening Study Started, Approved for Energization" },
        transform: `months from ${f.from}; projects with an INR number and a blank Approved for Energization; wait = the report's as-of date (GIM Activity end) minus Screening Study Started, in days; blank or 1-1-1900 dates left out, a month fails with more than 10% left out`,
        aggregation: "the median wait in whole days, the mean of the middle two rounded half up when the count is even",
      };
    case "h100_list":
      return {
        query: {
          pages: [
            "https://cloud.google.com/products/compute/pricing/accelerator-optimized, a3-highgpu-8g, Price (USD) per hour, Iowa (us-central1)",
            "https://lambda.com/pricing, NVIDIA HGX H100, 8x, PRICE/GPU/HR",
            "https://www.digitalocean.com/pricing/gpu-droplets, JSON-LD Offer sku gpu-h100x1-80gb, USD per GPU hour",
            "https://nebius.com/prices, NVIDIA HGX H100, On-demand, GPU-hour (reserve)",
          ],
        },
        transform: "each seller's on demand price per GPU hour, an 8 GPU machine's divided by 8; a price outside 0.50 to 50 dollars, or a page whose row is missing or doubled, is no reading; Nebius is used only when a core seller has no reading",
        aggregation: "median of the 3 sellers used, rounded to the cent, half up; fewer than 3: no print for the UTC day",
      };
    case "evm_fx_fix":
      return {
        query: { event: "Swap(address,address,int256,int256,uint160,uint128,int24)", topic0: "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67", pools: f.pools.map((p) => `${p.chain}:${p.address}`), blocks: "every block whose timestamp is in the UTC day", from: f.from },
        transform: `per swap of at least one dollar (USDC or USDT as one dollar): the mid price after it from sqrtPriceX96, in local currency per dollar; per pool: the mean over blocks from its first such swap to the day's last block, each block at the last such swap's mid price at or before it; a pool whose mid price at the end of a block is more than ${FX_MAX_SWING} times its median over the same blocks, or under the median divided by ${FX_MAX_SWING}, has no price that day`,
        aggregation: `dollars traded counted per pool as the sum over blocks of each block's net dollar flow; pools more than 2% from the median of pool prices weighted by dollars traded left out; the mean of the rest weighted by dollars traded; no fix under ${f.minUsd} dollars or ${f.minSwaps} swaps; rounded to ${f.decimals} decimals, half away from zero`,
      };
    case "fiscal_month":
      return {
        query: { api: `https://api.fiscaldata.treasury.gov/services/api/fiscal_service/${f.dataset}`, ...(f.filter ? { filter: f.filter } : {}), field: f.field, key: "record_date" },
        transform: `months from ${f.from}; the published figure times ${f.scale}, rounded to ${f.decimals} decimals; two records for one month fail the read`,
        aggregation: "none: the month's one record",
      };
    case "ecb_month":
      return { query: { api: `https://data-api.ecb.europa.eu/service/data/${f.flow}/${f.key}`, format: "csvdata", field: "OBS_VALUE" }, transform: `months from ${f.from}; OBS_VALUE times 10 to the UNIT_MULT; observations with status M or L left out`, aggregation: "none: one series" };
    case "cso_month":
      return { query: { api: `https://ws.cso.ie/public/api.restful/PxStat.Data.Cube_API.ReadDataset/${f.table}/JSON-stat/2.0/en`, fixed: f.fixed, month: "TLIST(M1)" }, transform: `months from ${f.from}; the published value${f.scale ? ` times ${f.scale}` : ""} to ${f.decimals} decimals; blank months left out`, aggregation: "none: one series" };
    case "ssb_month":
      return { query: { api: `${SSB_PXWEB_API}/${f.table}/data`, fixed: f.fixed, month: "Tid", outputFormat: "json-stat2" }, transform: `months from ${f.from}; the published value${f.scale ? ` times ${f.scale}` : ""} to ${f.decimals} decimals; blank months left out`, aggregation: "none: one series" };
    case "ons_month":
      return { query: { api: `https://www.ons.gov.uk/${f.path}/data`, cdid: f.cdid, field: "months" }, transform: `months from ${f.from}; the published value to ${f.decimals} decimals, dated as the ONS dates it`, aggregation: "none: one series" };
    case "indec_cpi":
      return { query: { file: INDEC_CPI_URL, Codigo: f.code, Region: f.region, field: "Indice_IPC" }, transform: `months from ${f.from}; the published index to ${f.decimals} decimals; two rows for one month fail the read`, aggregation: "none: one series" };
    case "openrouter_tokens":
      return { query: { api: OPENROUTER_DAILY, key: "date, model_permaslug", field: "total_tokens" }, transform: `UTC days from ${f.from}, each read once ${f.lagDays} more day has passed after it ends; a model named twice in a day, or 51 models with no row named other, fails the read`, aggregation: "sum over the day's 50 most used models and the row other, in trillions, rounded to 2 decimals, half up" };
    case "x402_days":
      return { query: { api: MACHINE_DAYS, field: f.column, rule: "x402-days v1 2026-12-07" }, transform: `UTC days from ${f.from}, each stored once${f.column === "payments" ? "" : "; millionths of a dollar to dollars; a day under 50 paying wallets has no number"}`, aggregation: f.column === "payments" ? "count of payments" : "median over paying wallets of each wallet's own median price" };
    case "sg_pawn":
      return { query: { api: SG_PAWN_URL, DataSeries: SG_PAWN_SERIES, months: "columns named YYYYMmm" }, transform: `months from ${f.from}; blank months left out; the series must appear exactly once`, aggregation: "none: one series" };
    case "lichess_games":
      return { query: { file: LICHESS_COUNTS, rows: "lichess_db_standard_rated_YYYY-MM.pgn.zst and its number of games" }, transform: `months from ${f.from}, ${f.lagDays} days after they end; two rows for one month fail the read`, aggregation: "none: the month's one row" };
    case "usno_lod":
      return { query: { file: USNO_FINALS, columns: "8 to 15 (MJD), 58 (I or P), 80 to 86 (Bulletin A length of day, ms past 86400 s)" }, transform: `UTC months from ${f.from}; days flagged I only; a month only with every day measured`, aggregation: "mean of the daily values, rounded to 2 decimals, half away from zero" };
    case "elexon_morning":
      return {
        query: { api: ELEXON_DEMAND, field: "initialDemandOutturn", key: "settlementDate, settlementPeriod" },
        transform: `months from ${f.from}, ${f.lagDays} days after they end; Monday to Friday, public holidays included, days with exactly 48 half hours; low = the lowest of half hours 1 to 12, the first on a tie; high = the highest after it, to half hour 24; each half hour stands at its middle, UK clock time; the time demand first reaches the mean of low and high, on a straight line between half hours`,
        aggregation: `median over the month's days, in minutes after midnight, rounded to the nearest whole minute, half up; no print under ${MORNING_MIN_DAYS} days`,
      };
    case "swpc_sunspots":
      return { query: { file: SWPC_CYCLE, field: "observed_swpc_ssn", key: "time-tag" }, transform: `months from ${f.from}, ${f.lagDays} days after they end, to two decimals; months of -1 left out`, aggregation: "none: NOAA's monthly mean" };
    case "energinet_tech":
      return { query: { api: ENERGINET_API, DK36Code: DKTECH_CODE, field: "Consumption_MWh", key: "TimeUTC" }, transform: `months from ${f.from} by TimeDK, ${f.lagDays} days after they end; hours without a figure left out; a day whose average is under half or over twice the median of the month's daily averages left out; a month only once a later month has a row and at least ${DKTECH_MIN_TENTHS * 10}% of its days times 24 hours are left`, aggregation: "megawatt hours over the hours left, in megawatts to 1 decimal, half up" };
    case "my_pledges":
      return { query: { file: MY_PLEDGES_CSV, columns: "date,pledges" }, transform: `months from ${f.from}, ${f.lagDays} days after they end; one row a day; a month only with every day in the file; a day of 0 fails the read`, aggregation: "sum of the daily counts" };
    case "jp_bears":
      return { query: { file: JP_BEARS_PDF, row: "計", layout: "April to March, five fiscal years under each month, then five yearly totals" }, transform: `months from ${f.from}; a month at 0 is not posted yet; every row's months must make its yearly totals and the prefectures must make the national figure; a month only when every prefecture with figures in that fiscal year (or, in the newest, the one before) has one for it`, aggregation: "none: the table's national row" };
    case "zurich_passes":
      return { query: { api: ZURICH_SQL_API, resource: ZURICH_COUNTS, location_id: ZURICH_LOCATION, field: "pedestrians_count", key: "timestamp" }, transform: `months from ${f.from}, Zurich time, ${f.lagDays} days after they end; a month only with every hour on file and unverified = False, and every hour that starts from ${ZURICH_WALK_FROM}:00 to 23:00 above 0`, aggregation: "sum of the hourly counts" };
    case "gift_months":
      return { query: { api: GIFT_API, field: "contribution_amt", key: "record_date" }, transform: `months from ${f.from}; one row a month, dated its last day; a month at zero or below left out, unless it has printed, when it is a revision`, aggregation: "none: the Treasury's monthly total, in dollars and cents" };
    case "lfb_animals":
      return { query: { api: LFB_DATASET, file: "Animal Rescue incidents attended by LFB from Jan 2009", key: "DateTimeOfCall", id: "IncidentNumber" }, transform: `months from ${f.from}; a month only up to the one the dataset says the file covers, and only with a call in its last ${LFB_TAIL_DAYS} days; an incident number twice fails the read`, aggregation: "count of incidents" };
    case "neso_frequency":
      return { query: { files: NESO_PACKAGE, api: NESO_SQL_API, table: "the month's file, named fnew-YYYY-M", field: "f", key: "dtm" }, transform: `months from ${f.from}, GMT; a month only when its table has as many rows as the month has seconds, a reading in each, the first at its first second, the last at its last and every row later than the row before it`, aggregation: `count of readings below ${NESO_LOW} or above ${NESO_HIGH}` };
    case "qld_pokies":
      return { query: { file: QLD_POKIES_CSV, column: "Metered Win $", key: "Month Year" }, transform: `months from ${f.from}; a month left blank is left out; a gap between months fails the read`, aggregation: "none: the published total, rounded to the dollar" };
    case "my_blood":
      return { query: { file: MY_BLOOD_CSV, columns: "date,blood_type,donations", blood_type: "all" }, transform: `months from ${f.from}, ${f.lagDays} days after they end; a month only with every day in the file; a day of 0 counts`, aggregation: "sum of the daily counts" };
    case "inah_zone":
      return { query: { file: INAH_ZONES_CSV, clave_siinah: f.key, columns: "each month's _nac and _ext" }, transform: `months from ${f.from}; a month with both columns blank is not posted yet; one of the two blank, or a year twice or missing, fails the read; a month with a 0 in either figure, or that repeats both figures of an earlier one, is left out, unless it has printed, when it is a revision`, aggregation: "sum of national and foreign visitors" };
    default:
      return { query: { kind: f.kind }, transform: "see the registry", aggregation: "see the registry" };
  }
}

export const cadenceOf = (def: Pick<IndexDef, "step">): Cadence => (def.step === "month" ? "month" : def.step === 7 ? "week" : "day");

export type RuleSpec = {
  schema: "tickerz-rule/1";
  ticker: string;
  version: number;
  rulebook: string;
  counts: string;
  source: { name: string; url: string; terms: string };
  query: Record<string, unknown>;
  transform: string;
  aggregation: string;
  cadence: Cadence;
  trailing_partial: number;
  unit: string;
  decimals: number;
  precision: string;
  revision_policy: string;
  grade: string;
  rights: Rights;
  settleable: boolean;
};

/** Indexes that joined after the human indexes' day, with the day their version 1 applies from (the eighth batch). */
const JOINED: Record<string, string> = {
  AGENTRATE: "2027-01-01",
  AGENTPAY: "2027-01-01",
  MODELS: "2027-01-01",
  DISASTER: "2027-01-02",
  QUIT: "2026-12-31",
  WALKIE: "2026-12-30",
  MEASLES: "2026-12-30",
  CLUNKER: "2026-12-30",
  UNCLESAM: "2026-12-30",
  LOBBY: "2026-12-29",
  GALLON: "2026-12-29", LITRE: "2026-12-29", BENZINA: "2026-12-29",
  MODBOT: "2026-12-29",
  BURNOFF: "2026-12-26",
  STRAIT: "2026-12-26",
  WISH: "2026-12-26",
  ROVER: "2026-12-26",
  BARITONE: "2026-12-26",
  SNOWED: "2026-12-26",
  DIBS: "2026-12-26",
  REENTRY: "2026-12-25",
  LEFTBEHIND: "2026-12-25",
  STING: "2026-12-25",
  JETNOISE: "2026-12-25",
  DESAL: "2026-12-25",
  SIGHTING: "2026-12-25",
  PASSUP: "2026-12-25",
  HUMANOID: "2026-12-25",
  AIAGENTS: "2026-12-25",
  DELVE: "2026-12-25",
  GLP1: "2026-12-25",
  AITRIALS: "2026-12-25",
  FLAWS: "2026-12-25",
  JAM: "2026-12-25",
  THRUM: "2026-12-25",
  BOLT: "2026-12-25",
  TOLL: "2026-12-25",
  BLOOD: "2026-12-25",
  PYRAMID: "2026-12-25",
  POKIES: "2026-12-25",
  ROBOCALL: "2026-12-25",
  SPLINT: "2026-12-25",
  MOLD: "2026-12-25",
  DRIVEWAY: "2026-12-25",
  BIKELANE: "2026-12-25",
  HYDRANT: "2026-12-25",
  TIMBER: "2026-12-25",
  YAP: "2026-12-25",
  SHAFT: "2026-12-25",
  LOST: "2026-12-25",
  SCOOTER: "2026-12-24",
  PLATES: "2026-12-24",
  DRAGRACE: "2026-12-24",
  BARKING: "2026-12-24",
  HONK: "2026-12-24",
  BARF: "2026-12-24",
  JINGLE: "2026-12-24",
  TARIFF: "2026-12-14", REFUNDS: "2026-12-14", EUROCASH: "2026-12-14", IRISHHOMES: "2026-12-14", IRISHCARS: "2026-12-14", IRISHMILK: "2026-12-14",
  ARGCPI: "2026-12-14", UKJOBLESS: "2026-12-14", GBONLINE: "2026-12-14", NORHYDRO: "2026-12-14",
  LATER: "2026-12-16", DOTAI: "2026-12-16", NOHEAT: "2026-12-16", SCAMMED: "2026-12-16", SHARK: "2026-12-16", PARTY: "2026-12-16",
  PAWN: "2026-12-24", CHESS: "2026-12-24", LONGDAY: "2026-12-24", MORNING: "2026-12-24", SUNSPOT: "2026-12-24", STUCK: "2026-12-24",
  DKTECH: "2026-12-24", PLEDGE: "2026-12-24", BEARS: "2026-12-24", STROLL: "2026-12-24",
  GIFT: "2026-12-24", RESCUE: "2026-12-24", WOBBLE: "2026-12-24",
  QFEAR: "2026-12-12", AIFIRED: "2026-12-12", RESTATED: "2026-12-12", CHAPTER11: "2026-12-12", DELIST: "2026-12-12", GOINGCONCERN: "2026-12-12",
  TSA: "2026-11-18", EO: "2026-11-18", DEFENSE: "2026-12-07", FORMD: "2026-12-07", NEWBIZ: "2026-12-07", LEMON: "2026-12-07", RECALLED: "2026-12-07", CLEARED: "2026-12-07", GRID: "2026-12-07", MWH: "2026-12-07", QUEUE: "2026-12-07", H100: "2026-12-07", NAIRA: "2026-12-07", REAIS: "2026-12-07" };
/**
 * Rule versions. Version 1 is the rule as the registry states it on Oct 7 2026. A later version is added here (never
 * edited) with the date it applies from; reports name the version they were counted under.
 */
export const RULE_VERSIONS: Record<string, { version: number; from: string }[]> = Object.fromEntries(
  // The human indexes joined on November 12 2026; their version 1 is the registry as it stood that day. The retired
  // $GIGS and $WAGE keep their version 1 (and their RIGHTS and DECIMALS above), so ruleSpec still gives the rule, and
  // the hash, they were published under. ALL_RULES and ruleFor cover the live set only.
  [...INDICES, ...RETIRED_INDICES].map((d) => [d.ticker, [{ version: 1, from: JOINED[d.ticker] ?? (d.lead ? "2026-11-12" : "2026-10-07") }]]),
);
// $EVICTED version 2 (Nov 18 2026), a correction of a Tickerz error, not a rule change: since Sep 2026 the city codes
// residential rows `R` as well as `Residential`, and version 1's query read `Residential` only, so Oct 2026 read 597
// after first printing 1,690. Version 2 reads both codes. $EVICTED is display grade: nothing settles on it.
must(RULE_VERSIONS.EVICTED).push({ version: 2, from: "2026-11-18" });
/**
 * Corrections of a Tickerz error that keep version 1 in the words it was signed under, so a report signed then still
 * checks against its own rule (signedRule). A correction applies at once (docs/governance/restatement.md, A rule that
 * was wrong), and nothing settles on a display index.
 */
/** `wrong` says what was wrong, `now` what the index does since, `rule` what version 2 counts and `others` what the other months do: the words the index page and /methodology show. */
export type RuleCorrection = { from: string; wrong: string; now: string; rule: string; others: string; v1: Pick<RuleSpec, "counts"> & Partial<Pick<RuleSpec, "rulebook" | "transform" | "query" | "aggregation" | "precision">> };
/** Version 1 of the stablecoin FX rule, in the words its reports were signed under (Dec 7 to Dec 25 2026). */
const FX_V1 = {
  rulebook: "Rulebook v0.2, 2026-10-04, stablecoin FX rule v1 from 2026-12-07",
  transform: "per swap of at least one dollar (USDC or USDT as one dollar): the mid price after it from sqrtPriceX96, in local currency per dollar; per pool: the mean over blocks from its first such swap to the day's last block, each block at the last such swap's mid price at or before it",
};
export const RULE_CORRECTIONS: Readonly<Record<string, RuleCorrection>> = {
  // $DUMP version 2 (Dec 24 2026) starts in May 2023. Oakland's file has 5 requests of any kind on Feb 8 2023, none
  // until 193 on Apr 17 and 11,763 on Apr 18, so February (498), March (0) and April (4,176) 2023 were not those
  // months' reports. Every later month reads the same under both versions.
  DUMP: {
    from: "2026-12-24",
    wrong: "February, March and April 2023 were wrong: Oakland's file is nearly empty from February 8 to April 16, then has a pile of requests dated April 18.",
    now: "The index now starts after them.",
    rule: "Rule version 2 counts from May 2023, not January 2014.",
    others: "Later months do not change.",
    v1: {
      counts: "Reports of illegal dumping made to Oakland's 311 call center in a month, by the date each was made: every request whose type starts with Illegal Dumping, debris and mattresses alike. Every report counts. Counted from January 2014, the first full year of the city's file.",
      transform: "months from 2014-01-01, 10 days after they end",
    },
  },
  // $NOHEAT version 2 (Dec 25 2026) leaves out complaints the city's file holds twice. Before September 2026 the new
  // spelling, Heat/Hot Water, has 3 rows in August 2023, 601 in September and 1,210 in October. All but 13 pair with a
  // row under the old spelling at the same place, most within two minutes. Every other month reads the same.
  NOHEAT: {
    from: "2026-12-25",
    wrong: "August, September and October 2023 were too high: the city's file holds some of their complaints twice, once under each spelling of the type.",
    now: "The index now leaves the copies out.",
    rule: "Rule version 2 leaves out complaints under the new spelling of the type dated before September 2026.",
    others: "No other month changes.",
    v1: {
      counts: "Complaints made to New York City's 311 line in a month that a home has no heat or no hot water (311's HEAT/HOT WATER type, either spelling), by the date each was made. Counted from January 2020, the first month of the city's current 311 file. A complaint is a call or a web form, not a cold apartment.",
      query: { sources: ["https://data.cityofnewyork.us/resource/erm2-nwe9.json where complaint_type in ('HEAT/HOT WATER', 'Heat/Hot Water')"], key: "created_date" },
    },
  },
  // $BITE version 2 (Dec 29 2026) counts each bite once. Dallas's file holds a bite on several rows, up to 17 in October
  // 2026, most of them copies of each other, and version 1 counted the rows. The city describes bite_number as the
  // "Unique Bite Id". src/data/bite-recount.json holds both counts for every month.
  BITE: {
    from: BITE_RECOUNT.read,
    wrong: "Every number counted by rows was about four to seven times too high: Dallas's file repeats most bites on several rows, and Tickerz counted the rows.",
    now: "It now counts each bite number once in a month.",
    rule: "Rule version 2 counts different bite numbers, not rows.",
    others: "Every month from January 2020 was counted again.",
    v1: {
      counts: "Bites logged by Dallas Animal Services in a month, by the date of the bite: rows marked BITE in the city's Dog Bite Data file. Rows marked unverified, duplicate or anything else are not counted. The file has no column for the animal, so a bite by a cat or another animal counts too. Counted from January 2020, the first full year of the file.",
      query: { sources: ["https://www.dallasopendata.com/resource/pe63-26ny.json where bite_type='BITE'"], key: "bite_date" },
      aggregation: "count per calendar month, summed over the sources",
      precision: "Whole rows with bite_type BITE, by bite date.",
    },
  },
  // $NAIRA and $REAIS version 2 (Dec 26 2026, fx.ts): a pool whose price broke during the day has no price that day.
  // Counted again from the chain under version 2, every other $NAIRA day since Nov 1 and every $REAIS day since Nov 17
  // is the number published. The free Polygon node no longer serves the days before Nov 17.
  NAIRA: {
    from: "2026-12-26",
    wrong: "The number published for December 25 2026 was wrong and is withdrawn. One sale took nearly every dollar out of the one pool the index reads. For 23 blocks the pool's price was hundreds of trillions of naira per dollar.",
    now: "That day has no fix.",
    rule: "Rule version 2 gives a day no fix when the pool's price goes above one and a half times its median for the day or below two thirds of it.",
    others: "No other day changes.",
    v1: {
      ...FX_V1,
      counts: "How many naira one US dollar bought on chain in the UTC day: the price of the cNGN / USDT pool on Celo, averaged over the day's blocks from its first swap. USDT is taken as one dollar and cNGN as one naira. Swaps under a dollar are left out. A day with less than $5,000 traded or fewer than 20 swaps has no fix. Counted from November 2026.",
    },
  },
  REAIS: {
    from: "2026-12-26",
    wrong: "The rule had the same gap as $NAIRA's: a pool drained of its dollars could have set the day's price.",
    now: "Such a pool is now left out of the day.",
    rule: "Rule version 2 leaves out a pool whose price goes above one and a half times its median for the day or below two thirds of it.",
    others: "Counted again under version 2, every day from November 17 to December 25 2026 gives the number published. November 1 to 16 was not counted again.",
    v1: {
      ...FX_V1,
      counts: "How many Brazilian reais one US dollar bought on chain in the UTC day, counted by Tickerz from the Swap events of three public pools: BRLA / USDC and BRZ / USDT0 on Polygon and BRLA / USDT on Celo. Each pool's price is averaged over the day's blocks from its first swap; a pool more than 2% from the pools' median, weighted by dollars traded, is left out; the fix is the mean of the rest weighted by dollars traded, each block counting its net flow. USDC and USDT are taken as one dollar, BRLA and BRZ as one real. Swaps under a dollar are left out. A day with less than $5,000 traded or fewer than 20 swaps has no fix. Counted from November 2026.",
    },
  },
};
for (const [t, c] of Object.entries(RULE_CORRECTIONS)) must(RULE_VERSIONS[t]).push({ version: 2, from: c.from });
// Version 2 of the indexes a settlement change named (coverage.ts SETTLEMENT_CHANGES), from the day it applies. It
// turns settleable on and changes nothing in how they are counted.
for (const [t, from] of Object.entries(SETTLEABLE_FROM)) must(RULE_VERSIONS[t]).push({ version: 2, from });

/**
 * Announced changes to what a rule says, other than settleable: version 2 of each, for periods that start on or after
 * `from`. It needs no pull request on the day: ruleForPeriod gives an earlier period version 1 for good, and ruleSpec
 * serves version 1 until `from`. `v1` is version 1 in the words it was signed under, now that the registry holds the
 * words of version 2, so its hash never moves. `announced` is the day /methodology first shows it, at least NOTICE_DAYS
 * before `from` (oracleRuleChange.test.ts): move both if it merges later.
 *
 * None is pending. The change announced on Dec 22 2026 for Jan 6 2027 ($TRENCHES without the four launchpads another
 * listed one contains, and $YESNO's words on notional volume, issue #677) never applied: both indexes were retired on
 * Dec 27 2026, so every number and report they have stands under version 1.
 */
export type RuleChange = {
  announced: string;
  from: string;
  v1: Pick<RuleSpec, "rulebook" | "counts" | "precision"> & { source_name: string };
};
export const RULE_CHANGES: Readonly<Record<string, RuleChange>> = {
};
for (const [t, c] of Object.entries(RULE_CHANGES)) must(RULE_VERSIONS[t]).push({ version: 2, from: c.from });

/** Announced, with no summary of comments yet: version 1 on every day (coverage.ts SETTLEMENT_CHANGES). */
const WAITING_CHANGE = new Set(SETTLEMENT_CHANGES.filter((c) => changeFrom(c) === null).flatMap((c) => c.tickers));

/**
 * The day a committed document reads the rules at: every change already decided counts as made, with its first period
 * beside it. A document read at today's date would go stale, and fail its test, on the morning a change applies.
 */
export const EVERY_DECIDED_CHANGE = "9999-12-31";

const utcToday = () => new Date().toISOString().slice(0, 10);

/** The rule in force on `day` (today when left out): an announced version is not served before the date it applies. */
export function ruleSpec(def: IndexDef, day = utcToday()): RuleSpec {
  const change = RULE_CHANGES[def.ticker];
  if (!change) {
    const spec = specOf(def);
    const settles = SETTLEABLE_FROM[def.ticker];
    return settles && day < settles ? { ...spec, version: 1, grade: gradeOf(def, 1), settleable: false } : spec;
  }
  if (day >= change.from) return specOf(def);
  const { source_name, ...words } = change.v1;
  const spec = specOf(def);
  return { ...spec, ...words, version: 1, source: { ...spec.source, name: source_name }, ...method(def, 1) };
}

/**
 * A sentence in a rule that described the count wrongly, where the query, the aggregation and the number were right. The
 * registry holds the corrected words, and every page, answer and market rule shows those. The rule keeps `signed`, the
 * words it was published under, so its version and its hash stay the ones a contract or a report names. A change to
 * the rule itself, these words included, is a new version with notice (RULE_CHANGES).
 */
export const WORDS_CORRECTED: Readonly<Record<string, { on: string; signed: string }>> = {
  FORMD: {
    on: "2026-12-31",
    signed: "New Form D notices filed with the Securities and Exchange Commission in the week, Sunday to Saturday, by the date EDGAR records each filing. A company or fund selling securities privately under Regulation D files a Form D within 15 days of the first sale, so each notice marks a new private raise. Amendments (D/A) do not count. Counted from January 2012.",
  },
};

/** What to serve beside a rule whose words were corrected, outside its hash; nothing for any other rule. */
export function correctedWords(def: IndexDef): { words_corrected?: { on: string; counts: string; note: string } } {
  const c = WORDS_CORRECTED[def.ticker];
  return c ? { words_corrected: { on: c.on, counts: def.counts, note: "Read these words in place of counts in current. The rule's query and aggregation, its version, its hash and every number stay the same." } } : {};
}

/** The grade a version of the rule states: the registry's, or reference from version 2 on where a change raised it (GRADE_RAISED). */
const gradeOf = (def: IndexDef, version: number): RuleSpec["grade"] => (GRADE_RAISED.includes(def.ticker) && version >= 2 ? "reference" : def.settlement.grade);

/** The newest version of the rule, applied or announced, from the registry as it stands. */
function specOf(def: IndexDef): RuleSpec {
  const rights = RIGHTS[def.ticker];
  if (!rights) throw new Error(`no_rights:${def.ticker}`);
  const decimals = DECIMALS[def.ticker];
  if (decimals == null) throw new Error(`no_decimals:${def.ticker}`);
  const versions = RULE_VERSIONS[def.ticker];
  const m = method(def);
  const version = must(versions?.at(-1), `a rule version for ${def.ticker}`).version;
  const grade = gradeOf(def, version);
  return {
    schema: "tickerz-rule/1",
    ticker: def.ticker,
    version,
    rulebook: def.settlement.version,
    counts: WORDS_CORRECTED[def.ticker]?.signed ?? def.counts,
    source: { name: def.source.name, url: def.source.url, terms: def.source.terms },
    query: m.query,
    transform: m.transform,
    aggregation: m.aggregation,
    cadence: cadenceOf(def),
    trailing_partial: def.trailingPartial,
    unit: def.unit[1],
    decimals,
    precision: def.settlement.precision,
    revision_policy: `${def.settlement.fallback} A print is never edited: a correction is a new signed report that names the one it corrects.`,
    grade,
    rights,
    // Settleable is never claimed for a print nobody recounts: an index signed only from the record (run.ts,
    // signRecords) is not offered for settlement however clean its source. That is a label, never a reason to leave one
    // off the board.
    settleable: isRecounted(def.ticker) && rights.status === "clean" && grade !== "display" && !offSettlement(def) && !WAITING_CHANGE.has(def.ticker),
  };
}

/**
 * The first period that starts on or after `date`, as the index labels its periods (a week by its last day, a month by
 * its first): the first one a rule version applying from that date counts.
 */
export function firstFullPeriod(def: Pick<IndexDef, "step" | "weekEnds">, date: string): string {
  const start = new Date(`${date}T00:00:00Z`);
  if (def.step === 7) {
    const end = def.weekEnds ?? 6;
    start.setUTCDate(start.getUTCDate() + 6 + ((end + 8 - start.getUTCDay()) % 7));
  } else if (def.step === "month" && start.getUTCDate() !== 1) {
    start.setUTCMonth(start.getUTCMonth() + 1, 1);
  }
  return start.toISOString().slice(0, 10);
}

/** The first period an index settles on under a settlement change, or null when its rule never changed that way. */
export const settlesFrom = (def: IndexDef): string | null => {
  const from = SETTLEABLE_FROM[def.ticker];
  return from ? firstFullPeriod(def, from) : null;
};

/**
 * The rule a settlement change announces, before and after its day, so a contract can name its hash in advance: version 2
 * is today's rule with settleable on, and the grade raised where GRADE_RAISED names it. `waits` while no summary of comments is published. Null for an index with none, and
 * for the change of Dec 8 2026, whose version 2 has long been the current rule.
 */
export function announcedRule(def: IndexDef): { from: string; waits: boolean; rule: RuleSpec } | null {
  const change = SETTLEMENT_CHANGES.find((c) => c.comments !== "none_published" && c.tickers.includes(def.ticker));
  if (!change) return null;
  const from = changeFrom(change);
  return { from: from ?? appliesAfter(change.announced), waits: from === null, rule: { ...specOf(def), version: 2, grade: gradeOf(def, 2), settleable: true } };
}

/** Whether an index's rule goes by the period (ruleForPeriod), not by the day it is asked for. */
export const ruleGoesByPeriod = (def: IndexDef): boolean => def.ticker in SETTLEABLE_FROM || def.ticker in RULE_CHANGES;

/**
 * The rule a period is signed under: the current one, or version 1 for a period that began before an announced change
 * applied (RULE_CHANGES, and a settlement change, whose version 1 is settleable false). Signing always asks this, never ruleSpec, so a late print of an old period cannot
 * become settleable (docs/governance/methodology-change.md).
 */
export function ruleForPeriod(def: IndexDef, period: string): RuleSpec {
  const change = RULE_CHANGES[def.ticker];
  // An empty day is before every date, so version 1.
  if (change) return ruleSpec(def, period >= firstFullPeriod(def, change.from) ? change.from : "");
  // By the period alone, never by today: a contract written before the day asks for the rule of a period after it.
  const from = SETTLEABLE_FROM[def.ticker];
  return from ? ruleSpec(def, period >= firstFullPeriod(def, from) ? from : "") : ruleSpec(def);
}

/** The rule a signed report names, in the words of its version, or null when the code no longer holds that version. */
export function signedRule(def: IndexDef, period: string, version: number): RuleSpec | null {
  const spec = ruleForPeriod(def, period);
  if (spec.version === version) return spec;
  const fix = RULE_CORRECTIONS[def.ticker];
  return fix && version === 1 ? { ...spec, version, ...fix.v1 } : null;
}

export const ruleHash = (spec: RuleSpec) => canonicalHash(spec);
export const ruleJson = (spec: RuleSpec) => canonicalJson(spec);

export function ruleFor(ticker: string): RuleSpec | null {
  const def = indexByTicker(ticker);
  return def ? ruleSpec(def) : null;
}

export const ALL_RULES = (day?: string): RuleSpec[] => INDICES.map((d) => ruleSpec(d, day));

/** Whether an index has Appendix C answers: settleable under its rule, or from an announced rule version (settleablePending). One predicate for the packet list and the listing kit's link. */
export const appendixCApplies = (def: IndexDef) => ruleSpec(def).settleable || def.ticker in settleablePending();
