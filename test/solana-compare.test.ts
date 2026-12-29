/**
 * solana/compare.ts on small made-up programs, no network: order and addresses do not count, everything else does.
 * Run: npx tsx test/solana-compare.test.ts
 */
import assert from "node:assert/strict";
import { compare } from "../solana/compare.ts";

const slot = (op: number, regs: number, off: number, imm: number) => { const b = Buffer.alloc(8); b.writeUInt8(op, 0); b.writeUInt8(regs, 1); b.writeInt16LE(off, 2); b.writeInt32LE(imm, 4); return b; };
const wide = (v: bigint) => { const a = slot(0x18, 1, 0, 0), b = slot(0, 0, 0, 0); a.writeUInt32LE(Number(v & 0xffffffffn), 4); b.writeUInt32LE(Number(v >> 32n), 4); return Buffer.concat([a, b]); };
const exit = slot(0x95, 0, 0, 0);
const add = (n: number) => Buffer.concat([slot(0x07, 1, 0, n), exit]);
/** An entry that loads an address and a value and calls two functions, laid out in the order given. */
const program = (address: bigint, value: bigint, fs: [Buffer, Buffer], swapped = false) => {
  const size = 7, first = fs[0].length / 8, second = fs[1].length / 8;
  const at = swapped ? [size + second, size] as const : [size, size + first] as const;
  const entry = Buffer.concat([wide(address), wide(value), slot(0x85, 0x10, 0, at[0] - 5), slot(0x85, 0x10, 0, at[1] - 6), exit]);
  return { text: Buffer.concat([entry, ...(swapped ? [fs[1], fs[0]] : fs)]), data: { from: 0x100000000n, to: 0x100001000n } };
};

const base = program(0x100000100n, 1n << 40n, [add(1), add(2)]);
const moved = compare(base, program(0x1000000a0n, 1n << 40n, [add(1), add(2)], true));
assert.deepEqual([moved.functions, moved.same, moved.onlyFirst, moved.onlySecond], [[3, 3], 3, [], []], "another order and another address: the same program");

const constant = compare(base, program(0x100000100n, 1n << 41n, [add(1), add(2)]));
assert.deepEqual([constant.same, constant.onlyFirst.length, constant.onlySecond.length], [2, 1, 1], "a changed value is found");

// A number just past the data, or small, is a number: under 2^33 is not enough to call it an address.
for (const [a, b] of [[0xffffffffn, 0xfffffffen], [0x100001000n, 0x100001001n]] as const) {
  const c = compare(program(a, 0n, [add(1), add(2)]), program(b, 0n, [add(1), add(2)]));
  assert.deepEqual([c.same, c.onlyFirst.length], [2, 1], "a changed small number is found");
}

const logic = compare(base, program(0x100000100n, 1n << 40n, [add(1), add(3)]));
assert.deepEqual([logic.same, logic.onlyFirst, logic.onlySecond], [2, ["0701000002000000"], ["0701000003000000"]], "one changed instruction is found and named");

console.log("4 passed");
