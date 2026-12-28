import { replay, snapshot } from "../src/replay";
const directory = process.argv[2];
if (!directory) throw Error("Pass a local snapshot directory. See replay/README.md.");
const data = snapshot(directory);
const rows = replay(data);
const counts: Record<string, number> = {};
for (const row of rows) {
  counts[row.reason] = (counts[row.reason] ?? 0) + 1;
  console.log(JSON.stringify(row));
}
console.error(JSON.stringify({ feeds: Object.keys(data.scope.rules).length, periods: rows.length,
  envelopes: data.reports.length, matched: rows.filter(r => r.comparison === "match").length, counts }));
