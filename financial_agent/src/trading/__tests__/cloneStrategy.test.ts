import { test } from "node:test";
import assert from "node:assert/strict";
import { cloneStrategy, type StoredStrategy } from "../persistence/strategyStore.ts";
import type { PriceStrategyDSL, StrategyPhase } from "../../../mcp_tools/trading/strategy/priceStrategy.ts";

/** A cancelled two-phase strategy that actually ran: entry filled, its OCO
 *  peer was cancelled, trigger counts were consumed. Exactly the state a
 *  clone must NOT carry over. */
function ranAndCancelled(): StoredStrategy {
  const entry: StrategyPhase = {
    id: "entry",
    name: "Entry",
    status: "completed",
    depends_on: [],
    activate_on: "phase_completed",
    condition: { type: "absolute_threshold", direction: "up", price: 80 },
    action: { side: "BUY", size: { type: "fixed_base_qty", value: 10 }, order_type: "market" },
    recurrence: { mode: "one_shot", reanchor: false, trigger_count: 1 },
    last_fill: { quantity: 10, price: 80.5, ts: "2026-08-14T14:00:00Z" },
  } as unknown as StrategyPhase;
  const stop: StrategyPhase = {
    id: "stop",
    name: "Stop loss",
    status: "cancelled",
    depends_on: ["entry"],
    activate_on: "first_fill",
    cancel_group: "exit",
    condition: { type: "absolute_threshold", direction: "down", price: 72 },
    action: { side: "SELL", size: { type: "pct_of_position", value: 100 }, order_type: "market" },
    recurrence: { mode: "one_shot", reanchor: false, trigger_count: 0 },
    cancel_reason: "OCO group 'exit' filled through phase 'entry'",
  } as unknown as StrategyPhase;
  return {
    id: "strat-src",
    owner: "user",
    symbol: "RKLB",
    status: "cancelled",
    created_at: "2026-08-14T00:00:00Z",
    dsl: { name: "RKLB plan", symbol: "RKLB", mode: "paper", phases: [entry, stop] } as unknown as PriceStrategyDSL,
  };
}

test("cloneStrategy resets every phase to freshly-created state", () => {
  const copy = cloneStrategy(ranAndCancelled());

  const [entry, stop] = copy.dsl.phases;
  // Same rule as creation: active at the front, waiting behind dependencies.
  assert.equal(entry!.status, "active");
  assert.equal(stop!.status, "waiting");
  // No runtime residue survives the copy.
  assert.equal(entry!.last_fill, undefined);
  assert.equal(entry!.recurrence.trigger_count, 0);
  assert.equal(stop!.cancel_reason, undefined);
  // Config that IS the strategy survives.
  assert.equal(stop!.cancel_group, "exit");
  assert.deepEqual(stop!.depends_on, ["entry"]);
});

test("cloneStrategy routes the copy back through the approval gate with lineage", () => {
  const source = ranAndCancelled();
  const copy = cloneStrategy(source);

  assert.equal(copy.status, "pending_approval");
  assert.equal(copy.cloned_from, "strat-src");
  assert.notEqual(copy.id, source.id);
  assert.equal(copy.symbol, "RKLB");
});

test("cloneStrategy leaves the source untouched", () => {
  const source = ranAndCancelled();
  const before = structuredClone(source);
  cloneStrategy(source);
  assert.deepEqual(source, before);
});

/** A strategy whose condition accumulated per-cycle state while it ran: the
 *  trailing anchor was raised to the session high and a gate latched open. */
function ranWithLatchedState(): StoredStrategy {
  const phase = {
    id: "exit",
    name: "Exit",
    status: "completed",
    depends_on: [],
    activate_on: "phase_completed",
    condition: {
      type: "all",
      conditions: [
        { type: "trailing_stop", direction: "down", pct: 5, reference_price: 210 },
        { type: "ever", condition: { type: "absolute_threshold", direction: "up", price: 200 }, latched_at: "2026-08-14T15:00:00Z" },
      ],
    },
    action: { side: "SELL", size: { type: "pct_of_position", value: 100 }, order_type: "market" },
    recurrence: { mode: "one_shot", reanchor: false, trigger_count: 1 },
  } as unknown as StrategyPhase;
  return {
    id: "strat-ran",
    owner: "u1",
    symbol: "AAPL",
    status: "completed",
    created_at: "2026-08-14T13:00:00Z",
    dsl: { name: "Trail out", symbol: "AAPL", mode: "paper", phases: [phase] } as unknown as PriceStrategyDSL,
  };
}

test("a clone does not inherit the parent's raised trailing anchor", () => {
  // The anchor is a high-water mark from the parent's run. Carrying it over
  // means the clone trails from a price its own entry never saw.
  const clone = cloneStrategy(ranWithLatchedState());
  const all = clone.dsl.phases[0]!.condition as unknown as { conditions: { reference_price?: number }[] };
  assert.equal(all.conditions[0]!.reference_price, undefined);
});

test("a clone does not inherit an opened latch", () => {
  const clone = cloneStrategy(ranWithLatchedState());
  const all = clone.dsl.phases[0]!.condition as unknown as { conditions: { latched_at?: string }[] };
  assert.equal(all.conditions[1]!.latched_at, undefined);
});

test("cloning leaves the source strategy's state untouched", () => {
  const source = ranWithLatchedState();
  cloneStrategy(source);
  const all = source.dsl.phases[0]!.condition as unknown as { conditions: { reference_price?: number }[] };
  assert.equal(all.conditions[0]!.reference_price, 210, "the parent is a record of what happened");
});
