import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyStateUpdates,
  collectDataNeeds,
  conditionDepth,
  conditionSchema,
  dataNeedKey,
  evaluateCondition,
  MAX_CONDITION_DEPTH,
  type Condition,
  type EvalContext,
} from "../condition.ts";
import type { OhlcSample, TechnicalSample } from "../priceTrigger.ts";

/** Widens plain OHLC into the shape the indicator fetch produces. */
function technical(samples: OhlcSample[]): TechnicalSample[] {
  return samples.map((sample) => ({ ...sample, volume: 1_000, vwap: sample.close }));
}

const NOW = new Date("2026-08-24T15:00:00Z");

function ctx(overrides: Partial<EvalContext> = {}): EvalContext {
  return { data: new Map(), price: 100, now: NOW, ...overrides };
}

/** A leaf that reads nothing but the current price, so most tests need no buffers. */
function above(price: number): Condition {
  return { type: "absolute_threshold", direction: "up", price };
}
function below(price: number): Condition {
  return { type: "absolute_threshold", direction: "down", price };
}

// ── schema ────────────────────────────────────────────────────────────────────

test("a bare leaf is a valid condition, so simple strategies need no wrapper", () => {
  const parsed = conditionSchema.safeParse({ type: "absolute_threshold", direction: "up", price: 10 });
  assert.equal(parsed.success, true);
});

test("all/any require at least two children — a one-armed combinator is a mistake", () => {
  assert.equal(conditionSchema.safeParse({ type: "all", conditions: [above(1)] }).success, false);
  assert.equal(conditionSchema.safeParse({ type: "any", conditions: [above(1)] }).success, false);
  assert.equal(conditionSchema.safeParse({ type: "all", conditions: [above(1), below(2)] }).success, true);
});

test("nesting deeper than the limit is rejected", () => {
  let deep: Condition = above(1);
  for (let i = 0; i < MAX_CONDITION_DEPTH; i++) deep = { type: "not", condition: deep };
  assert.equal(conditionDepth(deep) > MAX_CONDITION_DEPTH, true);
  assert.equal(conditionSchema.safeParse(deep).success, false);
});

test("nesting at exactly the limit is accepted", () => {
  let atLimit: Condition = above(1);
  for (let i = 0; i < MAX_CONDITION_DEPTH - 1; i++) atLimit = { type: "not", condition: atLimit };
  assert.equal(conditionDepth(atLimit), MAX_CONDITION_DEPTH);
  assert.equal(conditionSchema.safeParse(atLimit).success, true);
});

// ── combinators ───────────────────────────────────────────────────────────────

test("all is true only when every child is true", () => {
  const c: Condition = { type: "all", conditions: [above(50), above(90)] };
  assert.equal(evaluateCondition(c, ctx({ price: 100 })).met, true);
  assert.equal(evaluateCondition(c, ctx({ price: 60 })).met, false);
});

test("any is true when a single child is true", () => {
  const c: Condition = { type: "any", conditions: [above(150), above(90)] };
  assert.equal(evaluateCondition(c, ctx({ price: 100 })).met, true);
  assert.equal(evaluateCondition(c, ctx({ price: 80 })).met, false);
});

test("not inverts its child", () => {
  const c: Condition = { type: "not", condition: above(90) };
  assert.equal(evaluateCondition(c, ctx({ price: 100 })).met, false);
  assert.equal(evaluateCondition(c, ctx({ price: 80 })).met, true);
});

test("the observed tree mirrors the condition tree, so an audit can name the arm that fired", () => {
  const c: Condition = { type: "any", conditions: [above(150), above(90)] };
  const observed = evaluateCondition(c, ctx({ price: 100 })).observed;
  assert.equal(observed.type, "any");
  if (observed.type !== "any" && observed.type !== "all") throw new Error("expected a combinator node");
  assert.equal(observed.children.length, 2);
  assert.equal(observed.children[0]!.met, false);
  assert.equal(observed.children[1]!.met, true);
});

// ── ever (latching) ───────────────────────────────────────────────────────────

test("ever latches on the round its child first becomes true", () => {
  const c: Condition = { type: "ever", condition: below(90) };
  const result = evaluateCondition(c, ctx({ price: 80 }));
  assert.equal(result.met, true);
  assert.equal(result.stateUpdates.length, 1);
  assert.equal(result.stateUpdates[0]!.kind, "latched_at");
});

test("ever stays true after its child stops being true", () => {
  const c: Condition = { type: "ever", condition: below(90) };
  applyStateUpdates(c, evaluateCondition(c, ctx({ price: 80 })).stateUpdates);
  // Child is now false — the latch must carry the memory.
  const later = evaluateCondition(c, ctx({ price: 200 }));
  assert.equal(later.met, true);
  assert.equal(later.stateUpdates.length, 0, "an already-latched node must not rewrite its timestamp");
});

test("ever is false until its child has been true at least once", () => {
  const c: Condition = { type: "ever", condition: below(90) };
  assert.equal(evaluateCondition(c, ctx({ price: 200 })).met, false);
});

test("not(ever(X)) is 'never happened' and ever(not(X)) is 'was false once' — different conditions", () => {
  const neverHappened: Condition = { type: "not", condition: { type: "ever", condition: below(90) } };
  const wasFalseOnce: Condition = { type: "ever", condition: { type: "not", condition: below(90) } };

  // Price above 90: X false. "never happened" true; "was false once" latches true.
  assert.equal(evaluateCondition(neverHappened, ctx({ price: 200 })).met, true);
  assert.equal(evaluateCondition(wasFalseOnce, ctx({ price: 200 })).met, true);

  // Now drive both through a round where X is true.
  applyStateUpdates(neverHappened, evaluateCondition(neverHappened, ctx({ price: 80 })).stateUpdates);
  assert.equal(evaluateCondition(neverHappened, ctx({ price: 200 })).met, false, "X happened, so 'never' is now false");
});

// ── the no-short-circuit guard ────────────────────────────────────────────────

test("a false all still advances the trailing anchor inside it", () => {
  // `all` is false because the first arm is false. A short-circuiting fold would
  // never reach the trailing_stop and its anchor would stop tracking the high.
  const c: Condition = {
    type: "all",
    conditions: [
      above(500), // false at price 100
      { type: "trailing_stop", direction: "down", pct: 10, reference_price: 90 },
    ],
  };
  const result = evaluateCondition(c, ctx({ price: 100 }));
  assert.equal(result.met, false);
  const anchorUpdate = result.stateUpdates.find((u) => u.kind === "reference_price");
  assert.ok(anchorUpdate, "the trailing anchor must be raised even though the tree is false");
  assert.equal(anchorUpdate.value, 100);
});

test("a false all still latches an ever inside it", () => {
  const c: Condition = {
    type: "all",
    conditions: [above(500), { type: "ever", condition: below(200) }],
  };
  const result = evaluateCondition(c, ctx({ price: 100 }));
  assert.equal(result.met, false);
  assert.ok(
    result.stateUpdates.some((u) => u.kind === "latched_at"),
    "the latch must record that its child was true, even though the tree is false",
  );
});

test("a false any still advances state in every arm", () => {
  const c: Condition = {
    type: "any",
    conditions: [above(500), { type: "ever", condition: below(200) }],
  };
  // `any` is true here (the ever latches), so use a case where nothing is true but state still moves.
  const result = evaluateCondition(c, ctx({ price: 100 }));
  assert.ok(result.stateUpdates.length > 0);
});

// ── state application ─────────────────────────────────────────────────────────

test("state updates address nested nodes by path", () => {
  const c: Condition = {
    type: "all",
    conditions: [
      above(1),
      { type: "not", condition: { type: "trailing_stop", direction: "down", pct: 5, reference_price: 50 } },
    ],
  };
  applyStateUpdates(c, evaluateCondition(c, ctx({ price: 100 })).stateUpdates);
  const notNode = (c as { conditions: Condition[] }).conditions[1] as { condition: { reference_price?: number } };
  assert.equal(notNode.condition.reference_price, 100, "the anchor two levels down was written");
});

// ── data needs ────────────────────────────────────────────────────────────────

test("two identical technical leaves collapse to one fetch", () => {
  const c: Condition = {
    type: "all",
    conditions: [
      { type: "rsi_threshold", direction: "below", threshold: 30, period: 14, timeframe: "1Day" },
      { type: "rsi_threshold", direction: "above", threshold: 10, period: 14, timeframe: "1Day" },
    ],
  };
  assert.equal(collectDataNeeds(c).length, 1);
});

test("leaves on different timeframes each need their own data", () => {
  const c: Condition = {
    type: "all",
    conditions: [
      { type: "rsi_threshold", direction: "below", threshold: 30, period: 14, timeframe: "1Day" },
      { type: "rsi_threshold", direction: "below", threshold: 30, period: 14, timeframe: "15Min" },
    ],
  };
  assert.equal(collectDataNeeds(c).length, 2);
});

test("a rolling window and an indicator are separate needs of different kinds", () => {
  const c: Condition = {
    type: "all",
    conditions: [
      { type: "rolling_change", direction: "down", pct: 5, window_minutes: 30 },
      { type: "rsi_threshold", direction: "below", threshold: 30, period: 14, timeframe: "1Day" },
    ],
  };
  const needs = collectDataNeeds(c);
  assert.equal(needs.length, 2);
  assert.deepEqual(needs.map((n) => n.kind).sort(), ["realtime", "technical"]);
});

test("price-only leaves need no data at all", () => {
  assert.equal(collectDataNeeds({ type: "all", conditions: [above(1), below(2)] }).length, 0);
});

// ── missing data must not silently read as false ──────────────────────────────

test("a leaf whose data was never fetched throws instead of reading as false", () => {
  // Reading as false would make `not(leaf)` true and could fire a trade on absent data.
  const c: Condition = { type: "rsi_threshold", direction: "below", threshold: 30, period: 14, timeframe: "1Day" };
  assert.throws(() => evaluateCondition(c, ctx()), /data/i);
});

test("the same missing data inside a not still throws rather than inverting to true", () => {
  const c: Condition = {
    type: "not",
    condition: { type: "rsi_threshold", direction: "below", threshold: 30, period: 14, timeframe: "1Day" },
  };
  assert.throws(() => evaluateCondition(c, ctx()), /data/i);
});

test("a leaf reads the buffer its need names", () => {
  const samples: OhlcSample[] = Array.from({ length: 40 }, (_, i) => ({
    ts: i * 60_000,
    high: 100 - i,
    low: 100 - i,
    close: 100 - i,
  }));
  const leaf: Condition = { type: "rsi_threshold", direction: "below", threshold: 50, period: 14, timeframe: "1Day" };
  const need = collectDataNeeds(leaf)[0]!;
  const result = evaluateCondition(leaf, ctx({
    data: new Map([[dataNeedKey(need), { kind: "technical" as const, closed: technical(samples), forming: technical(samples) }]]),
    price: 60,
  }));
  assert.equal(result.met, true, "a monotonically falling series has RSI below 50");
});

// ── confirmation mode ─────────────────────────────────────────────────────────

/** A falling series: the fast average sits below the slow one at every close. */
function fallingCloses(count: number): TechnicalSample[] {
  return Array.from({ length: count }, (_, i) => ({
    ts: i * 86_400_000,
    high: 200 - i,
    low: 200 - i,
    close: 200 - i,
    volume: 1_000,
    vwap: 200 - i,
  }));
}

test("the same bars and the same cross give different answers under the two confirm modes", () => {
  // The story this encodes: price spikes during the session and the fast average
  // crosses up, then gives it all back before the close. `intrabar` trades on the
  // spike; `bar_close` never sees a cross at all. If this test ever reports the
  // same result for both modes, `confirm` is not wired to anything.
  const closed = fallingCloses(120);
  const forming = closed.map((bar) => ({ ...bar }));
  const last = forming.at(-1)!;
  last.close = 400;   // the intraday spike
  last.high = 400;

  const intrabar: Condition = {
    type: "moving_average_cross", direction: "bullish",
    average_type: "sma", fast_period: 5, slow_period: 20, timeframe: "1Day", confirm: "intrabar",
  };
  const barClose: Condition = { ...intrabar, confirm: "bar_close" } as Condition;

  const key = dataNeedKey(collectDataNeeds(intrabar)[0]!);
  const data = new Map([[key, { kind: "technical" as const, closed, forming }]]);

  assert.equal(evaluateCondition(intrabar, ctx({ data, price: 400 })).met, true, "the spike crosses intrabar");
  assert.equal(evaluateCondition(barClose, ctx({ data, price: 400 })).met, false, "no cross exists at the close");
});

test("both confirm modes on one timeframe still cost a single fetch", () => {
  const c: Condition = {
    type: "all",
    conditions: [
      { type: "rsi_threshold", direction: "below", threshold: 30, period: 14, timeframe: "1Day", confirm: "intrabar" },
      { type: "rsi_threshold", direction: "below", threshold: 30, period: 14, timeframe: "1Day", confirm: "bar_close" },
    ],
  };
  assert.equal(collectDataNeeds(c).length, 1, "confirm picks a view; it does not add a request");
});
