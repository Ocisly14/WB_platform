import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePriceStrategyInput, parsePriceStrategy } from "../../../mcp_tools/trading/strategy/priceStrategy.ts";
import type { StoredStrategy } from "../persistence/strategyStore.ts";
import { activateEligiblePhases, cancelOcoPeers, nextStrategyStatus, recordPhaseFill } from "../strategyWorkflow.ts";

function workflowStrategy(): StoredStrategy {
  const dsl = parsePriceStrategy(normalizePriceStrategyInput({
    name: "Entry with OCO exits",
    symbol: "AAPL",
    phases: [
      { id: "entry", name: "Entry", condition: { type: "absolute_threshold", direction: "down", price: 180 }, action: { side: "BUY", size: { type: "fixed_quote_usd", value: 500 } }, recurrence: { mode: "one_shot" } },
      { id: "take-profit", name: "Take profit", depends_on: ["entry"], activate_on: "first_fill", price_anchor: { type: "phase_fill", phase_id: "entry" }, cancel_group: "exit", condition: { type: "relative_change", direction: "up", pct: 10 }, action: { side: "SELL", size: { type: "pct_of_position", value: 100 } }, recurrence: { mode: "one_shot" } },
      { id: "stop-loss", name: "Stop loss", depends_on: ["entry"], activate_on: "first_fill", price_anchor: { type: "phase_fill", phase_id: "entry" }, cancel_group: "exit", condition: { type: "trailing_stop", direction: "down", pct: 8 }, action: { side: "SELL", size: { type: "pct_of_position", value: 100 } }, recurrence: { mode: "one_shot" } },
    ],
  }));
  return { id: "strategy-1", owner: "test", symbol: "AAPL", status: "active", created_at: new Date(0).toISOString(), dsl };
}

test("a predecessor fill activates dependent phases and seeds their price anchors", () => {
  const strategy = workflowStrategy();
  const entry = strategy.dsl.phases[0]!;
  entry.status = "completed";
  recordPhaseFill(entry, { execution_id: "fill-entry", price: 100, quantity: 5, side: "BUY", at: new Date(0).toISOString() });

  assert.deepEqual(activateEligiblePhases(strategy), ["take-profit", "stop-loss"]);
  assert.equal(strategy.dsl.phases[1]!.status, "active");
  const takeProfitTrigger = strategy.dsl.phases[1]!.condition;
  const stopLossTrigger = strategy.dsl.phases[2]!.condition;
  assert.equal(takeProfitTrigger.type, "relative_change");
  assert.equal(stopLossTrigger.type, "trailing_stop");
  if (takeProfitTrigger.type === "relative_change") assert.equal(takeProfitTrigger.reference_price, 100);
  if (stopLossTrigger.type === "trailing_stop") assert.equal(stopLossTrigger.reference_price, 100);
});

test("a filled OCO exit cancels its peer", () => {
  const strategy = workflowStrategy();
  const entry = strategy.dsl.phases[0]!;
  entry.status = "completed";
  recordPhaseFill(entry, { execution_id: "fill-entry", price: 100, quantity: 5, side: "BUY", at: new Date(0).toISOString() });
  activateEligiblePhases(strategy);
  const takeProfit = strategy.dsl.phases[1]!;
  takeProfit.status = "completed";

  assert.deepEqual(cancelOcoPeers(strategy, takeProfit), ["stop-loss"]);
  assert.equal(strategy.dsl.phases[2]!.status, "cancelled");
  assert.equal(nextStrategyStatus(strategy), "completed");
});

test("a price anchor reaches an anchorable leaf nested inside a condition tree", () => {
  // The schema admits `price_anchor` whenever some leaf can use it, so an exit
  // written as `any(relative_change, absolute_threshold)` is a legal plan.
  // Reading only the root node would leave the phase waiting for ever, with
  // nothing in the record to say why.
  const strategy = {
    id: "s", owner: "u", symbol: "NVDA", status: "active", created_at: "2026-08-14T13:00:00Z",
    dsl: { name: "t", symbol: "NVDA", mode: "paper", phases: [
      { id: "entry", name: "Entry", status: "completed", depends_on: [], activate_on: "phase_completed",
        condition: { type: "absolute_threshold", direction: "down", price: 100 },
        action: { side: "BUY", size: { type: "fixed_base_qty", value: 5 }, order_type: "market", max_slippage_bps: 50 },
        recurrence: { mode: "one_shot", reanchor: false, trigger_count: 1 },
        last_fill: { execution_id: "e1", price: 98.5, quantity: 5, side: "BUY", at: "2026-08-14T14:00:00Z" } },
      { id: "exit", name: "Exit", status: "waiting", depends_on: ["entry"], activate_on: "first_fill",
        price_anchor: { type: "phase_fill", phase_id: "entry" },
        condition: { type: "any", conditions: [
          { type: "relative_change", direction: "up", pct: 6 },
          { type: "absolute_threshold", direction: "up", price: 500 },
        ] },
        action: { side: "SELL", size: { type: "pct_of_position", value: 100 }, order_type: "market", max_slippage_bps: 50 },
        recurrence: { mode: "one_shot", reanchor: false, trigger_count: 0 } },
    ] },
  } as unknown as StoredStrategy;

  const activated = activateEligiblePhases(strategy);
  assert.deepEqual(activated, ["exit"], "the anchored phase must activate, not stall in waiting");
  const arms = (strategy.dsl.phases[1]!.condition as unknown as { conditions: { type: string; reference_price?: number }[] }).conditions;
  const anchored = arms.find((arm) => arm.type === "relative_change");
  assert.equal(anchored?.reference_price, 98.5, "the anchor is the actual fill price");
});
