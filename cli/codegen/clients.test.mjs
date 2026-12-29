// The generator, on descriptions the committed one does not hold yet: each client it writes still loads, and an address
// that answers a page, a file or JSON gives back what came. On Dec 29 2026 a query named `as` made a Python client that
// did not compile. Python is read by Python itself, so python3 has to be installed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "tickerz-gen-"));
const python = (code) => execFileSync("python3", ["-I", "-c", code], { encoding: "utf8", cwd: dir });
try {
  cpSync(fileURLToPath(new URL(".", import.meta.url)), join(dir, "codegen"), { recursive: true });
  for (const d of ["node/src", "python/src/tickerz"]) mkdirSync(join(dir, d), { recursive: true });
  const words = JSON.parse(python("import json, keyword; print(json.dumps(keyword.kwlist))"));
  const json = { "application/json": { schema: { type: "object", properties: { name: { type: "string" } } } } }, text = { schema: { type: "string" } };
  const get = (operationId, names, content) => ({ get: { operationId, parameters: names.map((name) => ({ in: "query", name, schema: { type: "string", ...(name === "format" ? { enum: ["csv"] } : {}) } })), responses: { 200: { content } } } });
  writeFileSync(join(dir, "openapi.json"), JSON.stringify({ openapi: "3.1.0", info: { title: "t", version: "1.0.0" }, components: { schemas: {} }, paths: {
    "/words": get("getWords", words, json),
    "/page": get("getPage", [], { "text/html": text, ...json }),
    "/table": get("getTable", ["format"], { ...json, "text/csv": text }),
    "/file": get("getFile", [], { "application/vnd.apache.parquet": { schema: { type: "string", format: "binary" } } }),
  } }));
  execFileSync(process.execPath, [join(dir, "codegen/gen.mjs")], { stdio: "pipe" });
  python("import ast; ast.parse(open('python/src/tickerz/client.py').read())");
  const ts = readFileSync(join(dir, "node/src/client.ts"), "utf8"), py = readFileSync(join(dir, "python/src/tickerz/client.py"), "utf8");
  for (const [id, kind] of [["getWords", "json"], ["getPage", "mixed"], ["getTable", "json"], ["getFile", "binary"]]) {
    assert.match(ts, new RegExp(`${id}: \\{[^\\n]*response: "${kind}"`), id);
    assert.match(py, new RegExp(`"${id}": \\{[^\\n]*"response": "${kind}"`), id);
  }
  assert.match(py, /def get_words\(self, \*, .*\bas_: Optional\[str\]/);
  assert.match(py, /def get_page\(self\) -> Union\[Dict\[str, Any\], str\]:/);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`clients: 4 addresses and every Python keyword as a query name`);
