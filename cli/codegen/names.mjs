/**
 * The generator writes names from openapi.json straight into code that people install, and the spec comes from a web
 * address. So every name that lands in code outside quotes has to look like a name. Anything else stops the run.
 */
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RULES = {
  version: /^\d+\.\d+\.\d+$/,
  schema: NAME,
  operationId: /^[a-z][A-Za-z0-9]*$/,
  path: /^\/[A-Za-z0-9_./{}-]*$/,
  parameter: /^[A-Za-z_][A-Za-z0-9_-]*$/,
  price: /^\d+(\.\d+)?$/,
  // A header's own name may hold a dash. A schema's may not: it becomes a type.
  reference: /^#\/components\/(schemas\/[A-Za-z_][A-Za-z0-9_]*|(?!schemas\/)[A-Za-z]+\/[A-Za-z0-9_-]+)$/,
};

/** Throws on the first name that is not one. */
export function checkNames(spec) {
  const must = (kind, value) => {
    if (typeof value !== "string" || !RULES[kind].test(value)) throw new Error(`openapi.json has a ${kind} that cannot go into code: ${JSON.stringify(value)}`);
  };
  must("version", spec.info?.version);
  for (const name of Object.keys(spec.components?.schemas ?? {})) must("schema", name);
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    must("path", path);
    for (const [, name] of path.matchAll(/\{([^}]*)\}/g)) must("parameter", name);
    for (const o of [item, ...Object.values(item ?? {})]) {
      for (const p of Array.isArray(o?.parameters) ? o.parameters : []) if (p.name !== undefined && (p.in === "path" || p.in === "query")) must("parameter", p.name);
      if (o?.operationId !== undefined) must("operationId", o.operationId);
      const price = o?.["x-payment-info"]?.price?.amount;
      if (price != null) must("price", String(price));
    }
  }
  (function references(node) {
    if (!node || typeof node !== "object") return;
    if (typeof node.$ref === "string") must("reference", node.$ref);
    for (const v of Object.values(node)) references(v);
  })(spec);
}
