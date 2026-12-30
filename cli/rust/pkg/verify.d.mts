export type Check = { id: string; status: "pass" | "fail" | "skip"; detail: string };
export type Verdict = { ok: boolean; anchored: boolean; checks: Check[] };
type Options = { rule_hash?: string; close_key?: string; require?: readonly string[]; offline?: boolean };
type Question = Options & { receipt: unknown; now?: number; answers?: Record<string, [number, string] | []> };
export function load(source: Response | BufferSource | Promise<Response | BufferSource>): Promise<{
  ask(question: Question): Verdict & { wants: string[] };
  verify(receipt: unknown, options?: Options & { get?: (url: string) => Promise<{ status: number; text: string }> }): Promise<Verdict>;
}>;
