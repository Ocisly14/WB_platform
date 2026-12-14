import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePriceStrategyInput, tryParsePriceStrategy } from "../priceStrategy.ts";

function candidate(symbol: string, mode?: string): Record<string, unknown> {
  return normalizePriceStrategyInput({
    name: "Dip entry",
    symbol,
    mode,
    phases: [{
      name: "Entry",
      condition: { type: "rolling_change", direction: "down", pct: 5, window_minutes: 60 },
      action: { side: "BUY", size: { type: "fixed_quote_usd", value: 500 } },
      recurrence: { mode: "one_shot" },
    }],
  });
}

test("stock strategy accepts a US ticker and defaults to paper mode", () => {
  const parsed = tryParsePriceStrategy(candidate("aapl"));
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.symbol, "AAPL");
    assert.equal(parsed.value.mode, "paper");
  }
});

test("stock strategy rejects non-equity pair symbols", () => {
  assert.equal(tryParsePriceStrategy(candidate("EURUSD")).ok, false);
});

test("live requests are rejected because no stock broker adapter exists", () => {
  assert.equal(tryParsePriceStrategy(candidate("MSFT", "live")).ok, false);
});

test("normalizes an RSI strategy phase with indicator parameters", () => {
  const input = candidate("NVDA");
  const phase = (input["phases"] as Record<string, unknown>[])[0]!;
  phase["condition"] = {
    type: "rsi_threshold",
    direction: "below",
    threshold: 28,
    period: 10,
    timeframe: "30Min",
  };
  const parsed = tryParsePriceStrategy(input);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    const trigger = parsed.value.phases[0]!.condition;
    assert.equal(trigger.type, "rsi_threshold");
    if (trigger.type === "rsi_threshold") {
      assert.equal(trigger.threshold, 28);
      assert.equal(trigger.timeframe, "30Min");
    }
  }
});

test("normalizes dependent phases as waiting and validates a fill-relative trigger", () => {
  const input = normalizePriceStrategyInput({
    name: "Entry with exits",
    symbol: "AAPL",
    phases: [
      {
        id: "entry",
        name: "Entry",
        condition: { type: "absolute_threshold", direction: "down", price: 180 },
        action: { side: "BUY", size: { type: "fixed_quote_usd", value: 500 } },
        recurrence: { mode: "one_shot" },
      },
      {
        id: "take-profit",
        name: "Take profit",
        depends_on: ["entry"],
        activate_on: "first_fill",
        price_anchor: { type: "phase_fill", phase_id: "entry" },
        cancel_group: "exit",
        condition: { type: "relative_change", direction: "up", pct: 10 },
        action: { side: "SELL", size: { type: "pct_of_position", value: 100 } },
        recurrence: { mode: "one_shot" },
      },
    ],
  });
  const parsed = tryParsePriceStrategy(input);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.phases[0]!.status, "active");
    assert.equal(parsed.value.phases[1]!.status, "waiting");
    assert.deepEqual(parsed.value.phases[1]!.depends_on, ["entry"]);
  }
});

test("rejects unknown and cyclic phase dependencies", () => {
  const unknown = normalizePriceStrategyInput({
    name: "Unknown dependency",
    symbol: "MSFT",
    phases: [{
      id: "exit",
      name: "Exit",
      depends_on: ["missing"],
      condition: { type: "absolute_threshold", direction: "up", price: 500 },
      action: { side: "SELL", size: { type: "pct_of_position", value: 100 } },
      recurrence: { mode: "one_shot" },
    }],
  });
  assert.equal(tryParsePriceStrategy(unknown).ok, false);

  const cycle = normalizePriceStrategyInput({
    name: "Cycle",
    symbol: "MSFT",
    phases: [
      { id: "a", name: "A", depends_on: ["b"], condition: { type: "absolute_threshold", direction: "up", price: 500 }, action: { side: "BUY", size: { type: "fixed_base_qty", value: 1 } }, recurrence: { mode: "one_shot" } },
      { id: "b", name: "B", depends_on: ["a"], condition: { type: "absolute_threshold", direction: "down", price: 400 }, action: { side: "SELL", size: { type: "fixed_base_qty", value: 1 } }, recurrence: { mode: "one_shot" } },
    ],
  });
  assert.equal(tryParsePriceStrategy(cycle).ok, false);
});

// ── condition trees through the same gate create_strategy applies ─────────────

function withCondition(condition: unknown): Record<string, unknown> {
  return normalizePriceStrategyInput({
    name: "Multi-factor entry",
    symbol: "AAPL",
    phases: [{
      name: "Entry",
      condition,
      action: { side: "BUY", size: { type: "fixed_quote_usd", value: 500 } },
      recurrence: { mode: "one_shot" },
    }],
  });
}

test("a bare trigger still normalizes and parses exactly as before trees existed", () => {
  const parsed = tryParsePriceStrategy(withCondition({
    type: "rolling_change", direction: "down", pct: 5, window_minutes: 60,
  }));
  assert.equal(parsed.ok, true);
});

test("an all-tree of two indicators survives normalization and validation", () => {
  const parsed = tryParsePriceStrategy(withCondition({
    type: "all",
    conditions: [
      { type: "rsi_threshold", direction: "below", threshold: 30, timeframe: "1Day" },
      { type: "moving_average_cross", direction: "bullish", timeframe: "1Day" },
    ],
  }));
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
});

test("normalization reaches leaves nested inside combinators", () => {
  // The leaf normalizer turns a bare "5%" string and a loose key into schema shape;
  // it has to run on nested leaves too, not just on a top-level trigger.
  const input = withCondition({
    type: "any",
    conditions: [
      { type: "rolling_change", direction: "down", percentage: "5%", window: 60 },
      { type: "absolute_threshold", direction: "down", level: 180 },
    ],
  });
  const parsed = tryParsePriceStrategy(input);
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  if (!parsed.ok) return;
  const root = parsed.value.phases[0]!.condition as { conditions: Record<string, unknown>[] };
  assert.equal(root.conditions[0]!["pct"], 5);
  assert.equal(root.conditions[0]!["window_minutes"], 60);
  assert.equal(root.conditions[1]!["price"], 180);
});

test("an ever gate parses and keeps its nested condition", () => {
  const parsed = tryParsePriceStrategy(withCondition({
    type: "all",
    conditions: [
      { type: "ever", condition: { type: "rsi_threshold", direction: "below", threshold: 30, timeframe: "1Day" } },
      { type: "absolute_threshold", direction: "up", price: 250 },
    ],
  }));
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
});

test("a relative_change nested in a tree still needs a reference price or an anchor", () => {
  const parsed = tryParsePriceStrategy(withCondition({
    type: "all",
    conditions: [
      { type: "relative_change", direction: "up", pct: 6 },
      { type: "absolute_threshold", direction: "up", price: 250 },
    ],
  }));
  assert.equal(parsed.ok, false, "an unanchored relative_change must be rejected wherever it sits");
});

test("a tree nested past the depth limit is rejected", () => {
  let deep: unknown = { type: "absolute_threshold", direction: "up", price: 1 };
  for (let i = 0; i < 5; i++) deep = { type: "not", condition: deep };
  assert.equal(tryParsePriceStrategy(withCondition(deep)).ok, false);
});
