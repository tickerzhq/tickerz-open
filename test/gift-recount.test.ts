/**
 * The recount of a printed $GIFT month still answers when the Treasury later posts that month at zero or below
 * (Codex on #163). The Treasury has posted a total below zero twice, April 2014 and September 2016. Left out of the
 * read, such a month looked like no answer at all, and the change to a printed number went unreported.
 * No network: a fake Treasury answers with three months of made-up rows.
 * Run: node --import tsx test/gift-recount.test.ts
 */
import assert from "node:assert/strict";
import { indexByTicker } from "../oracle/src/lib/indices/registry";
import { readPeriod } from "../oracle/src/lib/oracle/recount";

declare global {
  interface RequestInit {
    cache?: "default" | "force-cache" | "no-cache" | "no-store" | "only-if-cached" | "reload";
  }
}

const NOW = Date.parse("2026-12-20T08:00:00Z");
const def = indexByTicker("GIFT");
assert.ok(def, "$GIFT is in the registry");

const recount = (month: string, september: string) =>
  readPeriod(def, month, {
    now: NOW,
    fetchImpl: (async () => {
      const data = [["2026-08-31", "7.25"], ["2026-09-30", september], ["2026-10-31", "9.50"]]
        .map(([record_date, contribution_amt]) => ({ record_date, contribution_amt }));
      return new Response(JSON.stringify({ data, meta: { "total-count": data.length } }), { status: 200 });
    }) as unknown as typeof fetch,
  });

let passed = 0;
for (const [posted, value] of [["5.00", 5], ["0.00", 0], ["-5.00", -5]] as const) {
  const r = await recount("2026-09-01", posted);
  assert.equal(r.error, undefined, `September at ${posted} is read`);
  assert.equal(r.value, value, `September reads as the Treasury now posts it, ${posted}`);
  passed++;
}

// The month beside it is not disturbed by the one that fell.
assert.equal((await recount("2026-10-01", "-5.00")).value, 9.5);
passed++;

console.log(`${passed} passed`);
