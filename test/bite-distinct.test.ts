/**
 * Dallas's animal bite file repeats a bite, once for each animal or update, so $BITE counts the different bite numbers
 * and never the rows (tickerz, Dec 28 2026). No network: a fake portal holds made-up counts, 90 bites in 130 rows.
 * Run: node --import tsx test/bite-distinct.test.ts
 */
import assert from "node:assert/strict";
import { indexByTicker } from "../oracle/src/lib/indices/registry";
import { readPeriod } from "../oracle/src/lib/oracle/recount";

declare global {
  interface RequestInit {
    cache?: "default" | "force-cache" | "no-cache" | "no-store" | "only-if-cached" | "reload";
  }
}

const BITES = 90;
const ROWS = 130;
const def = indexByTicker("BITE");
assert.ok(def, "$BITE is in the registry");

const asked: string[] = [];
const got = await readPeriod(def, "2026-11-01", {
  now: Date.parse("2026-12-20T12:00:00Z"),
  fetchImpl: (async (url: string) => {
    const q = new URL(String(url)).searchParams;
    const select = q.get("$select") ?? "";
    asked.push(select);
    const byNumber = /count\(distinct bite_number\)/i.test(select);
    const rows = q.get("$limit") === "1"
      ? [{ bite_date: "2026-12-15T00:00:00.000" }]
      : [{ m: "2026-11-01T00:00:00.000", n: String(byNumber ? BITES : ROWS) }];
    return new Response(JSON.stringify(rows), { status: 200 });
  }) as unknown as typeof fetch,
});

assert.equal(got.value, BITES, `the bites, not the rows: ${got.error ?? ""}`);
assert.ok(asked.some((s) => /count\(distinct bite_number\)/i.test(s)), "the portal is asked for different bite numbers");
console.log("2 passed");
