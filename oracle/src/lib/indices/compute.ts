/**
 * The tenth batch (Dec 7 2026): $H100, the list price of one NVIDIA H100 80GB for one hour, on demand, as independent
 * cloud sellers post it on their public pricing pages. Posted list prices, not trades: what a seller asks anyone who
 * walks in, with no commitment, Linux, before tax. An 8 GPU machine's price is divided by 8.
 *
 * The print is the median of the sellers read that day, rounded to the cent. Three core sellers (Google Cloud, Lambda,
 * DigitalOcean); a fourth (Nebius) is read every run so the record shows it, and is used only to make three when a
 * core seller fails that day. Fewer than three: no print that day, never carried forward, never reweighted.
 *
 * Same shape as federal.ts: one pure parser per page (exported for the tests), each failing closed on a page whose
 * shape differs, and a reader that takes the injected getter. A posted price is a state, not a flow: the period is the
 * UTC day the pages were read, and the number is the price as posted at that read. Nothing here writes.
 * The source contract: docs/Source Contracts Fringe Indexes 2026-11-12.md, the tenth batch.
 */
import { dayOf, type Observation } from "./fetchers";
import type { HumanCtx } from "./human";
import { asText } from "../asText";
import { must } from "../must";

class ComputeSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}
const fail = (code: string): never => { throw new ComputeSourceError(code); };

/** A price per GPU hour outside this range is a misread, not a price: the page's shape changed. */
export const H100_MIN_PRICE = 0.5;
export const H100_MAX_PRICE = 50;
/** A day prints only with this many sellers read. */
export const H100_MIN_SELLERS = 3;

export type H100Seller = { key: "google" | "lambda" | "digitalocean" | "nebius"; name: string; url: string; core: boolean };

/** In the order they are read and the order the reserve fills in. */
export const H100_SELLERS: readonly H100Seller[] = [
  { key: "google", name: "Google Cloud", url: "https://cloud.google.com/products/compute/pricing/accelerator-optimized", core: true },
  { key: "lambda", name: "Lambda", url: "https://lambda.com/pricing", core: true },
  { key: "digitalocean", name: "DigitalOcean", url: "https://www.digitalocean.com/pricing/gpu-droplets", core: true },
  { key: "nebius", name: "Nebius", url: "https://nebius.com/prices", core: false },
];

const decode = (s: string) =>
  s.replace(/&nbsp;|&#160;|&#xa0;/gi, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#0*39;/g, "'").replace(/&amp;/g, "&");
const text = (html: string) => decode(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

/** A dollar amount as the page writes it, "$4.59" or "$88.490000119": the number, or a failure. */
function dollars(s: string, code: string): number {
  const m = /^\$(\d{1,4}(?:\.\d{1,9})?)$/.exec(s.trim());
  if (!m) return fail(code);
  return Number(m[1]);
}

/** The per GPU hour price inside the range, or a failure. */
function inRange(price: number, code: string): number {
  if (!(Number.isFinite(price) && price >= H100_MIN_PRICE && price <= H100_MAX_PRICE)) return fail(code);
  return price;
}

// ---------------------------------------------------------------------------------------------------------------
// Google Cloud: a3-highgpu-8g, on demand, Iowa (us-central1)
// ---------------------------------------------------------------------------------------------------------------

/** The machine read, its GPUs, and the region the page's table is shown for. */
export const GOOGLE_MACHINE = "a3-highgpu-8g";
export const GOOGLE_GPUS = 8;
export const GOOGLE_REGION = "Iowa (us-central1)";

/**
 * Google's GPU-accelerated machines table, server rendered: a header row "Machine type | GPU | Components | Price
 * (USD) | ..." and a row per machine ("a3-highgpu-8g | Nvidia H100 | GPUs: 8 ... | $88.490000119 / 1 hour | ..."). The
 * page renders the table more than once (hourly and monthly, and each region's data in a script); the first table
 * whose header names Price (USD) and that has the machine's row is the one shown, and the region picker that follows
 * it must read Iowa (us-central1), the page's default. Exactly one row for the machine in that table, an Nvidia H100,
 * eight GPUs, the price in dollars per hour. Returns the price per GPU hour.
 */
export function parseGoogleH100(html: string): number {
  const tables = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)];
  const rowsOf = (table: string) =>
    [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((tr) => [...must(tr[1]).matchAll(/<t([dh])\b[^>]*>([\s\S]*?)<\/t\1>/gi)].map((c) => text(must(c[2]))));
  const hit = tables.find((t) => rowsOf(must(t[1])).some((cells) => cells[0] === GOOGLE_MACHINE));
  if (!hit) return fail("google_no_row");
  const rows = rowsOf(must(hit[1]));
  const header = rows.find((cells) => cells[0] === "Machine type");
  if (!header || header[1] !== "GPU" || header[2] !== "Components" || !(header[3] ?? "").startsWith("Price (USD)")) return fail("google_bad_header");
  const ours = rows.filter((cells) => cells[0] === GOOGLE_MACHINE);
  if (ours.length !== 1) return fail("google_two_rows");
  const [, gpu, parts, price] = must(ours[0]);
  if (gpu !== "Nvidia H100") return fail("google_not_h100");
  if (!new RegExp(`\\bGPUs: ${GOOGLE_GPUS}\\b`).test(parts ?? "")) return fail("google_gpu_count");
  const m = /^(\$[\d.]+) ?\/ ?1 hour$/.exec(price ?? "");
  if (!m) return fail("google_bad_price");
  // The region picker after the table says which region the table is for.
  const after = html.slice(hit.index! + hit[0].length);
  const region = /jsname="Fb0Bif">([^<]*)</.exec(after);
  if (!region || decode(must(region[1])).trim() !== GOOGLE_REGION) return fail("google_region");
  return inRange(dollars(must(m[1]), "google_bad_price") / GOOGLE_GPUS, "google_out_of_range");
}

// ---------------------------------------------------------------------------------------------------------------
// Lambda: NVIDIA HGX H100, 8x, on demand
// ---------------------------------------------------------------------------------------------------------------

export const LAMBDA_PLAN = "NVIDIA HGX H100";

/**
 * Lambda's instance pricing tabs (8x, 4x, 2x, 1x), each a table with a row per plan (data-plan) and a
 * PRICE/GPU/HR* cell. Exactly one row for NVIDIA HGX H100 on the page, in the panel of the tab labelled 8x, with
 * 80 GB a GPU. The page states the price per GPU hour already. Returns it.
 */
export function parseLambdaH100(html: string): number {
  const rows = [...html.matchAll(/<tr\b[^>]*\bdata-plan="([^"]*)"[^>]*>([\s\S]*?)<\/tr>/gi)].filter((m) => decode(must(m[1])) === LAMBDA_PLAN);
  if (rows.length !== 1) return fail(rows.length ? "lambda_two_rows" : "lambda_no_row");
  const row = rows[0];
  const cell = (label: string) => {
    const c = [...must(must(row)[2]).matchAll(/<t[dh]\b[^>]*\bdata-label="([^"]*)"[^>]*>([\s\S]*?)<\/t[dh]>/gi)].filter((x) => decode(must(x[1])) === label);
    return c.length === 1 ? text(must(must(c[0])[2])) : fail("lambda_bad_row");
  };
  if (cell("VRAM/GPU") !== "80 GB") return fail("lambda_not_80gb");
  // The panel the row sits in, and the tab that names it.
  const before = html.slice(0, must(row).index!);
  const panel = [...before.matchAll(/role="tabpanel"[^>]*\baria-labelledby="([^"]+)"/gi)].pop();
  if (!panel) return fail("lambda_no_tab");
  const id = must(panel[1]).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tab = new RegExp(`<button\\b[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</button>`, "i").exec(html);
  if (!tab || text(must(tab[1])) !== "8x") return fail("lambda_not_8x");
  return inRange(dollars(cell("PRICE/GPU/HR*"), "lambda_bad_price"), "lambda_out_of_range");
}

// ---------------------------------------------------------------------------------------------------------------
// DigitalOcean: the H100 GPU Droplet, one GPU, on demand
// ---------------------------------------------------------------------------------------------------------------

export const DIGITALOCEAN_SKU = "gpu-h100x1-80gb";

/**
 * DigitalOcean's GPU Droplets page carries its offers as JSON-LD: { "@type": "Offer", "name": "NVIDIA HGX H100",
 * "sku": "gpu-h100x1-80gb", "priceSpecification": { "price": 4.41, "priceCurrency": "USD", "unitText": "GPU hour" } }.
 * Exactly one offer with that sku across the page's JSON-LD blocks, priced in US dollars per GPU hour. Returns it.
 */
export function parseDigitalOceanH100(html: string): number {
  const offers: Record<string, unknown>[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    if (o["@type"] === "Offer" && o.sku === DIGITALOCEAN_SKU) offers.push(o);
    for (const x of Object.values(o)) walk(x);
  };
  for (const m of html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    let body: unknown;
    try { body = JSON.parse(must(m[1])); } catch { return fail("digitalocean_bad_json"); }
    walk(body);
  }
  if (offers.length !== 1) return fail(offers.length ? "digitalocean_two_offers" : "digitalocean_no_offer");
  const spec = must(offers[0]).priceSpecification as { price?: unknown; priceCurrency?: unknown; unitText?: unknown } | undefined;
  if (!/H100/.test(asText(must(offers[0]).name))) return fail("digitalocean_not_h100");
  if (!spec || spec.priceCurrency !== "USD" || spec.unitText !== "GPU hour" || typeof spec.price !== "number") return fail("digitalocean_bad_price");
  return inRange(spec.price, "digitalocean_out_of_range");
}

// ---------------------------------------------------------------------------------------------------------------
// Nebius (reserve): NVIDIA HGX H100, on demand
// ---------------------------------------------------------------------------------------------------------------

export const NEBIUS_ITEM = "NVIDIA HGX H100";

/**
 * Nebius's prices page lays its tables out as rows of cells (pc-highlight-table-block). The GPU table's header reads
 * "Item | vCPUs | RAM, GB | Preemptible, GPU-hour * | On-demand, GPU-hour". Exactly one NVIDIA HGX H100 row under that
 * header, before the next header; its last cell is the on-demand price per GPU hour. Returns it.
 */
export function parseNebiusH100(html: string): number {
  const rows = html.split(/<div class="pc-highlight-table-block__row\b[^"]*"/).slice(1).map((r) =>
    [...r.matchAll(/<div class="pc-highlight-table-block__cell\b[^"]*"[^>]*>([\s\S]*?)(?=<div class="pc-highlight-table-block__cell\b|$)/g)].map((c) => text(must(c[1]))));
  const start = rows.findIndex((cells) => cells[0] === "Item" && cells.at(-1) === "On-demand, GPU-hour");
  if (start < 0) return fail("nebius_no_table");
  const width = must(rows[start]).length;
  const body: string[][] = [];
  for (const cells of rows.slice(start + 1)) {
    if (cells[0] === "Item") break;
    body.push(cells);
  }
  const ours = body.filter((cells) => cells[0] === NEBIUS_ITEM);
  if (ours.length !== 1) return fail(ours.length ? "nebius_two_rows" : "nebius_no_row");
  if (must(ours[0]).length !== width) return fail("nebius_bad_row");
  return inRange(dollars(must(must(ours[0])[width - 1]), "nebius_bad_price"), "nebius_out_of_range");
}

const PARSERS: Record<H100Seller["key"], (html: string) => number> = {
  google: parseGoogleH100,
  lambda: parseLambdaH100,
  digitalocean: parseDigitalOceanH100,
  nebius: parseNebiusH100,
};

// ---------------------------------------------------------------------------------------------------------------
// The print
// ---------------------------------------------------------------------------------------------------------------

/** One seller's reading on a run: its price per GPU hour, or why it has none. */
export type H100Reading = { seller: H100Seller["key"]; price: number | null; error?: string };

/**
 * To the cent, half up, without the float error of x * 100 (4.585 is 4.59). 15 significant digits: one multiply errs
 * near the 16th, and 12 would cut a cent off any amount of a billion or more.
 */
export const toCents = (x: number) => Math.round(Number((x * 100).toPrecision(15))) / 100;

/**
 * The sellers a day is counted from and its print: every core seller read, and the reserve only to make
 * H100_MIN_SELLERS when a core seller failed. Fewer than that: null, no print. The median of the prices used (the
 * middle one of three; the mean of the two middle ones if a count is ever even), rounded to the cent.
 */
export function h100Print(readings: readonly H100Reading[]): { used: H100Seller["key"][]; value: number } | null {
  const ok = (r: H100Reading) => r.price != null && Number.isFinite(r.price);
  const byKey = new Map(readings.map((r) => [r.seller, r]));
  const used: H100Reading[] = H100_SELLERS.filter((s) => s.core).map((s) => byKey.get(s.key)).filter((r): r is H100Reading => !!r && ok(r));
  for (const s of H100_SELLERS.filter((x) => !x.core)) {
    if (used.length >= H100_MIN_SELLERS) break;
    const r = byKey.get(s.key);
    if (r && ok(r)) used.push(r);
  }
  if (used.length < H100_MIN_SELLERS) return null;
  const sorted = used.map((r) => r.price!).sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? must(sorted[mid]) : (must(sorted[mid - 1]) + must(sorted[mid])) / 2;
  return { used: used.map((r) => r.seller), value: toCents(median) };
}

/** Every seller's page, read together; each parsed alone, so one page's failure is that seller's only. */
export async function readH100Sellers(ctx: Pick<HumanCtx, "get">): Promise<H100Reading[]> {
  return Promise.all(H100_SELLERS.map(async (s): Promise<H100Reading> => {
    try {
      const res = await ctx.get(s.url, { accept: "text/html" }, { timeoutMs: 25_000 });
      if (res.status !== 200) return { seller: s.key, price: null, error: `${s.key}_http_${res.status}` };
      return { seller: s.key, price: PARSERS[s.key](res.text) };
    } catch (e) {
      return { seller: s.key, price: null, error: e instanceof Error ? e.message : `${s.key}_failed` };
    }
  }));
}

/**
 * $H100. One observation: today's UTC day, the median price as posted when the pages were read. All four pages are
 * read on every run, the reserve too. Fewer than three sellers read fails the run with each seller's reason, and the
 * day stays open; a day never read is void. A day already on file is not read again, so a second run the same day (a
 * first read before the usual hour, a retry) can never replace the day's first price (Codex's finding on #1540).
 */
export async function readH100(ctx: HumanCtx): Promise<Observation[]> {
  if (ctx.have.has(dayOf(ctx.now))) return [];
  const readings = await readH100Sellers(ctx);
  const print = h100Print(readings);
  const line = readings.map((r) => `${r.seller}=${r.price ?? r.error}`).join(" ");
  if (!print) return fail(`h100_too_few_sellers ${line}`);
  // The run's log keeps which sellers made the day and what each posted; the level is the median only.
  console.info(`h100_sellers used=${print.used.join(",")} ${line}`);
  return [{ period: dayOf(ctx.now), value: print.value }];
}
