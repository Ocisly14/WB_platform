import { test } from "node:test";
import assert from "node:assert/strict";
import { quantityFromSize } from "../strategyExecutor.ts";
import type { StrategyAction } from "../../../mcp_tools/trading/strategy/priceTrigger.ts";

const ctx = { positionQty: 2, portfolioUsd: 10_000 };

test("fixed_base_qty returns the value directly", () => {
  assert.equal(quantityFromSize({ type: "fixed_base_qty", value: 0.5 }, 60_000, ctx).qty, 0.5);
});

test("fixed_quote_usd divides by current price", () => {
  assert.equal(quantityFromSize({ type: "fixed_quote_usd", value: 600 }, 60_000, ctx).qty, 0.01);
});

test("pct_of_position is a fraction of held quantity", () => {
  assert.equal(quantityFromSize({ type: "pct_of_position", value: 50 }, 60_000, ctx).qty, 1);
});

test("pct_of_portfolio: notional = portfolio*pct, qty = notional/price", () => {
  // 25% of $10,000 = $2,500 notional; at $50,000 → 0.05 base
  assert.equal(quantityFromSize({ type: "pct_of_portfolio", value: 25 }, 50_000, ctx).qty, 0.05);
});

test("pct_of_portfolio with no portfolio value is skipped with a reason", () => {
  const r = quantityFromSize({ type: "pct_of_portfolio", value: 25 }, 50_000, { positionQty: 0, portfolioUsd: 0 });
  assert.equal(r.qty, 0);
  assert.match(r.reason ?? "", /portfolio value unavailable/);
});

// ── risk-based ATR sizing ─────────────────────────────────────────────────────

const RISK: StrategyAction["size"] = {
  type: "risk_based_atr", risk_pct: 1, atr_period: 14, atr_multiple: 2, timeframe: "1Day",
};

test("risk_based_atr holds dollar risk constant as volatility changes", () => {
  // 1% of a $100,000 book is $1,000 at risk. A 2xATR stop of $4 buys 250 shares;
  // double the volatility and the same risk buys half as many.
  const ctx = { positionQty: 0, portfolioUsd: 100_000 };
  assert.equal(quantityFromSize(RISK, 50, { ...ctx, atr: 2 }).qty, 250);
  assert.equal(quantityFromSize(RISK, 50, { ...ctx, atr: 4 }).qty, 125);
});

test("risk_based_atr refuses rather than falling back when ATR is unavailable", () => {
  // Substituting another sizing rule would place a trade whose risk nobody chose.
  const result = quantityFromSize(RISK, 50, { positionQty: 0, portfolioUsd: 100_000 });
  assert.equal(result.qty, 0);
  assert.match(String(result.reason), /ATR unavailable/);
});

test("risk_based_atr refuses when ATR is zero", () => {
  const result = quantityFromSize(RISK, 50, { positionQty: 0, portfolioUsd: 100_000, atr: 0 });
  assert.equal(result.qty, 0);
  assert.match(String(result.reason), /ATR is 0/);
});

test("risk_based_atr refuses when the arithmetic lands on zero shares", () => {
  // A small book against a violent stop: one share would be more risk than asked for.
  const result = quantityFromSize(RISK, 50, { positionQty: 0, portfolioUsd: 500, atr: 40 });
  assert.equal(result.qty, 0);
  assert.match(String(result.reason), /0 shares/);
});

test("risk_based_atr refuses without a portfolio value", () => {
  const result = quantityFromSize(RISK, 50, { positionQty: 0, portfolioUsd: 0, atr: 2 });
  assert.equal(result.qty, 0);
  assert.match(String(result.reason), /portfolio value unavailable/);
});

test("risk_based_atr returns whole shares", () => {
  const result = quantityFromSize(RISK, 50, { positionQty: 0, portfolioUsd: 100_000, atr: 3 });
  assert.equal(Number.isInteger(result.qty), true);
  assert.equal(result.qty, 166); // floor(1000 / 6)
});
