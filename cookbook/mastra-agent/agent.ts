/**
 * A Mastra agent that answers with Tickerz numbers. Mastra's MCP client connects to https://tickerz.com/mcp (no key).
 *
 *   cd cookbook/mastra-agent && npm ci
 *   ANTHROPIC_API_KEY=... node agent.ts "Did the US add 165,000 jobs in October 2026?"
 *
 * MODEL picks any model Mastra knows, such as openai/gpt-6.2-astra with OPENAI_API_KEY.
 */
import { Agent } from "@mastra/core/agent";
import { MCPClient } from "@mastra/mcp";

const question = process.argv.slice(2).join(" ") || "Did the US add 165,000 jobs in October 2026?";

const mcp = new MCPClient({ id: "tickerz", servers: { tickerz: { url: new URL("https://tickerz.com/mcp") } } });

try {
  const { tools, errors } = await mcp.listToolsWithErrors();
  if (errors.tickerz) throw new Error(`Could not reach Tickerz: ${errors.tickerz}`);

  // Three tools that only read. The full list also has one that writes, name_a_number, so it stays out.
  const { tickerz_number, tickerz_check_number, tickerz_get_rule } = tools;

  const agent = new Agent({
    id: "tickerz-agent",
    name: "Tickerz agent",
    model: process.env.MODEL ?? "anthropic/claude-sonnet-5-5",
    instructions: `Answer with Tickerz numbers, never from memory.
If the question states a number, call tickerz_check_number with that number as claim, the subject as question and the
period. Say whether it matches, and if it was revised after it was first published.
Otherwise call tickerz_number. If the status is which_index and closest counts what was asked, answer with closest and say
what it counts. If it counts something else, name the candidates and ask which one is meant.
Lead with the number, its unit and its period. Name the source, and link the page the tool returned.
If the period asked for is not on file, name the one you have. Leave out settlement unless asked.
Never give advice.`,
    tools: { tickerz_number, tickerz_check_number, tickerz_get_rule },
  });

  const answer = await agent.generate(question, { maxSteps: 8 });
  for (const call of answer.toolCalls) console.log(`[tool] ${call.payload.toolName} ${JSON.stringify(call.payload.args)}`);
  // The last step is the answer. answer.text also holds notes the model wrote between tool calls.
  console.log(answer.steps.at(-1)?.text || answer.text);
} finally {
  await mcp.disconnect();
}
