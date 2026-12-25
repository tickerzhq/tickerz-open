/**
 * Two ledgers Exa's agent found (Dec 25 2026): what players lose on slot machines in Queensland's clubs and hotels
 * ($POKIES) and the people who visit Chichén Itzá ($PYRAMID).
 *
 * Same shape as oddities.ts: a pure parser, exported for the tests, and a reader that returns one number per month,
 * keyed YYYY-MM-01. A file that does not look like the one the rule describes throws, and the month stays open.
 * docs/Source Contracts Strange Numbers 4 2026-12-25.md has each source's terms and limits.
 */
import { csvFields, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";
import { fail, finished, text } from "./oddities";

const lines = (csv: string) => csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
const pad = (m: number) => String(m).padStart(2, "0");

// ---------------------------------------------------------------------------------------------------------------
// $POKIES: metered win of electronic gaming machines, from Queensland's Office of Liquor and Gaming Regulation
// ---------------------------------------------------------------------------------------------------------------

export const QLD_POKIES_CSV =
  "https://www.data.qld.gov.au/dataset/601c75df-8fe6-4f51-95a9-e3b8aa892c8d/resource/e8643f53-bd6f-480c-987f-6c5e8ea4bee6/download/monthly-gaming-machine-data-for-all-queensland.csv";
const QLD_HEADER = ["Month Year", "Approved Sites", "Operational Sites", "Approved EGMs", "Operational EGMs", "Metered Win $"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Whole Australian dollars by month. A blank month (the venues were shut) is left out; months must run on without a gap. */
export function parseQldPokies(csv: string): Map<string, number> {
  const [head, ...rows] = lines(csv).map((l) => csvFields(l).map((c) => c.trim()));
  if (head?.join("|") !== QLD_HEADER.join("|")) return fail("qld_pokies_bad_header");
  const out = new Map<string, number>();
  let before: number | null = null;
  for (const r of rows) {
    const [name, year] = (r[0] ?? "").split(" ");
    const m = MONTHS.indexOf(name);
    if (r.length !== QLD_HEADER.length || m < 0 || !/^20\d\d$/.test(year ?? "")) return fail("qld_pokies_bad_row");
    const at = Number(year) * 12 + m;
    if (before !== null && at !== before + 1) return fail("qld_pokies_gap");
    before = at;
    if (r[5] === "") {
      if (r[4] !== "") return fail("qld_pokies_no_win");
      continue;
    }
    if (!/^\d+(\.\d+)?$/.test(r[5]) || !(Number(r[5]) > 0)) return fail("qld_pokies_bad_value");
    out.set(`${year}-${pad(m + 1)}-01`, Math.round(Number(r[5])));
  }
  return out;
}

export async function readQldPokies(f: { from: string }, ctx: HumanCtx): Promise<Observation[]> {
  return finished(parseQldPokies(await text(ctx, QLD_POKIES_CSV, "qld_pokies")), f.from, ctx, "qld_pokies");
}

// ---------------------------------------------------------------------------------------------------------------
// $PYRAMID: visitors to one archaeological site, from Mexico's INAH
// ---------------------------------------------------------------------------------------------------------------

export const INAH_ZONES_CSV = "https://www.datos.inah.gob.mx/sites/default/files/conjuntos/datos/INAH_visitantes_zonas_general.csv";
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const INAH_HEADER = ["anio", "estado", "clave_siinah", "recinto", ...MESES.flatMap((m) => [`${m}_nac`, `${m}_ext`])];

/**
 * Visitors by month at the site with this key: the national and foreign columns added. A month with one of the two
 * blank, a year twice, or a missing year fails the read. A month with both blank is not posted yet. A
 * month with a 0 in either figure is left out: the site was closed (April to August 2020) or one figure is not in yet.
 * A month whose two figures are both those of an earlier month is a copy, not a count, and is left out: the file has two
 * (May 2010 repeats December 2009, and January 2011 repeats January 2010).
 */
export function parseInahZone(csv: string, key: string): Map<string, number> {
  const [head, ...rows] = lines(csv).map((l) => csvFields(l).map((c) => c.trim()));
  if (head?.join("|") !== INAH_HEADER.join("|")) return fail("inah_bad_header");
  const mine = rows.filter((r) => r[2] === key).sort((a, b) => Number(a[0]) - Number(b[0]));
  if (!mine.length) return fail("inah_no_site");
  const out = new Map<string, number>();
  const seen = new Set<string>();
  mine.forEach((r, i) => {
    if (r.length !== INAH_HEADER.length || !/^\d{4}$/.test(r[0]) || Number(r[0]) !== Number(mine[0][0]) + i) return fail("inah_bad_years");
    MESES.forEach((_, m) => {
      const pair = [r[4 + 2 * m], r[5 + 2 * m]];
      if (pair.every((v) => v === "")) return;
      if (!pair.every((v) => /^\d+$/.test(v))) return fail("inah_bad_value");
      if (pair.some((v) => Number(v) === 0) || seen.has(pair.join("|"))) return;
      seen.add(pair.join("|"));
      out.set(`${r[0]}-${pad(m + 1)}-01`, Number(pair[0]) + Number(pair[1]));
    });
  });
  return out;
}

export async function readInahZone(f: { key: string; from: string }, ctx: HumanCtx): Promise<Observation[]> {
  return finished(parseInahZone(await text(ctx, INAH_ZONES_CSV, "inah"), f.key), f.from, ctx, "inah");
}
