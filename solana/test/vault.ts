/** Is the vault the tests settle on still the one on mainnet? One read of a public server: `npm run vault`. */
import { readFileSync } from "node:fs";
import { VAULT, base58Decode, derive, sha256 } from "../carry.ts";

const LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
/** Bytes before the program in its data account. */
const HEADER = 45;
const hex = (b: Uint8Array) => Buffer.from(sha256(b)).toString("hex");

const res = await fetch(process.env.SOLANA_RPC ?? "https://api.mainnet-beta.solana.com", {
  method: "POST", headers: { "content-type": "application/json", "user-agent": "tickerz-agent/solana-vault" }, signal: AbortSignal.timeout(60_000),
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [derive([base58Decode(VAULT, 32)], LOADER), { encoding: "base64" }] }),
});
const { result } = (await res.json()) as { result?: { value?: { data: [string, string] } } };
if (!result?.value) throw new Error(`Mainnet did not answer: ${res.status}`);
const live = hex(new Uint8Array(Buffer.from(result.value.data[0], "base64").subarray(HEADER)));
const held = hex(new Uint8Array(readFileSync(new URL("./vendor/metadao/conditional_vault.so", import.meta.url))));
console.log(live === held ? `Same program as mainnet: ${held}` : `Mainnet runs another program.\n  here    ${held}\n  mainnet ${live}`);
process.exitCode = live === held ? 0 : 1;
