/** The compiled programs in a Solana VM inside the test process, with no network. */
import { readFileSync } from "node:fs";
import {
  AccountRole, address, appendTransactionMessageInstructions, createTransactionMessage, generateKeyPairSigner, getTransactionEncoder, lamports, pipe,
  setTransactionMessageComputeUnitLimit, setTransactionMessageFeePayerSigner, setTransactionMessageLoadedAccountsDataSizeLimit, signTransactionMessageWithSigners, type Instruction, type KeyPairSigner,
} from "@solana/kit";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";
import { LIMITS, PROGRAM, RESOLVER, VAULT, base58, base58Decode, marketAddress, questionId, sha256, type Ix, type Question } from "../carry.ts";

const here = (path: string) => new URL(path, import.meta.url);
export const load = <T>(name: string): T => JSON.parse(readFileSync(here(`./fixtures/${name}.json`), "utf8")) as T;
export const BUILT = process.env.TICKERZ_NUMBERS_SO ?? here("../target/deploy/tickerz_numbers.so");

export type Chain = Awaited<ReturnType<typeof start>>;
/** @param now UTC seconds */
export async function start(now: number, program: Uint8Array = new Uint8Array(readFileSync(BUILT))) {
  const svm = new LiteSVM();
  svm.addProgram(address(PROGRAM), program);
  svm.addProgram(address(VAULT), new Uint8Array(readFileSync(here("./vendor/metadao/conditional_vault.so"))));
  const setTime = (t: number) => { const c = svm.getClock(); c.unixTimestamp = BigInt(t); svm.setClock(c); };
  setTime(now);
  const payer = await generateKeyPairSigner();
  svm.airdrop(payer.address, lamports(10_000_000_000n));

  async function send(ixs: Ix[], by: KeyPairSigner = payer) {
    const list: Instruction[] = ixs.map((i) => ({
      programAddress: address(i.program), data: i.data,
      accounts: i.accounts.map((a) => ({ address: address(a.address), role: a.signer ? AccountRole.WRITABLE_SIGNER : a.writable ? AccountRole.WRITABLE : AccountRole.READONLY })),
    }));
    const sign = (m: Parameters<typeof signTransactionMessageWithSigners>[0]) => signTransactionMessageWithSigners(m);
    let tx = await sign(pipe(createTransactionMessage({ version: "legacy" }), (m) => setTransactionMessageFeePayerSigner(by, m), (m) => svm.setTransactionMessageLifetimeUsingLatestBlockhash(m), (m) => appendTransactionMessageInstructions(list, m)));
    let size = getTransactionEncoder().encode(tx).length;
    // The VM does not check the size, and the network does.
    const large = size > 1232;
    if (large) {
      tx = await sign(pipe(
        createTransactionMessage({ version: 1 }), (m) => setTransactionMessageFeePayerSigner(by, m), (m) => svm.setTransactionMessageLifetimeUsingLatestBlockhash(m), (m) => appendTransactionMessageInstructions(list, m),
        (m) => setTransactionMessageComputeUnitLimit(LIMITS.computeUnits, m), (m) => setTransactionMessageLoadedAccountsDataSizeLimit(LIMITS.loadedAccountsBytes, m),
      ));
      size = getTransactionEncoder().encode(tx).length;
      if (size > 4096) throw new Error(`${size} bytes fit no transaction`);
    }
    const r = svm.sendTransaction(tx);
    svm.expireBlockhash();
    if (r instanceof FailedTransactionMetadata) return { ok: false as const, size, large, why: `${r.toString()} ${r.meta().logs().join("\n")}`, units: 0, logs: [] as string[] };
    return { ok: true as const, size, large, why: "", units: Number(r.computeUnitsConsumed()), logs: r.logs() };
  }
  const data = (a: string): Buffer | null => {
    const x = svm.getAccount(address(a));
    return x.exists ? Buffer.from(x.data) : null;
  };
  const rent = (a: string) => svm.getBalance(address(a)) ?? 0n;
  return { svm, payer, send, data, rent, setTime };
}

export type Held = { value: bigint; publishedAt: number; carriedAt: number; recountedAt: number; reportHash: string; replaces: string; ruleVersion: number; decimals: number; status: number; cadence: number; settleable: boolean };
export const NUMBER = 136;
export function numberAt(d: Buffer, i: number): Held {
  const time = (o: number) => Number(d.readBigInt64LE(i + o));
  return {
    value: d.readBigInt64LE(i), publishedAt: time(8), carriedAt: time(16), recountedAt: time(24), reportHash: d.toString("hex", i + 32, i + 64), replaces: d.toString("hex", i + 64, i + 96),
    ruleVersion: d.readUInt32LE(i + 128), decimals: d[i + 132], status: d[i + 133], cadence: d[i + 134], settleable: d[i + 135] === 1,
  };
}
/** What both accounts say they are of. */
export const about = (d: Buffer) => ({ ticker: d.toString("utf8", 8, 28).replace(/\0+$/, ""), ruleHash: d.toString("hex", 28, 60) });
export const period = (d: Buffer): Held[] => Array.from({ length: d.readUInt32LE(68) }, (_, k) => numberAt(d, 76 + k * NUMBER));
export const newest = (d: Buffer) => ({ newest: { periodStart: Number(d.readBigInt64LE(60)), ...numberAt(d, 68) }, recounted: { periodStart: Number(d.readBigInt64LE(204)), ...numberAt(d, 212) } });
/** An account written as it stands, for the tokens a test starts with. */
export const place = (c: Chain, at: string, owner: string, data: Uint8Array) =>
  c.svm.setAccount({ address: address(at), programAddress: address(owner), data, executable: false, lamports: lamports(1_000_000_000n), space: BigInt(data.length) });
/** A market on any question, sound or not: what the vault lets anyone open, and `openMarket` refuses to make. */
export const openAnyway = (q: Question, payer: string): Ix => ({
  program: VAULT, data: Uint8Array.from([...sha256(new Uint8Array(Buffer.from("global:initialize_question"))).slice(0, 8), ...questionId(q), ...base58Decode(RESOLVER, 32), 2]),
  accounts: [{ address: marketAddress(q), writable: true, signer: false }, { address: payer, writable: true, signer: true }, ...["11111111111111111111111111111111", "63vUM8JABqSBRiyxzaKF2mwe1m63DuYKB8EUsbukf3Vg", VAULT].map((address) => ({ address, writable: false, signer: false }))],
});
export const randomAddress = () => base58(crypto.getRandomValues(new Uint8Array(32)));
