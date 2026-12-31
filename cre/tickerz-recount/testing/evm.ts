/*
 * Contracts compiled with solc and run in the ethereumjs EVM inside this process. SIMULATED: there is no chain, no
 * block and no gas price here, and the forwarder is Chainlink's source compiled by us, not their deployed one.
 */
import { createVM } from "@ethereumjs/vm";
import { createAddressFromString } from "@ethereumjs/util";
import solc from "solc";
import { decodeErrorResult, decodeFunctionResult, encodeDeployData, encodeFunctionData, hexToBytes, bytesToHex, type Abi, type Hex } from "viem";
import { read } from "./reports";

export type Compiled = { abi: Abi; bytecode: Hex; warnings: string[] };

/** Compile one contract. `folder` is where its imports are read from, and `remap` moves an import's prefix, as Foundry does. */
async function build(file: string, name: string, folder = "", remap: [string, string] = ["", ""]): Promise<Compiled> {
  const sources: Record<string, { content: string }> = {};
  const add = async (path: string): Promise<void> => {
    if (sources[path]) return;
    const content = await read(folder + (remap[0] && path.startsWith(remap[0]) ? remap[1] + path.slice(remap[0].length) : path));
    sources[path] = { content };
    for (const [, to] of content.matchAll(/^import [^"]*"([^"]+)";/gm)) {
      await add(to.startsWith(".") ? new URL(to, `file:///${path}`).pathname.slice(1) : to);
    }
  };
  await add(file);
  const input = {
    language: "Solidity",
    sources,
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun", outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const problems = (out.errors ?? []) as { severity: string; formattedMessage: string }[];
  const errors = problems.filter((e) => e.severity === "error");
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join("\n"));
  const c = out.contracts[file][name];
  return { abi: c.abi, bytecode: `0x${c.evm.bytecode.object}`, warnings: problems.map((e) => e.formattedMessage) };
}
export const compile = () => build("contracts/RecountConsumer.sol", "RecountConsumer");
/** Chainlink's own forwarder, from its public source. testing/forwarder/LICENSE says which commit. */
export const compileForwarder = () => build("v1/KeystoneForwarder.sol", "KeystoneForwarder", "testing/forwarder/");

/** The market in the Chainlink template next door, compiled with the remapping in its foundry.toml. */
export const compileMarket = () =>
  build("src/OfficialNumberMarket.sol", "OfficialNumberMarket", "../official-number-market/official-number-market-ts/contracts/evm/",
    ["@openzeppelin/contracts/", "src/vendor/openzeppelin/"]);

export type Call = { ok: boolean; error: string; args: readonly unknown[]; result: unknown; logs: number; gas: bigint };

export async function deploy(abi: Abi, bytecode: Hex, args: unknown[], from: Hex, vm?: Awaited<ReturnType<typeof createVM>>) {
  vm ??= await createVM();
  const made = await vm.evm.runCall({ caller: createAddressFromString(from), data: hexToBytes(encodeDeployData({ abi, bytecode, args })), gasLimit: 10_000_000n });
  if (made.execResult.exceptionError || !made.createdAddress) {
    const data = bytesToHex(made.execResult.returnValue);
    throw new Error(`deploy failed: ${data === "0x" ? made.execResult.exceptionError?.error : decodeErrorResult({ abi, data }).errorName}`);
  }
  const to = made.createdAddress;
  const { evm } = vm;
  /** The block's time, in seconds: the only thing in a block the contracts here read. */
  const clock = { now: 0n };
  const call = async (caller: Hex, functionName: string, callArgs: unknown[] = []): Promise<Call> => {
    const block = { header: { number: 0n, coinbase: createAddressFromString(`0x${"00".repeat(20)}`), timestamp: clock.now, difficulty: 0n, prevRandao: new Uint8Array(32), gasLimit: 30_000_000n, baseFeePerGas: undefined, slotNumber: undefined, getBlobGasPrice: () => undefined } };
    const r = await evm.runCall({
      block,
      caller: createAddressFromString(caller), to, gasLimit: 5_000_000n,
      data: hexToBytes(encodeFunctionData({ abi, functionName, args: callArgs })),
    });
    const back = bytesToHex(r.execResult.returnValue), logs = r.execResult.logs?.length ?? 0, gas = r.execResult.executionGasUsed;
    if (r.execResult.exceptionError) {
      const e = back === "0x" ? { errorName: String(r.execResult.exceptionError.error), args: [] } : decodeErrorResult({ abi, data: back });
      return { ok: false, error: e.errorName, args: e.args ?? [], result: undefined, logs: 0, gas };
    }
    return { ok: true, error: "", args: [], result: decodeFunctionResult({ abi, functionName, data: back }), logs, gas };
  };
  return { address: to.toString() as Hex, call, clock, vm };
}
