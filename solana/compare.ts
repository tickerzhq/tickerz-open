/**
 * Is the program on Solana mainnet the source in this folder?
 *
 *   cd solana && cargo-build-sbf && cd .. && npx tsx solana/compare.ts solana/target/deploy/tickerz_oracle.so
 *
 * A build carries the path of the machine that made it and orders its functions by names made from that path, so two
 * machines rarely give the same bytes. This compares function by function: order and addresses are left out, every
 * instruction, register, offset and small constant is kept. It prints what differs and never calls a near match a match.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

/** The account that holds the bytes of program 838cdWMpb2WeAT4stt7rgaBcwEcJh5ziS9P9RKLeTw7o. */
export const PROGRAM_DATA = "5JBmTnDFHVQdknAfCvwLHTMeZaHLNhnhWCj7XmojKTni";
const HEADER = 45; // the loader's own fields, before the program

/** A built program's instructions, and where its data lies once loaded: the one place a loaded address can point. */
export type Program = { text: Buffer; data: { from: bigint; to: bigint } };
export function read(elf: Buffer): Program {
  if (elf.readUInt32BE(0) !== 0x7f454c46) throw new Error("not a built program");
  const at = Number(elf.readBigUInt64LE(40)), size = elf.readUInt16LE(58), count = elf.readUInt16LE(60), names = elf.readUInt16LE(62);
  const field = (i: number, f: number) => elf.readBigUInt64LE(at + i * size + f);
  const strings = Number(field(names, 24));
  const section = (name: string) => {
    for (let i = 0; i < count; i++) {
      const n = strings + elf.readUInt32LE(at + i * size);
      if (elf.toString("latin1", n, elf.indexOf(0, n)) === name) return { loaded: field(i, 16), offset: Number(field(i, 24)), length: Number(field(i, 32)) };
    }
    throw new Error(`no ${name} section`);
  };
  const text = section(".text"), data = section(".rodata");
  return { text: elf.subarray(text.offset, text.offset + text.length), data: { from: data.loaded, to: data.loaded + BigInt(data.length) } };
}

const WIDE = 0x18; // load a 64-bit constant: two slots
const CALL = 0x85;

/** Every function as text. The target of a call and an address in the program's own data are left out, as both move with
 * the layout. Every other number is kept. */
export function functionsOf({ text, data }: Program): string[] {
  const n = text.length / 8;
  const op = (i: number) => text.readUInt8(i * 8);
  const own = (i: number) => op(i) === CALL && text.readUInt8(i * 8 + 1) >> 4 === 1; // a call to another function here
  const starts = new Set([0]);
  for (let i = 0; i < n; i += op(i) === WIDE ? 2 : 1) if (own(i)) starts.add(i + 1 + text.readInt32LE(i * 8 + 4));
  const at = [...starts].filter((s) => s >= 0 && s < n).sort((a, b) => a - b);
  return at.map((s, k) => {
    const out: string[] = [];
    for (let i = s; i < (at[k + 1] ?? n); i += op(i) === WIDE ? 2 : 1) {
      const head = text.toString("hex", i * 8, i * 8 + 4);
      if (op(i) === WIDE) {
        const v = BigInt(text.readUInt32LE(i * 8 + 4)) | (BigInt(text.readUInt32LE(i * 8 + 12)) << 32n);
        out.push(`${head} ${v >= data.from && v < data.to ? "address" : v}`);
      } else out.push(own(i) ? `${head} call` : text.toString("hex", i * 8, i * 8 + 8));
    }
    return out.join("\n");
  });
}

/** What `a` holds beyond `b`, each thing counted as often as it comes up. */
function beyond(a: readonly string[], b: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const x of b) left.set(x, (left.get(x) ?? 0) + 1);
  return a.filter((x) => {
    const n = left.get(x) ?? 0;
    if (n) left.set(x, n - 1);
    return !n;
  });
}

/** The functions the two share, and the instructions left over on each side once every instruction is paired. */
export type Compared = { functions: [number, number]; same: number; instructions: number; onlyFirst: string[]; onlySecond: string[] };
export function compare(first: Program, second: Program): Compared {
  const a = functionsOf(first), b = functionsOf(second);
  const lines = (fs: readonly string[]) => fs.flatMap((f) => f.split("\n"));
  return { functions: [a.length, b.length], same: a.length - beyond(a, b).length, instructions: lines(a).length, onlyFirst: beyond(lines(a), lines(b)), onlySecond: beyond(lines(b), lines(a)) };
}

async function main(file: string) {
  const rpc = process.env.SOLANA_RPC ?? "https://api.mainnet-beta.solana.com";
  const res = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [PROGRAM_DATA, { encoding: "base64" }] }) });
  const body = (await res.json()) as { result?: { value?: { data: [string, string] } | null } };
  const data = body.result?.value?.data[0];
  if (!data) throw new Error(`${rpc} gave no program (${res.status})`);
  const chain = Buffer.from(data, "base64").subarray(HEADER), mine = readFileSync(file);
  const padded = Buffer.concat([mine, Buffer.alloc(Math.max(0, chain.length - mine.length))]);
  if (padded.equals(chain)) return console.log("The same bytes as mainnet.");
  const c = compare(read(chain), read(mine));
  console.log(`Not the same bytes. ${c.same} of ${c.functions[0]} functions on mainnet are the same here, and ${c.instructions - c.onlyFirst.length} of ${c.instructions} instructions.`);
  for (const x of c.onlyFirst) console.log(`  only on mainnet: ${x}`);
  for (const x of c.onlySecond) console.log(`  only here: ${x}`);
  process.exitCode = 1;
}

if (import.meta.url === `file://${path.resolve(process.argv[1] ?? "")}`) {
  const file = process.argv[2];
  if (!file) throw new Error("name the built program: npx tsx solana/compare.ts solana/target/deploy/tickerz_oracle.so");
  await main(file);
}
