/** The three readers of Dec 25 2026: what the publisher left out stays open, and a copied month is not a count. */
import assert from "node:assert/strict";
import { parseBlood, parseInahZone, parseQldPokies } from "../oracle/src/lib/indices/ledgers";

let passed = 0;
const check = (name: string, fn: () => void) => { fn(); passed++; console.log(`ok   ${name}`); };
const QLD = "Month Year,Approved Sites,Operational Sites,Approved EGMs,Operational EGMs,Metered Win $";
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const INAH = `anio,estado,clave_siinah,recinto,${MESES.map((m) => `${m}_nac,${m}_ext`).join(",")}`;

check("$POKIES: a month the venues were shut is left out, and a missing month fails the read", () => {
  assert.deepEqual([...parseQldPokies(`${QLD}\nMarch 2020,1,1,1,1,100.4\nApril 2020,1,,1,,`)], [["2020-03-01", 100]]);
  assert.throws(() => parseQldPokies(`${QLD}\nMarch 2020,1,1,1,1,100\nMay 2020,1,1,1,1,100`), /qld_pokies_gap/);
});

check("$PYRAMID: national and foreign visitors added, and a month that copies an earlier one left out", () => {
  const row = `2021,Yucatán,3110008,Chichén Itzá,5,6,7,8,5,6${",".repeat(18)}`;
  assert.deepEqual([...parseInahZone(`${INAH}\n${row}`, "3110008")], [["2021-01-01", 11], ["2021-02-01", 15]]);
});

check("$BLOOD: the days of a month for all blood types added up, and a month with a day missing left out", () => {
  const month = (m: string, days: number) => Array.from({ length: days }, (_, i) => `${m}-${String(i + 1).padStart(2, "0")},all,10`);
  assert.deepEqual([...parseBlood(["date,blood_type,donations", ...month("2024-02", 29), ...month("2024-03", 30), "2024-02-01,a,4"].join("\n"))], [["2024-02-01", 290]]);
});

console.log(`${passed} passed`);
