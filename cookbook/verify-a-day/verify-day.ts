/*
 * Check the newest Tickerz Close two ways, with no key and no account:
 *
 *   1. Bitcoin: the day's proof (its canonical JSON, SHA-256 digest and OpenTimestamps file) passes every check in
 *      src/seal.ts, the same checks `npm run verify` runs.
 *   2. Base: the Close's EAS attestation, read from a public Base node, holds that same digest and the Close's rows.
 *      The field layout is read from the EAS schema registry, so nothing about it is typed in here.
 *
 *   npx tsx cookbook/verify-a-day/verify-day.ts
 *
 * Three requests to tickerz.com and three calls to a Base node (BASE_RPC_URL, or https://mainnet.base.org).
 */
import { createPublicClient, decodeAbiParameters, hexToString, http, parseAbi, parseAbiParameters, type Hex } from "viem";
import { base } from "viem/chains";
import { checkSeal, fetchSeal } from "../../src/seal";

const SITE = "https://tickerz.com";
const EAS = "0x4200000000000000000000000000000000000021";
const SCHEMA_REGISTRY = "0x4200000000000000000000000000000000000020";

const easAbi = parseAbi([
  "function getAttestation(bytes32 uid) view returns ((bytes32 uid, bytes32 schema, uint64 time, uint64 expirationTime, uint64 revocationTime, bytes32 refUID, address recipient, address attester, bool revocable, bytes data))",
]);
const registryAbi = parseAbi(["function getSchema(bytes32 uid) view returns ((bytes32 uid, address resolver, bool revocable, string schema))"]);

type Close = {
  day: string;
  rows: { ticker: string; period: string | null; value: number | null }[];
  seal: { day: string; digest_sha256: string; bitcoin_height: number | null } | null;
  attestation: { uid: Hex; tx: string; easscan: string } | null;
};

const mark = (ok: boolean) => (ok ? "ok  " : "FAIL");

async function main() {
  const res = await fetch(`${SITE}/api/v1/indices/close`, { headers: { "user-agent": "tickerz-open-cookbook/verify-day" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`close answered ${res.status}`);
  const close = (await res.json()) as Close;
  if (!close.seal || !close.attestation) throw new Error("this Close has no proof or no attestation yet; try again after 12:00 UTC");
  console.log(`The Close of ${close.day}: ${close.rows.length} rows, proof stamped on ${close.seal.day}`);

  // 1. The day's proof, checked as `npm run verify` checks it.
  const { proof, ots } = await fetchSeal(close.seal.day);
  const checks = checkSeal(proof, ots, close.seal.day);
  for (const c of checks) console.log(`  ${mark(c.ok)} ${c.name.padEnd(9)} ${c.detail}`);
  const sameDigest = proof.digest_sha256 === close.seal.digest_sha256;
  console.log(`  ${mark(sameDigest)} close     the Close names the same digest`);

  // 2. The attestation on Base.
  const client = createPublicClient({ chain: base, transport: http(process.env.BASE_RPC_URL ?? "https://mainnet.base.org") });
  const a = await client.readContract({ address: EAS, abi: easAbi, functionName: "getAttestation", args: [close.attestation.uid] });
  const schema = await client.readContract({ address: SCHEMA_REGISTRY, abi: registryAbi, functionName: "getSchema", args: [a.schema] });
  const fields = parseAbiParameters(schema.schema);
  const values = decodeAbiParameters(fields, a.data);
  const decoded = Object.fromEntries(fields.map((f, i) => [f.name ?? `field${i}`, values[i]])) as Record<string, unknown>;

  const digestOnBase = String(decoded.sealDigest ?? "").replace(/^0x/, "");
  const tickers = ((decoded.tickers as Hex[] | undefined) ?? []).map((t) => hexToString(t, { size: 32 }).replace(/\0+$/, ""));
  const valuesE6 = (decoded.valuesE6 as bigint[] | undefined) ?? [];
  const rowsMatch = close.rows.filter((r) => {
    const i = tickers.indexOf(r.ticker);
    return i >= 0 && r.value != null && valuesE6[i] === BigInt(Math.round(r.value * 1e6));
  }).length;

  console.log(`\nEAS on Base, attestation ${close.attestation.uid}`);
  console.log(`  schema    ${schema.schema}`);
  console.log(`  attester  ${a.attester}, made ${new Date(Number(a.time) * 1000).toISOString()}`);
  console.log(`  ${mark(!a.revocable && a.revocationTime === 0n)} revocable ${a.revocable ? "yes" : "no"}, revoked ${a.revocationTime === 0n ? "no" : "yes"}`);
  console.log(`  ${mark(digestOnBase === proof.digest_sha256)} digest    the attestation holds ${digestOnBase}`);
  console.log(`  ${mark(rowsMatch === close.rows.length)} rows      ${rowsMatch} of ${close.rows.length} Close rows match the attestation`);

  console.log(`\nFinish on Bitcoin: npm run verify -- ${close.seal.day}, then ots verify proofs/tickerz-seal-${close.seal.day}.json.ots`);
  const ok = checks.every((c) => c.ok) && sameDigest && digestOnBase === proof.digest_sha256 && rowsMatch === close.rows.length;
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
