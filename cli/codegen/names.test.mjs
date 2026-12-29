// A name in openapi.json that is really code never reaches a client.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkNames } from "./names.mjs";

const real = () => JSON.parse(readFileSync(new URL("../openapi.json", import.meta.url), "utf8"));
checkNames(real());

const refuses = (what, change) => {
  const spec = real();
  change(spec);
  assert.throws(() => checkNames(spec), /cannot go into code/, what);
};
refuses("a version that ends the comment it is written in", (s) => { s.info.version = "1.6.1\nimport os"; });
refuses("a schema name that closes the type", (s) => { s.components.schemas["A = 1; evil(); type B"] = { type: "object" }; });
refuses("an operation name that opens a function", (s) => { s.paths["/index"] = { get: { operationId: "a() {} b", responses: {} } }; });
refuses("a query name that is a default value", (s) => { s.paths["/index"] = { get: { operationId: "a", parameters: [{ in: "query", name: "x=evil()" }], responses: {} } }; });
refuses("a parameter shared by a path", (s) => { s.paths["/index"] = { parameters: [{ in: "query", name: "x: any) { evil(); }" }], get: { operationId: "a", responses: {} } }; });
refuses("a path parameter that is code", (s) => { s.paths["/a/{x);evil(}"] = { get: { operationId: "a", responses: {} } }; });
refuses("a reference that is code, however deep", (s) => { s.components.schemas.Deep = { properties: { a: { items: { $ref: "#/components/schemas/A;evil()" } } } }; });
refuses("a price that is code", (s) => { s.paths["/index"] = { get: { operationId: "a", "x-payment-info": { price: { amount: "1\nevil()" } }, responses: {} } }; });
console.log("names: 9 passed");
