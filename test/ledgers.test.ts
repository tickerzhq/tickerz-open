/** The two readers of Dec 25 2026: a total the publisher left out stays open, and a copied month is not a count. */
import assert from "node:assert/strict";
import { parseInahZone, parseQldPokies } from "../oracle/src/lib/indices/ledgers";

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

console.log(`${passed} passed`);
