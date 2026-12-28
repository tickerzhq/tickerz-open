// Loaded with --import ahead of scripts/verify-receipt.ts by test/receipt.test.ts: every request is answered from the
// JSON file FAKE_RECEIPT_API names, by the start of its path, instead of the network. Anything else is a 404.
import { readFileSync } from "node:fs";

const routes = JSON.parse(readFileSync(process.env.FAKE_RECEIPT_API ?? "", "utf8")) as Record<string, unknown>;

globalThis.fetch = (async (input: string | URL | Request) => {
  const { pathname } = new URL(input instanceof Request ? input.url : String(input));
  const hit = Object.keys(routes).find((p) => pathname.startsWith(p));
  if (!hit) return new Response("", { status: 404 });
  const body = routes[hit];
  return typeof body === "string" ? new Response(body) : Response.json(body);
}) as typeof fetch;
