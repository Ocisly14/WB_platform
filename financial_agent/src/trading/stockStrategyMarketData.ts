import { getRealtimeFeed } from "../data/stock/realtime/sharedFeed.ts";
import { getSharedBarRepository } from "../data/stock/sharedRepository.ts";
import type { OhlcSample, TechnicalSample } from "../../mcp_tools/trading/strategy/priceTrigger.ts";
import { loadTechnicalBars } from "../../mcp_tools/technical/stockTechnicalData.ts";

/**
 * Latest stock price for strategy validation and monitoring.
 *
 * Prefers the realtime stream, which answers from memory without touching the network. Falls
 * back to the REST snapshot whenever the stream has nothing trustworthy — no subscription slot,
 * a degraded connection, or a quote too old to act on.
 */
export async function fetchStockStrategyPrice(symbol: string): Promise<number> {
  const normalized = symbol.trim().toUpperCase();
  const price = await getRealtimeFeed().latestPrice(normalized, Date.now());
  if (price > 0) return price;
  throw new Error(`No current stock price is available for ${normalized}.`);
}

/** Recent one-minute stock bars from the shared local database (Alpaca-backed). */
export async function fetchStockStrategySamples(
  symbol: string,
  count: number,
): Promise<OhlcSample[]> {
  const repository = await getSharedBarRepository();
  if (!repository) throw new Error("Stock database is unavailable.");
  const bars = await repository.getBars(symbol.trim().toUpperCase(), "1Min", Math.max(1, count));
  return bars.map((bar) => ({
    ts: new Date(bar.t).getTime(),
    high: bar.h,
    low: bar.l,
    close: bar.c,
  })).filter((bar) => Number.isFinite(bar.ts));
}

/**
 * Two views of the same indicator fetch.
 *
 * `closed` is the bars as the venue reported them. `forming` replaces the last
 * bar's close with the live price, which is what a threshold condition should
 * read — the bar being built is real, it just is not finished. Both come from
 * one fetch: the confirmation mode picks a view, it does not cost a request.
 */
export type TechnicalViews = {
  closed: TechnicalSample[];
  forming: TechnicalSample[];
};

/**
 * Time-aligned bars for indicator evaluation, described by what a condition
 * needs rather than by the leaf that needs it — a tree can hold several leaves
 * sharing one fetch, so the caller passes the merged requirement.
 */
export async function fetchStockTechnicalStrategySamples(
  symbol: string,
  timeframe: string,
  minimumBars: number,
  historyBars: number,
  currentPrice: number,
): Promise<TechnicalViews> {
  const loaded = await loadTechnicalBars(
    { symbol, timeframe, history_bars: historyBars },
    Math.min(historyBars, minimumBars),
    historyBars,
  );
  if (!loaded.ok) throw new Error(loaded.result.error?.message ?? loaded.result.summary);
  const closed: TechnicalSample[] = loaded.value.bars.map((bar) => ({
    ts: new Date(bar.t).getTime(),
    high: bar.h,
    low: bar.l,
    close: bar.c,
    volume: bar.v,
    vwap: bar.vw,
  })).filter((bar) => Number.isFinite(bar.ts));

  const forming = closed.map((bar) => ({ ...bar }));
  const latest = forming.at(-1);
  if (latest && currentPrice > 0) {
    latest.close = currentPrice;
    latest.high = Math.max(latest.high, currentPrice);
    latest.low = Math.min(latest.low, currentPrice);
  }
  return { closed, forming };
}
