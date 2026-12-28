import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as sdk from "../dist/index.js";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const jobs = read("../../../pi-roam/test/jobs-receipt.json");
const mints = read("./fixtures/mints.json");
const example = read("../../openapi.json").paths["/indices/{ticker}"].get.responses[200].content["application/json"].examples.sample.value;
const client = (value, status = 200, type = "application/json") => new sdk.Tickerz({
  apiKey: "", maxRetries: 0,
  fetch: async () => new Response(typeof value === "string" ? value : JSON.stringify(value), {status, headers: {"content-type": type}}),
});
const invalid = (promise, operation, path) => assert.rejects(promise, e =>
  e instanceof sdk.ResponseValidationError && e.operation === operation && e.path === path);

await invalid(client({ticker: 42}).getIndex("MINTS"), "getIndex", "ticker");
await invalid(client({ticker: "MINTS"}).getIndex("MINTS"), "getIndex", "name");
await invalid(client(mints).getIndex("JOBS"), "getIndex", "ticker");
await invalid(client({...mints, days: [{period:"x",value:"42"}]}).getIndex("MINTS"), "getIndex", "days[0].value");
for (const body of [example, mints, {ticker:"MINTS", name:"Coins", engine:null, latest_complete:null, extra:true}]) {
  assert.deepEqual(await client(body).getIndex("$mints"), body);
}
const receipt = (body) => client(body).getIndexReceipt("$jobs", {period:"2026-11-01"});
assert.deepEqual(await receipt(jobs), jobs);
const legacy = structuredClone(jobs);
legacy.receipt.schema = "tickerz-receipt/1";
delete legacy.receipt.vintage.first_recorded;
assert.deepEqual(await receipt(legacy), legacy);
const unsealed = structuredClone(jobs);
unsealed.sealed = unsealed.record = unsealed.receipt.anchors.seal = null;
unsealed.receipt.vintage.first_recorded = unsealed.receipt.vintage.first_published = null;
unsealed.receipt.extra = {future:true};
assert.deepEqual(await receipt(unsealed), unsealed);
for (const [path, value] of [
  ["receipt",undefined], ["receipt.schema","tickerz-receipt/3"], ["receipt.subject.ticker",42],
  ["receipt.subject.ticker","MINTS"], ["receipt.subject.period","2025-01-01"],
  ["receipt.value.scaled",42], ["receipt.value.decimals",-1], ["receipt.rule.hash","invalid"],
  ["receipt.proof.envelope",undefined], ["receipt.proof.envelope.report.ticker","OTHER"],
  ["receipt.proof.envelope.report.value","0"], ["receipt.vintage.first_recorded",undefined],
  ["receipt.source.reads.0.value","1"], ["checked.ok","true"], ["receipt.source.reads",null],
]) {
  const body = structuredClone(jobs);
  const parts = path.split(".");
  const key = parts.pop();
  parts.reduce((obj, field) => obj[field], body)[key] = value;
  await invalid(receipt(body), "getIndexReceipt", path.replace(".0.", "[0]."));
}
await invalid(client({ticker:42}).request("getIndex",{path:{ticker:"MINTS"}}),"getIndex","ticker");
await invalid(client({ticker:42},200,"application/x-ndjson").getIndex("MINTS"),"getIndex","ticker");
await assert.rejects(client("{").getIndex("MINTS"), SyntaxError);
await assert.rejects(client({detail:"no report"},404).getIndexReceipt("JOBS"), e =>
  e instanceof sdk.TickerzError && e.status === 404 && e.problem.detail === "no report");
for (const body of [{status:"no_ticker",also:[{ticker:"JOBS"},{ticker:"CPI"}]},
  {status:"withheld",value:null,receipt:null}, {status:"answered",ticker:"JOBS",receipt:null}]) {
  assert.deepEqual(await client(body).getNumber({q:"jobs"}), body);
}
const pending = structuredClone(jobs);
pending.receipt.anchors.seal.ots_proof_base64 = pending.receipt.anchors.seal.bitcoin_height = null;
pending.sealed.ots_url = null;
assert.deepEqual(await receipt(pending), pending);
const prediction = {ticker:"YESNO",name:"Prediction markets"};
assert.deepEqual(await client(prediction).getIndex("predict"), prediction);
const alias = {ticker:"GOON",name:"Historical alias"};
assert.deepEqual(await client(alias).getIndex("porntraffic"), alias);
await invalid(client(null).getIndex("MINTS"), "getIndex", "$");
await invalid(client({receipt:null}).getIndexReceipt("JOBS"), "getIndexReceipt", "receipt");
console.log("Index and receipt response checks passed");
