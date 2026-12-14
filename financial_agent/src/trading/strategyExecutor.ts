import { atr } from "../../mcp_tools/technical/indicators.ts";
import { fetchStockTechnicalStrategySamples } from "./stockStrategyMarketData.ts";
import type { StrategyAction } from "../../mcp_tools/trading/strategy/priceTrigger.ts";
import type { ObservedNode } from "../../mcp_tools/trading/strategy/condition.ts";
import { randomUUID } from "node:crypto";
import { loadCostBasis, applyBuy, applySell, type AssetCostBasis } from "./persistence/costBasis.ts";
import { recordAutoTrade, utcDateString } from "./persistence/dailyPnl.ts";
import { appendExecution, listExecutions, type ExecutionLogEntry, type StoredStrategy } from "./persistence/strategyStore.ts";
import type { StrategyPhase } from "../../mcp_tools/trading/strategy/priceStrategy.ts";

/**
 * Fold an execution log into a position, using the same arithmetic the paper
 * cost-basis book uses on real fills: a BUY moves the weighted-average cost,
 * a SELL reduces quantity and leaves the average alone, and a flat position
 * resets its average. This is how a *shadow* strategy — which records signals
 * without touching the paper book — gets a position to mark to market.
 */
export function positionFromExecutions(executions: ExecutionLogEntry[]): AssetCostBasis {
  let qty = 0;
  let avg = 0;
  for (const entry of executions) {
    const result = entry.order_result;
    const side = result?.["side"];
    const filled = result?.["quantity"];
    const price = result?.["fill_price"];
    if (typeof filled !== "number" || typeof price !== "number") continue;
    if (side === "BUY") {
      const newQty = qty + filled;
      avg = newQty > 0 ? (qty * avg + filled * price) / newQty : 0;
      qty = newQty;
    } else if (side === "SELL") {
      qty = Math.max(0, qty - filled);
      if (qty === 0) avg = 0;
    }
  }
  return { qty, avg_cost_usd: avg };
}

export interface ExecutionOutcome {
  /** A paper fill or shadow signal was recorded. */
  placed: boolean;
  skipped?: boolean;
  blocked?: boolean;
  reason?: string;
  execution_id: string;
  fill_price?: number;
  quantity?: number;
  realized_pnl?: number;
}

export function quantityFromSize(
  size: StrategyAction["size"],
  currentPrice: number,
  ctx: { positionQty: number; portfolioUsd: number; atr?: number | undefined },
): { qty: number; reason?: string } {
  if (size.type === "risk_based_atr") {
    // Each failure below is a refusal to trade, never a fallback to some other
    // sizing rule. Quietly substituting a fixed size would place a trade whose
    // risk nobody chose — the whole point of this rule is that the risk is the
    // input.
    if (ctx.portfolioUsd <= 0) return { qty: 0, reason: "portfolio value unavailable — cannot size risk_based_atr" };
    if (ctx.atr === undefined) return { qty: 0, reason: "ATR unavailable — cannot size risk_based_atr" };
    if (!(ctx.atr > 0)) return { qty: 0, reason: `ATR is ${ctx.atr} — cannot size risk_based_atr` };
    const riskUsd = ctx.portfolioUsd * (size.risk_pct / 100);
    const stopDistance = ctx.atr * size.atr_multiple;
    const qty = Math.floor(riskUsd / stopDistance);
    if (qty <= 0) {
      return {
        qty: 0,
        reason: `risk_based_atr sizes to 0 shares: ${size.risk_pct}% of ${ctx.portfolioUsd} over a `
          + `${stopDistance.toFixed(4)} stop. Volatility is too high or the portfolio too small.`,
      };
    }
    return { qty };
  }
  switch (size.type) {
    case "fixed_base_qty":
      return { qty: size.value };
    case "fixed_quote_usd":
      return { qty: currentPrice > 0 ? size.value / currentPrice : 0 };
    case "pct_of_position":
      return { qty: ctx.positionQty * (size.value / 100) };
    case "pct_of_portfolio":
      if (ctx.portfolioUsd <= 0) return { qty: 0, reason: "portfolio value unavailable — cannot size pct_of_portfolio" };
      if (currentPrice <= 0) return { qty: 0, reason: "no current price" };
      return { qty: (ctx.portfolioUsd * (size.value / 100)) / currentPrice };
  }
}

/**
 * The ATR a risk-based size needs, or undefined for every other size rule.
 *
 * A failed fetch returns undefined rather than throwing: `quantityFromSize`
 * turns that into a refusal with a reason, which is the same outcome as any
 * other reason a phase cannot be sized, and keeps one path for all of them.
 */
async function atrForSizing(
  symbol: string,
  size: StrategyAction["size"],
  currentPrice: number,
): Promise<number | undefined> {
  if (size.type !== "risk_based_atr") return undefined;
  const bars = Math.max(60, size.atr_period * 4);
  try {
    const views = await fetchStockTechnicalStrategySamples(symbol, size.timeframe, size.atr_period + 2, bars, currentPrice);
    // Sized off closed bars: a half-formed bar understates the true range and
    // would size the position too large.
    return atr(views.closed.map((bar) => ({
      t: "", o: bar.close, h: bar.high, l: bar.low, c: bar.close, v: bar.volume, vw: bar.vwap,
    })), size.atr_period).at(-1);
  } catch (err) {
    console.warn(`[strategyExecutor] ATR unavailable for ${symbol}:`, err);
    return undefined;
  }
}

async function portfolioContext(strategy: StoredStrategy, currentPrice: number): Promise<{ positionQty: number; portfolioUsd: number }> {
  const positions = await loadCostBasis();
  let positionQty = positions[strategy.symbol]?.qty ?? 0;
  if (strategy.dsl.mode === "shadow") {
    const executions = await listExecutions(strategy.id);
    positionQty = executions.reduce((quantity, entry) => {
      const result = entry.order_result;
      const side = result?.["side"];
      const filled = result?.["quantity"];
      if (typeof filled !== "number") return quantity;
      if (side === "BUY") return quantity + filled;
      if (side === "SELL") return Math.max(0, quantity - filled);
      return quantity;
    }, positionQty);
  }
  let portfolioUsd = 0;
  for (const [ticker, position] of Object.entries(positions)) {
    const quantity = ticker === strategy.symbol ? positionQty : position.qty;
    if (quantity <= 0) continue;
    const price = ticker === strategy.symbol ? currentPrice : position.avg_cost_usd;
    portfolioUsd += quantity * price;
  }
  if (!positions[strategy.symbol] && positionQty > 0) portfolioUsd += positionQty * currentPrice;
  return { positionQty, portfolioUsd };
}

/**
 * Record a confirmed stock-strategy action. Paper mode records a simulated fill
 * and updates the local paper cost basis; shadow mode records the signal only.
 * No broker adapter is called from this path.
 */
export async function executeTrigger(
  strategy: StoredStrategy,
  phase: StrategyPhase,
  currentPrice: number,
  now: Date,
  triggerObserved?: ObservedNode,
): Promise<ExecutionOutcome> {
  const executionId = `exec-${randomUUID()}`;
  const context = await portfolioContext(strategy, currentPrice);
  const atr = await atrForSizing(strategy.symbol, phase.action.size, currentPrice);
  const sized = quantityFromSize(phase.action.size, currentPrice, { ...context, atr });
  if (sized.reason || sized.qty <= 0) {
    return { execution_id: executionId, placed: false, skipped: true, reason: sized.reason ?? "computed quantity is zero" };
  }
  if (phase.action.side === "SELL" && strategy.dsl.mode === "paper" && sized.qty > context.positionQty) {
    return {
      execution_id: executionId,
      placed: false,
      blocked: true,
      reason: `paper position has ${context.positionQty} ${strategy.symbol}; cannot sell ${sized.qty}`,
    };
  }

  const fillPrice = currentPrice;
  const notionalUsd = sized.qty * fillPrice;
  const maxNotional = strategy.dsl.guardrails?.max_notional_usd;
  if (maxNotional !== undefined && notionalUsd > maxNotional) {
    return {
      execution_id: executionId,
      placed: false,
      blocked: true,
      reason: `strategy max_notional_usd is ${maxNotional}; simulated action is ${notionalUsd}`,
    };
  }
  const totalBudget = strategy.dsl.guardrails?.total_budget_usd;
  if (phase.action.side === "BUY" && totalBudget !== undefined) {
    const prior = await listExecutions(strategy.id);
    const spent = prior.reduce((sum, entry) => {
      const result = entry.order_result;
      const side = result?.["side"];
      const quantity = result?.["quantity"];
      const price = result?.["fill_price"];
      return side === "BUY" && typeof quantity === "number" && typeof price === "number"
        ? sum + quantity * price
        : sum;
    }, 0);
    if (spent + notionalUsd > totalBudget) {
      return {
        execution_id: executionId,
        placed: false,
        blocked: true,
        reason: `strategy total_budget_usd is ${totalBudget}; ${spent} is already used and this action needs ${notionalUsd}`,
      };
    }
  }
  let realizedPnl = 0;
  if (strategy.dsl.mode === "paper") {
    if (phase.action.side === "BUY") await applyBuy(strategy.symbol, sized.qty, fillPrice);
    else realizedPnl = await applySell(strategy.symbol, sized.qty, fillPrice);
    await recordAutoTrade(utcDateString(now), realizedPnl);
  }

  await appendExecution({
    ts: now.toISOString(),
    strategy_id: strategy.id,
    phase_id: phase.id,
    phase_name: phase.name,
    execution_id: executionId,
    trigger_snapshot: {
      price: currentPrice,
      symbol: strategy.symbol,
      trigger_type: phase.condition.type,
      quantity: sized.qty,
      // A single-leaf condition keeps spreading its readings flat, so records of
      // the common case look exactly as they always have. A tree cannot flatten
      // without losing which arm was true, so it is recorded whole alongside.
      ...(triggerObserved?.type === "leaf" ? triggerObserved.observed ?? {} : {}),
      ...(triggerObserved && triggerObserved.type !== "leaf" ? { condition_observed: triggerObserved } : {}),
    },
    order_result: {
      mode: strategy.dsl.mode,
      simulated: true,
      side: phase.action.side,
      quantity: sized.qty,
      fill_price: fillPrice,
      broker_order_submitted: false,
    },
    realized_pnl: realizedPnl,
  });

  return {
    execution_id: executionId,
    placed: true,
    fill_price: fillPrice,
    quantity: sized.qty,
    realized_pnl: realizedPnl,
  };
}
