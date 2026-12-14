import test from "node:test";
import assert from "node:assert/strict";
import { Dispatcher } from "../dispatcher.ts";
import { SessionState } from "../sessionState.ts";
import { SubagentRegistry, SubagentRuntime } from "../subagent.ts";
import { ModelRouter } from "../../infra/llm/provider.ts";
import type { GenerateResult, LlmProvider } from "../../infra/llm/provider.ts";
import { McpToolRegistry, runKey, type ToolExecutionContext } from "../../../mcp_tools/toolRegistry.ts";

/**
 * A continuation round is the same conversation: when an agent runs out of step
 * budget and the orchestrator dispatches a follow-up into the same thread, the
 * tools' run state (a working set, a draft decision) must still be there.
 *
 * It was not: `runKey` fell back to the taskId, every round is a new task, and
 * the MSFT DCF e2e spent two whole rounds rebuilding a unification draft the
 * previous round had already written. Continuity is the thread, so the key is
 * the thread.
 */
test("a tool's run state key survives a continuation round in the same thread", async () => {
  const captured: ToolExecutionContext[] = [];
  const subagents = new SubagentRegistry();
  subagents.register({ name: "market_data", description: "d", modelClass: "MEDIUM", defaultTools: ["probe"],
    systemPrompt: { system: "", prompt: "" } });
  const tools = new McpToolRegistry();
  tools.register({ name: "probe", description: "d", category: "non_trading", inputSchema: { type: "object" },
    execute: async (_input, context) => { captured.push(context); return { summary: "ok" }; } });

  let calls = 0;
  const provider: LlmProvider = {
    name: "stub",
    async generate(): Promise<GenerateResult> {
      const metrics = { tokens_in: 1, tokens_out: 1, ms: 0, model_class: "MEDIUM" as const, provider: "stub" };
      return calls++ % 2 === 0
        ? { text: "", toolCalls: [{ name: "probe", input: {} }], metrics }
        : { text: "", toolCalls: [{ name: "finish", input: { summary: "done" } }], metrics };
    },
  };

  const state = new SessionState("room_1", new Date().toISOString());
  state.beginTurn("go");
  const dispatcher = new Dispatcher("room_1", subagents,
    new SubagentRuntime(new ModelRouter(provider), tools), tools, state, "agent-1");

  await dispatcher.dispatch([{ agent: "market_data", task: "round one" }]);
  await dispatcher.dispatch([{ agent: "market_data", task: "round two", thread: "room_1:market_data:1" }]);

  assert.equal(captured.length, 2, "one probe call per round");
  const [first, second] = captured as [ToolExecutionContext, ToolExecutionContext];
  assert.notEqual(first.taskId, second.taskId, "each round is its own task");
  assert.equal(runKey(first), runKey(second), "run state keyed by the thread survives the round boundary");
});
