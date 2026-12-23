/*
 * RecountConsumer.sol, compiled with solc and run in the ethereumjs EVM inside this process. SIMULATED: there is no
 * chain, no block, no gas price and no Chainlink forwarder here. The test's own address plays the forwarder.
 */
import { createVM } from "@ethereumjs/vm";
import { createAddressFromString } from "@ethereumjs/util";
import solc from "solc";
import { decodeErrorResult, decodeFunctionResult, encodeDeployData, encodeFunctionData, hexToBytes, bytesToHex, type Abi, type Hex } from "viem";
import { read } from "./reports";

export async function compile(): Promise<{ abi: Abi; bytecode: Hex; warnings: string[] }> {
  const input = {
    language: "Solidity",
    sources: { "RecountConsumer.sol": { content: await read("contracts/RecountConsumer.sol") } },
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun", outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const problems = (out.errors ?? []) as { severity: string; formattedMessage: string }[];
  const errors = problems.filter((e) => e.severity === "error");
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join("\n"));
  const c = out.contracts["RecountConsumer.sol"].RecountConsumer;
  return { abi: c.abi, bytecode: `0x${c.evm.bytecode.object}`, warnings: problems.map((e) => e.formattedMessage) };
}

export type Call = { ok: boolean; error: string; args: readonly unknown[]; result: unknown; logs: number; gas: bigint };

export async function deploy(abi: Abi, bytecode: Hex, args: unknown[], from: Hex) {
  const vm = await createVM();
  const made = await vm.evm.runCall({ caller: createAddressFromString(from), data: hexToBytes(encodeDeployData({ abi, bytecode, args })), gasLimit: 10_000_000n });
  if (made.execResult.exceptionError || !made.createdAddress) {
    const data = bytesToHex(made.execResult.returnValue);
    throw new Error(`deploy failed: ${data === "0x" ? made.execResult.exceptionError?.error : decodeErrorResult({ abi, data }).errorName}`);
  }
  const to = made.createdAddress;
  const call = async (caller: Hex, functionName: string, callArgs: unknown[] = []): Promise<Call> => {
    const r = await vm.evm.runCall({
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
  return { address: to.toString() as Hex, call };
}
