import { test } from "node:test";
import assert from "node:assert/strict";
import {
  evaluateLeaf,
  leafConfirmMode,
  conditionLeafSchema,
  type OhlcSample,
  type ConditionLeaf,
} from "../priceTrigger.ts";

function samples(closes: number[]): OhlcSample[] {
  return closes.map((c, i) => ({ ts: i * 60_000, high: c, low: c, close: c }));
}

test("rolling_change down: fires on drawdown from window high (V-shape included)", () => {
  const buf = samples([100, 92, 98]);
  const trigger: ConditionLeaf = { type: "rolling_change", direction: "down", pct: 5, window_minutes: 10 };
  assert.equal(evaluateLeaf(trigger, buf, 98).conditionMet, false);
  assert.equal(evaluateLeaf(trigger, [...buf, { ts: 180000, high: 94, low: 94, close: 94 }], 94).conditionMet, true);
});

test("rolling_change uses window HIGH not endpoint (drawdown semantics)", () => {
  const buf = samples([100, 110, 104]);
  const trigger: ConditionLeaf = { type: "rolling_change", direction: "down", pct: 5, window_minutes: 10 };
  assert.equal(evaluateLeaf(trigger, buf, 104).conditionMet, true);
});

test("rolling_change up: fires on rebound from window low", () => {
  const buf = samples([100, 90, 95]);
  const trigger: ConditionLeaf = { type: "rolling_change", direction: "up", pct: 5, window_minutes: 10 };
  assert.equal(evaluateLeaf(trigger, buf, 95).conditionMet, true);
});

test("absolute_threshold down: level comparison", () => {
  const trigger: ConditionLeaf = { type: "absolute_threshold", direction: "down", price: 60000 };
  assert.equal(evaluateLeaf(trigger, [], 59999).conditionMet, true);
  assert.equal(evaluateLeaf(trigger, [], 60001).conditionMet, false);
});

test("relative_change measures movement from a fixed fill anchor", () => {
  const trigger: ConditionLeaf = { type: "relative_change", direction: "up", pct: 10, reference_price: 100 };
  assert.equal(evaluateLeaf(trigger, [], 109).conditionMet, false);
  const result = evaluateLeaf(trigger, [], 111);
  assert.equal(result.conditionMet, true);
  assert.equal(result.observed?.["reference_price"], 100);
});

test("trailing_stop down: maintains high-water and fires on retrace", () => {
  const trigger: ConditionLeaf = { type: "trailing_stop", direction: "down", pct: 10, reference_price: 150 };
  const r = evaluateLeaf(trigger, [], 135);
  assert.equal(r.conditionMet, true);
  assert.equal(r.nextReferencePrice, 150);
});

test("trailing_stop down: raises anchor on new high, no fire", () => {
  const trigger: ConditionLeaf = { type: "trailing_stop", direction: "down", pct: 10, reference_price: 150 };
  const r = evaluateLeaf(trigger, [], 160);
  assert.equal(r.conditionMet, false);
  assert.equal(r.nextReferencePrice, 160);
});

test("RSI threshold fires when the configured timeframe series is oversold", () => {
  const trigger: ConditionLeaf = {
    type: "rsi_threshold",
    direction: "below",
    threshold: 30,
    period: 3,
    timeframe: "15Min",
  };
  const result = evaluateLeaf(trigger, samples([10, 9, 8, 7, 6]), 6);
  assert.equal(result.conditionMet, true);
  assert.equal(result.observed?.["rsi"], 0);
});

test("moving-average trigger requires a fresh bullish cross", () => {
  const trigger: ConditionLeaf = {
    type: "moving_average_cross",
    direction: "bullish",
    average_type: "sma",
    fast_period: 2,
    slow_period: 3,
    timeframe: "1Day",
  };
  assert.equal(evaluateLeaf(trigger, samples([10, 10, 10, 10, 8, 14]), 14).conditionMet, true);
  assert.equal(evaluateLeaf(trigger, samples([10, 10, 10, 12, 13, 14]), 14).conditionMet, false);
});

test("MACD trigger detects bullish and bearish line crosses", () => {
  const bullish: ConditionLeaf = {
    type: "macd_cross",
    direction: "bullish",
    fast_period: 2,
    slow_period: 4,
    signal_period: 2,
    timeframe: "1Day",
  };
  const bearish: ConditionLeaf = { ...bullish, direction: "bearish" };
  assert.equal(evaluateLeaf(bullish, samples([10, 9, 8, 7, 6, 5, 4, 12]), 12).conditionMet, true);
  assert.equal(evaluateLeaf(bearish, samples([4, 5, 6, 7, 8, 9, 10, 2]), 2).conditionMet, true);
});

test("technical trigger schema applies defaults and validates timeframe/period ordering", () => {
  const parsed = conditionLeafSchema.parse({
    type: "macd_cross",
    direction: "bullish",
  });
  assert.equal(parsed.type, "macd_cross");
  if (parsed.type === "macd_cross") {
    assert.equal(parsed.fast_period, 12);
    assert.equal(parsed.slow_period, 26);
    assert.equal(parsed.signal_period, 9);
    assert.equal(parsed.timeframe, "1Day");
  }
  assert.equal(conditionLeafSchema.safeParse({
    type: "moving_average_cross",
    direction: "bullish",
    fast_period: 50,
    slow_period: 20,
  }).success, false);
  assert.equal(conditionLeafSchema.safeParse({
    type: "rsi_threshold",
    direction: "below",
    threshold: 30,
    timeframe: "2Day",
  }).success, false);
});

// ── indicator leaves added with the condition tree ────────────────────────────

function bars(closes: number[], volumes?: number[], vwaps?: number[]): OhlcSample[] {
  return closes.map((close, i) => ({
    ts: i * 86_400_000,
    high: close,
    low: close,
    close,
    volume: volumes?.[i] ?? 1_000,
    vwap: vwaps?.[i] ?? close,
  })) as OhlcSample[];
}

test("bollinger_band fires above the upper band and not inside it", () => {
  const flat = bars(Array.from({ length: 40 }, () => 100));
  const leaf: ConditionLeaf = { type: "bollinger_band", direction: "above_upper", period: 20, std_mult: 2, timeframe: "1Day" };
  // A flat series has zero width, so anything above the mean is above the band.
  assert.equal(evaluateLeaf(leaf, flat, 105).conditionMet, true);
  assert.equal(evaluateLeaf({ ...leaf, direction: "inside" }, flat, 100).conditionMet, true);
});

test("atr_threshold reads volatility, and pct_of_price scales the threshold by price", () => {
  // Alternating 10-point swings give a true range of about 10.
  const swinging = Array.from({ length: 40 }, (_, i) => ({
    ts: i * 86_400_000, high: 105, low: 95, close: i % 2 === 0 ? 100 : 100, volume: 1_000, vwap: 100,
  })) as OhlcSample[];
  const above: ConditionLeaf = { type: "atr_threshold", direction: "above", value: 5, unit: "absolute", period: 14, timeframe: "1Day" };
  assert.equal(evaluateLeaf(above, swinging, 100).conditionMet, true);
  assert.equal(evaluateLeaf({ ...above, value: 50 }, swinging, 100).conditionMet, false);
  // 20% of a price of 100 is 20, which the ~10 ATR does not exceed.
  assert.equal(
    evaluateLeaf({ ...above, value: 20, unit: "pct_of_price" }, swinging, 100).conditionMet,
    false,
  );
});

test("volume_surge compares the latest bar against the average of the ones before it", () => {
  const quiet = Array.from({ length: 25 }, () => 1_000);
  const leaf: ConditionLeaf = { type: "volume_surge", multiple: 3, period: 20, timeframe: "1Day" };
  assert.equal(evaluateLeaf(leaf, bars(Array(25).fill(100), [...quiet.slice(0, 24), 5_000]), 100).conditionMet, true);
  assert.equal(evaluateLeaf(leaf, bars(Array(25).fill(100), [...quiet.slice(0, 24), 1_100]), 100).conditionMet, false);
});

test("volume_surge excludes the latest bar from its own baseline", () => {
  // With the spike inside the average, a big enough spike raises the bar it is
  // measured against and can hide itself.
  const volumes = [...Array(20).fill(1_000), 4_000];
  const leaf: ConditionLeaf = { type: "volume_surge", multiple: 3.5, period: 20, timeframe: "1Day" };
  const result = evaluateLeaf(leaf, bars(Array(21).fill(100), volumes), 100);
  assert.equal(result.conditionMet, true);
  assert.equal(result.observed?.["average_volume"], 1_000, "the baseline is the 20 bars before the latest");
});

test("vwap_cross needs the close to move across VWAP, not merely sit on one side", () => {
  const leaf: ConditionLeaf = { type: "vwap_cross", direction: "bullish", timeframe: "1Day" };
  // below then above → a cross
  assert.equal(evaluateLeaf(leaf, bars([99, 101], undefined, [100, 100]), 101).conditionMet, true);
  // above throughout → no cross
  assert.equal(evaluateLeaf(leaf, bars([101, 102], undefined, [100, 100]), 102).conditionMet, false);
});

test("a volume leaf handed samples without volume fails loudly rather than reading false", () => {
  const withoutVolume = [
    { ts: 0, high: 100, low: 100, close: 100 },
    { ts: 1, high: 100, low: 100, close: 100 },
  ];
  const leaf: ConditionLeaf = { type: "volume_surge", multiple: 2, period: 20, timeframe: "1Day" };
  assert.throws(() => evaluateLeaf(leaf, withoutVolume, 100), /volume/i);
});

test("crosses confirm on bar close by default and thresholds intrabar", () => {
  assert.equal(leafConfirmMode({ type: "macd_cross", direction: "bullish", fast_period: 12, slow_period: 26, signal_period: 9, timeframe: "1Day" }), "bar_close");
  assert.equal(leafConfirmMode({ type: "vwap_cross", direction: "bullish", timeframe: "1Day" }), "bar_close");
  assert.equal(leafConfirmMode({ type: "volume_surge", multiple: 2, period: 20, timeframe: "1Day" }), "bar_close");
  assert.equal(leafConfirmMode({ type: "rsi_threshold", direction: "below", threshold: 30, period: 14, timeframe: "1Day" }), "intrabar");
  assert.equal(leafConfirmMode({ type: "atr_threshold", direction: "above", value: 2, unit: "absolute", period: 14, timeframe: "1Day" }), "intrabar");
  // An explicit choice always wins over the default.
  assert.equal(leafConfirmMode({ type: "macd_cross", direction: "bullish", fast_period: 12, slow_period: 26, signal_period: 9, timeframe: "1Day", confirm: "intrabar" }), "intrabar");
});
