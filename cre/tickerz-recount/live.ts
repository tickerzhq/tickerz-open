/*
 * Read the publishers now, count with the same code a node runs, and compare with a signed report. Two public requests
 * by default, to the Survey and to the city; the signed reports are the saved ones. This is one computer, not a DON.
 *
 *   bun run live                          the saved $BIGQUAKE and $PERM reports against the files as they are now
 *   bun run live JOBS 2026-11-01          one number, with its signed reports read from Tickerz too
 */
import { periodValid, SERIES } from "./series";
import { explain, finalizes, judge } from "./verdict";
import { reportUrl, settlementUrl, type Config } from "./workflow";

const config = (await Bun.file(new URL("./config.staging.json", import.meta.url)).json()) as Config;

async function get(url: string): Promise<string | null> {
  const res = await fetch(url, {
    headers: { "user-agent": "tickerz-cre-recount/1" },
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  const body = res?.status === 200 ? await res.text() : null;
  console.log(`${res?.status ?? "no answer"}  ${body?.length ?? 0} bytes  ${url}`);
  return body;
}

const [ticker, period] = process.argv.slice(2);
const asks = ticker
  ? [{ ticker: ticker.replace(/^\$/, "").toUpperCase(), period: period ?? "", saved: "" }]
  : [
      { ticker: "BIGQUAKE", period: "2026-11-01", saved: "fixtures/report-bigquake-2026-11-01.json" },
      { ticker: "PERM", period: "2026-12-17", saved: "fixtures/report-perm-2026-12-17.json" },
    ];
for (const a of asks) {
  const series = SERIES[a.ticker], pin = config.pins.find((p) => p.ticker === a.ticker);
  if (!series || !pin || !periodValid(a.period, series.cadence)) throw new Error(`cannot count $${a.ticker} ${a.period}`);
  const now = new Date();
  const reportText = a.saved ? await Bun.file(new URL(a.saved, import.meta.url)).text() : await get(reportUrl(config.api, a.ticker, a.period));
  const sourceText = await get(series.url(a.period));
  const settlementText = finalizes(reportText) === null ? null : await get(settlementUrl(config.api, a.ticker, a.period, pin.ruleHash));
  const verdict = judge(series, a.period, pin, config.keys, { reportText, sourceText, settlementText, today: now.toISOString().slice(0, 10) });
  console.log(`${now.toISOString()}  ${explain(verdict)}\n`);
}
