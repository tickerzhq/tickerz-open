/*
 * Ten simulated nodes. CRE's test runtime and local simulator run one node, so neither can show a disagreement.
 * This runs the real handler once per node in the SDK's test runtime, each node with its own view of the network, keeps
 * the answer each one would send into consensus, and applies the documented rule for identical aggregation: a value
 * needs a Byzantine quorum of nodes with the exact same bytes, otherwise the workflow's default comes out.
 *
 * SIMULATED: the quorum rule is our copy of a documented one, not Chainlink's running code. It is
 * floor((n + f) / 2) + 1, from chainlink-common v0.12.2 pkg/aggregation/quorum.go. With n = 10 and f = 3 it is 7.
 */
import { toBinary } from "@bufbuild/protobuf";
import { anyPack, anyUnpack } from "@bufbuild/protobuf/wkt";
import { Value } from "@chainlink/cre-sdk";
import { SDK_PB, VALUES_PB } from "@chainlink/cre-sdk/pb";
import { getTestCapabilityHandler, HttpActionsMock, newTestRuntime, registerTestCapability } from "@chainlink/cre-sdk/test";
import { onSchedule, type Answer, type Config } from "../workflow";
import type { Verdict } from "../verdict";

export const N = 10;
export const F = 3;
export const quorum = (n: number, f: number) => Math.floor((n + f) / 2) + 1;

/** What one node meets. `null` is a request that failed or ran out of time. `silent` is a node that sends nothing. */
export type Node = { report: string | null; source: string | null; settlement?: string | null; lie?: (v: Verdict) => Verdict; silent?: boolean };

export type Outcome = { answer: Answer; answers: (Verdict | null)[]; agreed: number };

type Simple = ReturnType<typeof unpack>;
const unpack = (payload: unknown) => anyUnpack(payload as Parameters<typeof anyUnpack>[0], SDK_PB.SimpleConsensusInputsSchema)!;

export function runDon(config: Config, nodes: Node[], now: Date): Outcome {
  let answerWith: ((input: Simple) => VALUES_PB.Value) | null = null;
  if (getTestCapabilityHandler("consensus@1.0.0-alpha")) throw new Error("one DON per test");
  registerTestCapability("consensus@1.0.0-alpha", (req) => {
    if (req.method !== "Simple") throw new Error(`the simulated DON does not do ${req.method}`);
    return { response: { case: "payload", value: anyPack(VALUES_PB.ValueSchema, answerWith!(unpack(req.payload))) } };
  });
  const http = HttpActionsMock.testInstance();
  const run = () => JSON.parse(onSchedule(newTestRuntime<Config>(null, { timeProvider: () => now.getTime() }, config))) as Answer;

  // First, every node on its own. What it would send is caught at the door of consensus.
  const sent: (VALUES_PB.Value | null)[] = nodes.map((node) => {
    http.sendRequest = (req) => {
      const body = !req.url.startsWith(config.api) ? node.source : req.url.includes("/build?") ? node.settlement : node.report;
      if (body == null) throw new Error("request timed out");
      return { statusCode: 200, body: Buffer.from(body, "utf8").toString("base64"), headers: {} };
    };
    let mine: VALUES_PB.Value | null = null;
    answerWith = (input) => {
      if (input.observation.case !== "value") throw new Error(`a node threw: ${input.observation.value}`);
      mine = input.observation.value;
      return mine;
    };
    run();
    if (node.silent) return null;
    return node.lie ? Value.from(node.lie(Value.wrap(mine!).unwrap() as Verdict)).proto() : mine;
  });

  // Then the DON: the largest group of identical answers wins if it reaches the quorum, otherwise the default.
  const groups = new Map<string, { value: VALUES_PB.Value; size: number }>();
  for (const value of sent) {
    if (!value) continue;
    const key = Buffer.from(toBinary(VALUES_PB.ValueSchema, sortFields(value))).toString("hex");
    const g = groups.get(key) ?? { value, size: 0 };
    g.size++;
    groups.set(key, g);
  }
  const top = [...groups.values()].sort((a, b) => b.size - a.size)[0];
  const agreed = top?.size ?? 0;
  answerWith = (input) => {
    if (top && agreed >= quorum(nodes.length, F)) return top.value;
    if (!input.default) throw new Error("no quorum and no default");
    return input.default;
  };
  return { answer: run(), answers: sent.map((v) => (v ? (Value.wrap(v).unwrap() as Verdict) : null)), agreed };
}

/** A map has no order on the wire, so put its keys in one before comparing bytes. */
function sortFields(v: VALUES_PB.Value): VALUES_PB.Value {
  if (v.value.case !== "mapValue") return v;
  const fields = Object.fromEntries(Object.entries(v.value.value.fields).sort(([a], [b]) => (a < b ? -1 : 1)));
  return { ...v, value: { case: "mapValue", value: { ...v.value.value, fields } } };
}
