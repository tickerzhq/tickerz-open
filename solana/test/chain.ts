/** The compiled programs in a Solana VM inside the test process, with no network. */
import { readFileSync } from "node:fs";
import {
  AccountRole, address, appendTransactionMessageInstructions, createTransactionMessage, generateKeyPairSigner, getTransactionEncoder, lamports, pipe,
  setTransactionMessageFeePayerSigner, signTransactionMessageWithSigners, type Instruction, type KeyPairSigner,
} from "@solana/kit";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";
import { PROGRAM, VAULT, base58, type Ix } from "../carry.ts";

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
    const message = pipe(createTransactionMessage({ version: "legacy" }), (m) => setTransactionMessageFeePayerSigner(by, m), (m) => svm.setTransactionMessageLifetimeUsingLatestBlockhash(m), (m) => appendTransactionMessageInstructions(list, m));
    const tx = await signTransactionMessageWithSigners(message);
    const size = getTransactionEncoder().encode(tx).length;
    const r = svm.sendTransaction(tx);
    svm.expireBlockhash();
    if (r instanceof FailedTransactionMetadata) return { ok: false as const, size, why: `${r.toString()} ${r.meta().logs().join("\n")}`, units: 0 };
    return { ok: true as const, size, why: "", units: Number(r.computeUnitsConsumed()) };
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
export const period = (d: Buffer): Held[] => Array.from({ length: d.readUInt32LE(68) }, (_, k) => numberAt(d, 72 + k * NUMBER));
export const newest = (d: Buffer) => ({ newest: { periodStart: Number(d.readBigInt64LE(60)), ...numberAt(d, 68) }, recounted: { periodStart: Number(d.readBigInt64LE(204)), ...numberAt(d, 212) } });
/** An account written as it stands, for the tokens a test starts with. */
export const place = (c: Chain, at: string, owner: string, data: Uint8Array) =>
  c.svm.setAccount({ address: address(at), programAddress: address(owner), data, executable: false, lamports: lamports(1_000_000_000n), space: BigInt(data.length) });
export const randomAddress = () => base58(crypto.getRandomValues(new Uint8Array(32)));
