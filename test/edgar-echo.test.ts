/**
 * The SEC's search says which search it ran, and the recount reads a page only when that is the search it asked for. On
 * Dec 28 2026 the SEC added an item filter nobody sent and answered 0, so $DELIST, $CHAPTER11 and $RESTATED were first
 * published as 0 for the week ending Dec 26. The fixture is that reply. No network.
 * Run: node --import tsx test/edgar-echo.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { indexByTicker } from "../oracle/src/lib/indices/registry";
import { readPeriod } from "../oracle/src/lib/oracle/recount";

const reply = readFileSync(new URL("./fixtures/edgar-other-search-2026-12-26.json", import.meta.url), "utf8");

async function main() {
  let asked = 0;
  const fetchImpl = async () => {
    asked++;
    return new Response(reply, { status: 200, headers: { "content-type": "application/json" } });
  };
  for (const ticker of ["DELIST", "CHAPTER11", "RESTATED"]) {
    const read = await readPeriod(indexByTicker(ticker)!, "2026-12-26", { now: Date.parse("2026-12-28T07:40:00Z"), fetchImpl });
    assert.equal(read.value, null, `${ticker} is not 0`);
    assert.match(String(read.error), /edgar_other_search/, ticker);
  }
  assert.ok(asked >= 2, "asked once more under the other spelling");
  console.log("1 passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
