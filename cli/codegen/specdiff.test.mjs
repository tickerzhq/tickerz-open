// diffSpecs names each difference between two copies of openapi.json; key order and formatting do not count.
import assert from "node:assert/strict";
import { diffSpecs } from "./specdiff.mjs";

const base = () => ({
  info: { version: "1.0.0", title: "t" },
  paths: {
    "/a": { get: { operationId: "getA", responses: { 200: { description: "ok" } } } },
    "/b/{id}": { parameters: [{ name: "id", in: "path" }], get: { operationId: "getB", responses: {} } },
  },
  components: { schemas: { A: { type: "object" } }, responses: {} },
});

assert.deepEqual(diffSpecs(base(), base()), []);
// Same content, keys in another order: no difference.
const reordered = base();
reordered.paths = { "/b/{id}": reordered.paths["/b/{id}"], "/a": reordered.paths["/a"] };
assert.deepEqual(diffSpecs(base(), reordered), []);

const live = base();
live.info.version = "1.1.0";
delete live.paths["/a"];
live.paths["/c"] = { post: { operationId: "postC", responses: {} } };
live.paths["/b/{id}"].parameters = [{ name: "id", in: "path", required: true }];
live.components.schemas.B = { type: "string" };
assert.deepEqual(diffSpecs(base(), live), [
  "version: 1.0.0 -> 1.1.0",
  "removed operation: GET /a",
  "changed operation: GET /b/{id}",
  "added operation: POST /c",
  "added schema: B",
]);

const tagged = base();
tagged.tags = [{ name: "x" }];
assert.deepEqual(diffSpecs(base(), tagged), ["changed: text outside the operations and components (info, servers or tags)"]);
console.log("specdiff: 4 checks passed");
