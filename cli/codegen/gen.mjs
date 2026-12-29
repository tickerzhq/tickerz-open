#!/usr/bin/env node
/**
 * Writes the TypeScript and Python clients from cli/openapi.json, the copy of https://tickerz.com/openapi.json the
 * packages are built against. One spec, two clients: a route, a parameter or a field the API adds shows up in both on
 * the next `node codegen/gen.mjs`, and `--check` fails while a committed client differs from what the spec gives.
 *
 *   node codegen/gen.mjs           write node/src/client.ts and python/src/tickerz/client.py
 *   node codegen/gen.mjs --check   exit 1 if either file is stale
 *   node codegen/gen.mjs --fetch   refresh cli/openapi.json from tickerz.com first (one request)
 *   node codegen/gen.mjs --drift   exit 1 if cli/openapi.json differs from tickerz.com, 2 if it did not answer
 *                                  (one request, writes nothing)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkNames } from "./names.mjs";
import { diffSpecs } from "./specdiff.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const specPath = join(root, "openapi.json");
const tsPath = join(root, "node", "src", "client.ts");
const pyPath = join(root, "python", "src", "tickerz", "client.py");

/** tickerz.com/openapi.json, parsed; only compared, never written. */
async function liveSpec() {
  const r = await fetch("https://tickerz.com/openapi.json", { headers: { "User-Agent": "tickerz-agent/sdk-codegen" } });
  if (!r.ok) throw new Error(`openapi.json answered ${r.status}`);
  return await r.json();
}

if (process.argv.includes("--drift")) {
  let live;
  try { live = await liveSpec(); } catch (e) {
    console.error(`could not read tickerz.com/openapi.json: ${e.message}`);
    process.exit(2);
  }
  const committed = JSON.parse(readFileSync(specPath, "utf8"));
  const lines = diffSpecs(committed, live);
  if (lines.length) {
    console.log(`cli/openapi.json ${committed.info?.version} is behind tickerz.com/openapi.json ${live.info?.version}:`);
    for (const l of lines) console.log(`- ${l}`);
    process.exit(1);
  }
  console.log(`cli/openapi.json matches tickerz.com/openapi.json ${live.info?.version}`);
  process.exit(0);
}

if (process.argv.includes("--fetch")) {
  const r = await fetch("https://tickerz.com/openapi.json", { headers: { "User-Agent": "tickerz-agent/sdk-codegen" } });
  if (!r.ok) throw new Error(`openapi.json answered ${r.status}`);
  writeFileSync(specPath, JSON.stringify(await r.json(), null, 2) + "\n");
}

const spec = JSON.parse(readFileSync(specPath, "utf8"));
checkNames(spec);
const schemas = spec.components?.schemas ?? {};
const sharedResponses = spec.components?.responses ?? {};

// ---------- operations ----------

const METHODS = ["get", "post"];
const FORMAT_RESPONSES = {
  csv: { kind: "text", media: ["text/csv"] },
  md: { kind: "text", media: ["text/markdown"] },
  ots: { kind: "binary", media: ["application/octet-stream", "application/vnd.opentimestamps.ots"] },
  tsr: { kind: "binary", media: ["application/timestamp-reply"] },
};
const ops = [];
for (const [path, item] of Object.entries(spec.paths)) {
  for (const m of METHODS) {
    const o = item[m];
    if (!o?.operationId) continue;
    const params = (o.parameters ?? []).filter((p) => p.name && (p.in === "path" || p.in === "query"));
    const pathParams = [...path.matchAll(/\{([^}]+)\}/g)].map((x) => params.find((p) => p.name === x[1] && p.in === "path") ?? { name: x[1], in: "path", required: true, schema: { type: "string" } });
    const query = params.filter((p) => p.in === "query");
    const body = o.requestBody?.content?.["application/json"]?.schema ?? null;
    const formats = query.find((p) => p.name === "format")?.schema?.enum ?? [];
    const formatResponses = [];
    let ok = null, okType = "json", ndjson = false;
    for (const code of ["200", "201"]) {
      let r = o.responses?.[code];
      if (r?.$ref) r = sharedResponses[r.$ref.split("/").pop()];
      if (!r?.content) continue;
      // A JSON body declared as a binary string (the publisher's bytes behind a count) is kept byte for byte: its
      // SHA-256 is its address, and parsing it would lose whitespace and number spellings.
      const jsonSchema = r.content["application/json"]?.schema;
      if (jsonSchema?.type === "string" && jsonSchema.format === "binary") { okType = "binary"; break; }
      if (r.content["application/json"]) {
        ok = r.content["application/json"].schema ?? null;
        ndjson = Boolean(r.content["application/x-ndjson"]);
        for (const format of formats) {
          const representation = FORMAT_RESPONSES[format];
          if (representation?.media?.some((type) => r.content[type])) formatResponses.push([format, representation.kind]);
        }
        // Text that no known format asks for (a page by default, a file for ?as=): the answer's own type says which it is.
        const asked = formats.flatMap((format) => FORMAT_RESPONSES[format]?.media ?? []);
        if (Object.keys(r.content).some((type) => type.startsWith("text/") && !asked.includes(type))) okType = "mixed";
        break;
      }
      const text = Object.keys(r.content).find((k) => k.startsWith("text/"));
      if (text) { okType = "text"; break; }
      // A file of any other kind (a Parquet file, say) is bytes when its schema says so, whatever its media type.
      if (Object.entries(r.content).some(([k, c]) => k === "application/octet-stream" || k.startsWith("image/") || c.schema?.format === "binary")) { okType = "binary"; break; }
    }
    const jsonFormats = formats.filter((f) => !formatResponses.some(([alternate]) => f === alternate));
    ops.push({ id: o.operationId, method: m.toUpperCase(), path, summary: (o.summary ?? "").trim(), paid: o["x-payment-info"]?.price?.amount ?? null, pathParams, query, body, bodyRequired: Boolean(o.requestBody?.required), ok, okType, ndjson, formatResponses, jsonFormats });
  }
}
ops.sort((a, b) => a.id.localeCompare(b.id));

const snake = (s) => s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[^A-Za-z0-9]+/g, "_").toLowerCase();
const camel = (s) => s.replace(/[_-]([a-z0-9])/g, (_, c) => c.toUpperCase());
const tsKey = (k) => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? k : JSON.stringify(k));
const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").replace(/\*\//g, "* /").trim();

// ---------- TypeScript types ----------

function tsType(s, depth = 0) {
  if (!s || typeof s !== "object") return "unknown";
  if (s.$ref) return s.$ref.split("/").pop();
  // Every part at once. A part that is itself a union keeps its own brackets, because & binds tighter than |.
  if (s.allOf) return s.allOf.map((p) => (p.enum || p.nullable || p.type?.length > 1 && Array.isArray(p.type) ? `(${tsType(p, depth)})` : tsType(p, depth))).join(" & ");
  if (s.enum && s.enum.every((v) => typeof v === "string" || v === null)) {
    return s.enum.map((v) => (v === null ? "null" : JSON.stringify(v))).join(" | ");
  }
  const types = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
  if (types.length === 0) return s.properties ? tsObject(s, depth) : "unknown";
  const parts = types.map((t) => {
    if (t === "string") return "string";
    if (t === "integer" || t === "number") return "number";
    if (t === "boolean") return "boolean";
    if (t === "null") return "null";
    if (t === "array") return `Array<${tsType(s.items, depth)}>`;
    if (t === "object") return s.properties ? tsObject(s, depth) : "Record<string, unknown>";
    return "unknown";
  });
  if (s.nullable && !parts.includes("null")) parts.push("null");
  return parts.join(" | ");
}

function tsObject(s, depth) {
  const req = new Set(s.required ?? []);
  const pad = "  ".repeat(depth + 1);
  const lines = Object.entries(s.properties ?? {}).map(([k, v]) => {
    const doc = v.description ? `${pad}/** ${oneLine(v.description)} */\n` : "";
    return `${doc}${pad}${tsKey(k)}${req.has(k) ? "" : "?"}: ${tsType(v, depth + 1)};`;
  });
  return `{\n${lines.join("\n")}\n${"  ".repeat(depth)}}`;
}

function genTs() {
  const out = [];
  out.push("// Generated by codegen/gen.mjs from openapi.json. Do not edit: change the spec and run `node codegen/gen.mjs`.");
  out.push(`// API ${spec.info.version}, ${ops.length} operations.`);
  out.push("");
  out.push(`export const API_VERSION = ${JSON.stringify(spec.info.version)};`);
  out.push("");
  for (const [name, s] of Object.entries(schemas).sort(([a], [b]) => a.localeCompare(b))) {
    if (s.description) out.push(`/** ${oneLine(s.description)} */`);
    const t = tsType(s);
    out.push(t.startsWith("{") && !s.allOf ? `export interface ${name} ${t}` : `export type ${name} = ${t};`);
    out.push("");
  }
  out.push("/** The operations, each with its method, path and whether it is paid per call. */");
  out.push("export const OPERATIONS = {");
  for (const o of ops) {
    const variants = o.formatResponses.length ? `, formatResponses: ${JSON.stringify(Object.fromEntries(o.formatResponses))}` : "";
    out.push(`  ${o.id}: { method: ${JSON.stringify(o.method)}, path: ${JSON.stringify(o.path)}, paid: ${o.paid ? JSON.stringify(o.paid) : "null"}, response: ${JSON.stringify(o.okType)}, pathParams: ${JSON.stringify(o.pathParams.map((p) => p.name))}, query: ${JSON.stringify(o.query.map((p) => p.name))}${variants} },`);
  }
  out.push("} as const;");
  out.push("export type OperationId = keyof typeof OPERATIONS;");
  out.push("");
  out.push("/** What every generated method calls: one request to the API. Implemented by the Tickerz class in index.ts. */");
  out.push("export interface Transport {");
  out.push("  request<T>(op: OperationId, args: { path?: Record<string, string>; query?: Record<string, unknown>; body?: unknown; text?: boolean; binary?: boolean }): Promise<T>;");
  out.push("}");
  out.push("");
  out.push("/** One method per operation in openapi.json, named by its operationId. */");
  out.push("export abstract class Operations {");
  out.push("  protected abstract readonly transport: Transport;");
  out.push("");
  for (const o of ops) {
    const args = [], pathObj = [], doc = [o.summary || o.id];
    doc.push(`${o.method} ${o.path}`);
    if (o.paid) doc.push(`Paid: $${o.paid} a call over x402 or MPP. Without payment it throws PaymentRequiredError with the price.`);
    for (const p of o.pathParams) { args.push(`${camel(p.name)}: string`); pathObj.push(`${tsKey(p.name)}: ${camel(p.name)}`); }
    const queryIndex = args.length;
    const queryParams = (formatType, required = false) => {
      const fields = o.query.map((p) => p.name === "format" && formatType ? `format${required ? "" : "?"}: ${formatType}`
        : `${tsKey(p.name)}${p.required ? "" : "?"}: ${tsType(p.schema)}`).join("; ");
      const optional = !required && o.query.every((p) => !p.required);
      return `params${optional ? "?" : ""}: { ${fields} }`;
    };
    let queryArg = "";
    if (o.query.length) {
      args.push(queryParams());
      queryArg = "query: params";
    }
    let bodyArg = "";
    if (o.body) { args.push(`body${o.bodyRequired ? "" : "?"}: ${tsType(o.body, 1)}`); bodyArg = "body"; }
    const ret = o.okType === "text" ? "string" : o.okType === "binary" ? "Uint8Array" : o.ok ? tsType(o.ok, 1) + (o.ndjson ? " | unknown[]" : "") + (o.okType === "mixed" ? " | string" : "") : "unknown";
    const parts = [];
    if (pathObj.length) parts.push(`path: { ${pathObj.join(", ")} }`);
    if (queryArg) parts.push(queryArg);
    if (bodyArg) parts.push(bodyArg);
    if (o.okType === "text") parts.push("text: true");
    if (o.okType === "binary") parts.push("binary: true");
    const argStr = parts.length ? `{ ${parts.join(", ")} }` : "{}";
    out.push(`  /** ${doc.map(oneLine).join(". ")} */`);
    let returns = ret;
    if (o.formatResponses.length) {
      const signature = (param, type) => `  ${o.id}(${args.map((arg, i) => i === queryIndex ? param : arg).join(", ")}): Promise<${type}>;`;
      out.push(signature(queryParams(o.jsonFormats.map((f) => JSON.stringify(f)).join(" | ") || "undefined"), ret));
      const types = o.formatResponses.map(([f, kind]) => {
        const type = kind === "binary" ? "Uint8Array" : "string";
        out.push(signature(queryParams(JSON.stringify(f), true), type));
        return type;
      });
      returns = [...new Set([ret, ...types])].join(" | ");
      out.push(signature(args[queryIndex], returns));
    }
    out.push(`  ${o.id}(${args.join(", ")}): Promise<${returns}> {`);
    out.push(`    return this.transport.request(${JSON.stringify(o.id)}, ${argStr});`);
    out.push("  }");
    out.push("");
  }
  out.push("}");
  return out.join("\n") + "\n";
}

// ---------- Python ----------

/** A schema made of others (allOf) as one: every part's fields, a later part's over an earlier one's. */
function merged(s) {
  if (s?.$ref) return merged(schemas[s.$ref.split("/").pop()]);
  if (!s?.allOf) return s ?? {};
  return { description: s.description, properties: Object.assign({}, ...s.allOf.map((part) => merged(part).properties)) };
}

function pyType(s) {
  if (!s || typeof s !== "object") return "Any";
  if (s.$ref) return `"${s.$ref.split("/").pop()}"`;
  const types = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
  const parts = types.map((t) => ({ string: "str", integer: "int", number: "float", boolean: "bool", null: "None", array: `List[${pyType(s.items)}]`, object: "Dict[str, Any]" })[t] ?? "Any");
  if (s.nullable && !parts.includes("None")) parts.push("None");
  if (parts.length === 0) return s.properties ? "Dict[str, Any]" : "Any";
  return parts.length === 1 ? parts[0] : `Union[${parts.join(", ")}]`;
}
/** Python's keywords, and three of its functions a parameter would hide. */
const PY_RESERVED = new Set(["False", "None", "True", "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del", "elif", "else", "except", "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "nonlocal", "not", "or", "pass", "raise", "return", "try", "while", "with", "yield", "type", "id", "format"]);
const pyArg = (n) => { const s = snake(n); return PY_RESERVED.has(s) ? `${s}_` : s; };
const pyDoc = (s) => oneLine(s).replace(/\\/g, "\\\\").replace(/"""/g, '\\"\\"\\"').replace(/"$/, '\\"');

function genPy() {
  const out = [];
  out.push("# Generated by codegen/gen.mjs from openapi.json. Do not edit: change the spec and run `node codegen/gen.mjs`.");
  out.push(`# API ${spec.info.version}, ${ops.length} operations.`);
  out.push("from __future__ import annotations");
  out.push("");
  out.push("from typing import Any, Dict, List, Literal, Optional, Union, overload");
  out.push("");
  out.push("try:");
  out.push("    from typing import TypedDict");
  out.push("except ImportError:  # pragma: no cover");
  out.push("    from typing_extensions import TypedDict  # type: ignore");
  out.push("");
  out.push(`API_VERSION = ${JSON.stringify(spec.info.version)}`);
  out.push("");
  for (const [name, schema] of Object.entries(schemas).sort(([a], [b]) => a.localeCompare(b))) {
    const s = merged(schema);
    if (s.properties) {
      const bad = Object.keys(s.properties).some((k) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || PY_RESERVED.has(k));
      if (bad) {
        out.push(`${name} = TypedDict(${JSON.stringify(name)}, {${Object.entries(s.properties).map(([k, v]) => `${JSON.stringify(k)}: ${pyType(v)}`).join(", ")}}, total=False)`);
      } else {
        out.push(`class ${name}(TypedDict, total=False):`);
        if (s.description) out.push(`    """${pyDoc(s.description)}"""`);
        for (const [k, v] of Object.entries(s.properties)) out.push(`    ${k}: ${pyType(v)}`);
      }
    } else {
      out.push(`${name} = ${pyType(s).replace(/^"|"$/g, "")}`);
    }
    out.push("");
    out.push("");
  }
  out.push("OPERATIONS: Dict[str, Dict[str, Any]] = {");
  for (const o of ops) {
    const variants = o.formatResponses.length ? `, "format_responses": ${JSON.stringify(Object.fromEntries(o.formatResponses))}` : "";
    out.push(`    ${JSON.stringify(o.id)}: {"method": ${JSON.stringify(o.method)}, "path": ${JSON.stringify(o.path)}, "paid": ${o.paid ? JSON.stringify(o.paid) : "None"}, "response": ${JSON.stringify(o.okType)}, "path_params": ${JSON.stringify(o.pathParams.map((p) => p.name))}, "query": ${JSON.stringify(o.query.map((p) => p.name))}${variants}},`);
  }
  out.push("}");
  out.push("");
  out.push("");
  out.push("class Operations:");
  out.push('    """One method per operation in openapi.json, named by its operationId in snake_case."""');
  out.push("");
  out.push("    def _request(self, op: str, path: Optional[Dict[str, str]] = None, query: Optional[Dict[str, Any]] = None, body: Any = None, text: bool = False, binary: bool = False) -> Any:  # pragma: no cover");
  out.push("        raise NotImplementedError");
  out.push("");
  for (const o of ops) {
    const args = ["self"], pathKw = [], queryKw = [];
    for (const p of o.pathParams) { args.push(`${pyArg(p.name)}: str`); pathKw.push(`${JSON.stringify(p.name)}: ${pyArg(p.name)}`); }
    const req = o.query.filter((p) => p.required), opt = o.query.filter((p) => !p.required);
    for (const p of req) { args.push(`${pyArg(p.name)}: ${pyType(p.schema)}`); queryKw.push(`${JSON.stringify(p.name)}: ${pyArg(p.name)}`); }
    if (o.body) args.push(`body: ${o.bodyRequired ? "Dict[str, Any]" : "Optional[Dict[str, Any]] = None"}`);
    if (opt.length) args.push("*");
    for (const p of opt) { args.push(`${pyArg(p.name)}: Optional[${pyType(p.schema)}] = None`); queryKw.push(`${JSON.stringify(p.name)}: ${pyArg(p.name)}`); }
    if (args[args.length - 1] === "*") args.pop();
    const ret = o.okType === "text" ? "str" : o.okType === "binary" ? "bytes" : o.okType === "mixed" ? "Union[Dict[str, Any], str]" : o.ndjson ? "Any" : o.ok?.$ref ? `"${o.ok.$ref.split("/").pop()}"` : o.ok ? "Dict[str, Any]" : "Any";
    const doc = [o.summary || o.id, `${o.method} ${o.path}`];
    if (o.paid) doc.push(`Paid: $${o.paid} a call over x402 or MPP. Without payment it raises PaymentRequiredError with the price.`);
    const call = [`${JSON.stringify(o.id)}`];
    if (pathKw.length) call.push(`path={${pathKw.join(", ")}}`);
    if (queryKw.length) call.push(`query={${queryKw.join(", ")}}`);
    if (o.body) call.push("body=body");
    if (o.okType === "text") call.push("text=True");
    if (o.okType === "binary") call.push("binary=True");
    let returns = ret;
    if (o.formatResponses.length) {
      const signature = (param, type) => {
        const formatted = args.map((arg) => arg.startsWith("format_:") ? param : arg);
        out.push("    @overload");
        out.push(`    def ${snake(o.id)}(${formatted.join(", ")}) -> ${type}: ...`);
      };
      const jsonFormatType = o.jsonFormats.length ? `Optional[Literal[${o.jsonFormats.map((f) => JSON.stringify(f)).join(", ")}]]` : "None";
      signature(`format_: ${jsonFormatType} = None`, ret);
      const types = o.formatResponses.map(([f, kind]) => {
        const type = kind === "binary" ? "bytes" : "str";
        signature(`format_: Literal[${JSON.stringify(f)}]`, type);
        return type;
      });
      returns = `Union[${[...new Set([ret, ...types])].join(", ")}]`;
      signature("format_: Optional[str] = None", returns);
    }
    out.push(`    def ${snake(o.id)}(${args.join(", ")}) -> ${returns}:`);
    out.push(`        """${pyDoc(doc.join(". "))}"""`);
    out.push(`        return self._request(${call.join(", ")})`);
    out.push("");
  }
  return out.join("\n").replace(/\n+$/, "") + "\n";
}

const files = [[tsPath, genTs()], [pyPath, genPy()]];
if (process.argv.includes("--check")) {
  let stale = 0;
  for (const [p, want] of files) {
    let have = "";
    try { have = readFileSync(p, "utf8"); } catch { have = ""; }
    if (have !== want) { console.error(`stale: ${p} (run node codegen/gen.mjs)`); stale++; }
  }
  if (stale) process.exit(1);
  console.log(`clients match openapi.json ${spec.info.version}: ${ops.length} operations`);
} else {
  for (const [p, want] of files) writeFileSync(p, want);
  console.log(`wrote ${files.length} clients from openapi.json ${spec.info.version}: ${ops.length} operations`);
}
