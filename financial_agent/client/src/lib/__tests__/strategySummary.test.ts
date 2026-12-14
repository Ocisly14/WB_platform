import { test } from "node:test";
import assert from "node:assert/strict";
import { conditionDepth, conditionLines, conditionText } from "../strategySummary.ts";
import type { Condition } from "../../types/core.ts";

const rsi: Condition = { type: "rsi_threshold", direction: "below", threshold: 30, period: 14, timeframe: "1Day" };
const breakout: Condition = { type: "absolute_threshold", direction: "up", price: 250 };

test("a single leaf is depth 1 and renders inline", () => {
  assert.equal(conditionDepth(rsi), 1);
  assert.match(conditionText(rsi), /RSI\(14\) < 30/);
});

test("a tree is parenthesised so precedence never has to be guessed", () => {
  const tree: Condition = { type: "any", conditions: [rsi, { type: "all", conditions: [breakout, rsi] }] };
  assert.equal(conditionText(tree), "(1Day RSI(14) < 30 or (price > 250 and 1Day RSI(14) < 30))");
});

test("a tree renders as one indented line per node", () => {
  const tree: Condition = {
    type: "all",
    conditions: [{ type: "ever", condition: rsi }, breakout],
  };
  const lines = conditionLines(tree);
  assert.deepEqual(lines.map((l) => l.depth), [0, 1, 2, 1]);
  assert.equal(lines[0]!.connective, "all of");
  assert.equal(lines[1]!.connective, "has ever");
  assert.match(String(lines[2]!.text), /RSI/);
  assert.match(String(lines[3]!.text), /price > 250/);
});

test("an ever that has already latched says so, because it changes what the phase is waiting on", () => {
  const open: Condition = { type: "ever", condition: rsi, latched_at: "2026-08-24T14:00:00Z" };
  const shut: Condition = { type: "ever", condition: rsi };
  assert.equal(conditionLines(open)[0]!.latched, true);
  assert.equal(conditionLines(shut)[0]!.latched, false);
});

test("every leaf type renders without falling through to undefined", () => {
  const leaves: Condition[] = [
    { type: "rolling_change", direction: "down", pct: 5, window_minutes: 30 },
    { type: "absolute_threshold", direction: "up", price: 1 },
    { type: "relative_change", direction: "up", pct: 6 },
    { type: "trailing_stop", direction: "down", pct: 3 },
    rsi,
    { type: "macd_cross", direction: "bullish", fast_period: 12, slow_period: 26, signal_period: 9, timeframe: "1Day" },
    { type: "moving_average_cross", direction: "bullish", average_type: "sma", fast_period: 20, slow_period: 50, timeframe: "1Day" },
    { type: "bollinger_band", direction: "above_upper", period: 20, std_mult: 2, timeframe: "1Day" },
    { type: "atr_threshold", direction: "above", value: 2, unit: "absolute", period: 14, timeframe: "1Day" },
    { type: "volume_surge", multiple: 3, period: 20, timeframe: "1Day" },
    { type: "vwap_cross", direction: "bullish", timeframe: "1Day" },
  ];
  for (const leaf of leaves) {
    const text = conditionText(leaf);
    assert.equal(typeof text, "string", `${leaf.type} produced no text`);
    assert.notEqual(text, "undefined", `${leaf.type} fell through the switch`);
  }
});
