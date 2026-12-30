/** The contracts, compiled with solc and run in the ethereumjs EVM inside this process. */
import { createVM } from "@ethereumjs/vm";
import { createAccount, createAddressFromString } from "@ethereumjs/util";
import { decodeErrorResult, decodeFunctionResult, encodeDeployData, encodeFunctionData, bytesToHex, hexToBytes, type Abi, type Hex } from "viem";
import { compile, contract, CONTRACTS } from "../build.mjs";

const all = { ...compile(["@pythnetwork/pyth-sdk-solidity/PythAggregatorV3.sol", "test/ConditionalTokens.sol", "test/OracleAggregator.sol", "test/Harness.sol"]), ...Object.fromEntries(CONTRACTS.map((n: string) => [n, contract(n)])) };
export const built = all as Record<string, { abi: Abi; bytecode: Hex; size: number }>;
const FROM = "0x00000000000000000000000000000000000000aa";
/** Every error any of the contracts can raise, so one that crosses a contract still has its name. */
const errors = Object.values(built).flatMap((c) => c.abi.filter((x) => x.type === "error")) as Abi;

export async function chain() {
  const vm = await createVM();
  const clock = { now: 1_800_000_000n };
  const run = async (to: string | undefined, data: Hex, value = 0n) => {
    const block = { header: { number: 0n, coinbase: createAddressFromString(`0x${"00".repeat(20)}`), timestamp: clock.now, difficulty: 0n, prevRandao: new Uint8Array(32), gasLimit: 40_000_000n, baseFeePerGas: undefined, slotNumber: undefined, getBlobGasPrice: () => undefined } };
    return vm.evm.runCall({ block, caller: createAddressFromString(FROM), to: to ? createAddressFromString(to) : undefined, gasLimit: 16_000_000n, data: hexToBytes(data), value });
  };
  const deploy = async (name: string, args: unknown[] = []) => {
    const { abi, bytecode } = built[name]!;
    const made = await run(undefined, encodeDeployData({ abi, bytecode, args }));
    const back = bytesToHex(made.execResult.returnValue);
    if (made.execResult.exceptionError || !made.createdAddress) throw new Error(back === "0x" ? String(made.execResult.exceptionError?.error) : decodeErrorResult({ abi: errors, data: back }).errorName);
    const address = made.createdAddress.toString() as Hex;
    let gas = 0n, logs: { address: Hex; topics: Hex[]; data: Hex }[] = [];
    const call = async (functionName: string, a: unknown[] = [], value = 0n) => {
      const r = await run(address, encodeFunctionData({ abi, functionName, args: a }), value);
      gas = r.execResult.executionGasUsed;
      logs = (r.execResult.logs ?? []).map(([a, topics, d]) => ({ address: bytesToHex(a), topics: topics.map((t) => bytesToHex(t)), data: bytesToHex(d) }));
      const data = bytesToHex(r.execResult.returnValue);
      if (r.execResult.exceptionError) throw new Error(data === "0x" ? `evm:${String(r.execResult.exceptionError.error)}` : decodeErrorResult({ abi: errors, data }).errorName);
      return decodeFunctionResult({ abi, functionName, data }) as any;
    };
    return { address, call, gas: () => gas, logs: () => logs, deployGas: made.execResult.executionGasUsed };
  };
  /** Puts code at an address, as a real chain has the deterministic deployer. */
  const put = async (at: Hex, code: Hex) => { await vm.stateManager.putAccount(createAddressFromString(at), createAccount({ nonce: 1n })); await vm.stateManager.putCode(createAddressFromString(at), hexToBytes(code)); };
  /** One call as it is, with its answer and gas. */
  const send = async ({ to, data }: { to: Hex; data: Hex }) => {
    const { execResult: r } = await run(to, data), back = bytesToHex(r.returnValue);
    if (r.exceptionError) throw new Error(back === "0x" ? `evm:${String(r.exceptionError.error)}` : decodeErrorResult({ abi: errors, data: back }).errorName);
    return { data: back, gas: r.executionGasUsed };
  };
  return { deploy, clock, put, send };
}
