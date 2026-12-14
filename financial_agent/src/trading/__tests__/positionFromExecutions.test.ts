import { test } from "node:test";
import assert from "node:assert/strict";
import { positionFromExecutions } from "../strategyExecutor.ts";
import type { ExecutionLogEntry } from "../persistence/strategyStore.ts";

function fill(side: "BUY" | "SELL", quantity: number, fillPrice: number): ExecutionLogEntry {
  return {
    ts: "2026-08-14T14:00:00Z",
    strategy_id: "strat-x",
    phase_id: "p",
    phase_name: "p",
    execution_id: `exec-${side}-${quantity}-${fillPrice}`,
    order_result: { side, quantity, fill_price: fillPrice },
  };
}

test("buys move the weighted average, sells reduce quantity and leave it", () => {
  const position = positionFromExecutions([fill("BUY", 10, 100), fill("BUY", 10, 110), fill("SELL", 5, 120)]);
  assert.equal(position.qty, 15);
  assert.equal(position.avg_cost_usd, 105);
});

test("a flat position resets its average, matching the paper book", () => {
  const position = positionFromExecutions([fill("BUY", 10, 100), fill("SELL", 10, 120)]);
  assert.equal(position.qty, 0);
  assert.equal(position.avg_cost_usd, 0);
});

test("entries without a numeric fill are skipped, and qty never goes negative", () => {
  const blocked: ExecutionLogEntry = {
    ts: "2026-08-14T14:00:00Z",
    strategy_id: "strat-x",
    phase_id: "p",
    phase_name: "p",
    execution_id: "exec-blocked",
    order_result: { side: "BUY", blocked: true },
  };
  const position = positionFromExecutions([blocked, fill("SELL", 5, 90), fill("BUY", 3, 100)]);
  assert.equal(position.qty, 3);
  assert.equal(position.avg_cost_usd, 100);
});
