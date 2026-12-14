import { join } from "node:path";

/**
 * Root for all runtime-persisted state. Not committed to git.
 *
 * Resolved on every call rather than once at import, and overridable through
 * `TRADING_DATA_ROOT`. An end-to-end harness has to drive the real store — a
 * stubbed one would not be testing the thing that breaks — and it must do that
 * without writing into the developer's own `data/`. Resolving at import time
 * made that impossible: the module was already bound to a directory before any
 * harness could say otherwise.
 */
export const dataDir = (): string => process.env["TRADING_DATA_ROOT"] ?? join(process.cwd(), "data");

export const strategiesDir = (): string => join(dataDir(), "strategies");
export const tradingDir = (): string => join(dataDir(), "trading");

export const strategyPath = (id: string): string => join(strategiesDir(), `strategy-${id}.json`);
export const executionsLogPath = (): string => join(strategiesDir(), "executions.log.jsonl");
export const costBasisPath = (): string => join(tradingDir(), "cost_basis.json");
export const dailyPnlPath = (utcDate: string): string => join(tradingDir(), `daily_pnl_${utcDate}.json`);
