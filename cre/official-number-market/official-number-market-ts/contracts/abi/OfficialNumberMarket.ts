/** The one function the workflow calls. The full ABI comes from compiling the contract. */
export const OFFICIAL_NUMBER_MARKET_ABI = [
  {
    type: "function",
    name: "canResolve",
    stateMutability: "view",
    inputs: [{ name: "id", type: "uint256" }, { name: "terms", type: "bytes32" }],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;
