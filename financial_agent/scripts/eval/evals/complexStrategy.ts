import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { runOnce, resetMonitorState } from "../../../src/trading/strategyMonitor.ts";
import { listExecutions, loadStrategy, saveStrategy } from "../../../src/trading/persistence/strategyStore.ts";
import { costBasisPath } from "../../../src/trading/persistence/paths.ts";
import type { RealtimeFeed } from "../../../src/data/stock/realtime/index.ts";
import {
  normalizePriceStrategyInput,
  tryParsePriceStrategy,
  type PriceStrategyDSL,
  type StrategyPhase,
} from "../../../mcp_tools/trading/strategy/priceStrategy.ts";
import {
  applyStateUpdates,
  collectDataNeeds,
  dataNeedKey,
  evaluateCondition,
  type SampleSet,
} from "../../../mcp_tools/trading/strategy/condition.ts";
import type { TechnicalSample } from "../../../mcp_tools/trading/strategy/priceTrigger.ts";
import { pct } from "../lib/metrics.ts";
import type { EvalResult } from "../lib/report.ts";

const DIR = dirname(fileURLToPath(import.meta.url));

/** A Friday, 10:00 Eastern — inside the regular session the monitor gates on. */
const NOW = new Date("2026-08-14T14:00:00Z");

type Bar = {
  ts: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  vwap?: number;
  /** The live price partway through this bar, when it differs from the close. */
  intrabar?: number;
};

type BehaviourCase = {
  phase: string;
  series: Bar[];
  expectFire: boolean;
  why: string;
};

/**
 * What the engine should actually do when prices move.
 *
 * `timeline` is fed to the real monitor one tick at a time; everything under
 * `expect` is read back from the store and the ledgers on disk afterwards, not
 * from anything the harness held in memory.
 */
type ExecutionCase = {
  timeline: number[];
  expect: {
    /** In order: which phase traded, which way, and how much. */
    executions?: { phase: string; side: string; qty?: number }[];
    /** Final status of the named phases. */
    phases?: Record<string, string>;
    /** Final strategy lifecycle status. */
    status?: string;
    /** Final position in the symbol, in shares. */
    position?: number;
    /** A substring the named phase's failure_reason must contain. */
    failure_reason?: { phase: string; contains: string };
  };
};

type StrategyCase = {
  id: string;
  label: string;
  /** What a person asked for, in words. The strategy below is that plan in DSL. */
  intent: string;
  strategy: Record<string, unknown>;
  expression: "accepted" | "rejected";
  behaviour?: BehaviourCase[];
  execution?: ExecutionCase;
};

function loadCases(): StrategyCase[] {
  const path = join(DIR, "..", "datasets", "complex-strategies.json");
  return JSON.parse(readFileSync(path, "utf8")) as StrategyCase[];
}

function toTechnical(series: readonly Bar[]): TechnicalSample[] {
  return series.map((bar) => ({
    ts: bar.ts,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume ?? 1_000,
    vwap: bar.vwap ?? bar.close,
  }));
}

// ── layer 2: does the condition fire when it should? ─────────────────────────

/**
 * Replays one phase's condition over a labelled series.
 *
 * Mirrors what `strategyMonitor.evaluatePhase` does — collect the tree's data
 * needs, satisfy each one, evaluate, write the state back — so a condition that
 * behaves here behaves there. Phase orchestration is not its subject; that is
 * what layer 3 drives, through the engine itself.
 */
function replayPhase(phase: StrategyPhase, series: readonly Bar[]): { fired: boolean; index: number | null } {
  const condition = phase.condition;
  const needs = collectDataNeeds(condition);

  for (let i = 0; i < series.length; i++) {
    const bar = series[i]!;
    const live = bar.intrabar ?? bar.close;
    const history = series.slice(0, i + 1);

    const data = new Map<string, SampleSet>();
    let ready = true;
    for (const need of needs) {
      if (need.kind === "realtime") {
        const from = bar.ts - need.windowMs;
        // Arming: the same rule the monitor applies. A rolling window the buffer
        // does not yet span would otherwise read as a move that never happened.
        if (history[0]!.ts > from) { ready = false; break; }
        data.set(dataNeedKey(need), {
          kind: "realtime",
          samples: history.filter((candle) => candle.ts >= from),
        });
        continue;
      }
      if (history.length < need.minBars) { ready = false; break; }
      const closed = toTechnical(history);
      const forming = closed.map((candle) => ({ ...candle }));
      const latest = forming.at(-1)!;
      latest.close = live;
      latest.high = Math.max(latest.high, live);
      latest.low = Math.min(latest.low, live);
      data.set(dataNeedKey(need), { kind: "technical", closed, forming });
    }
    if (!ready) continue;

    const result = evaluateCondition(condition, { data, price: live, now: new Date(bar.ts) });
    // State is written back exactly as the monitor writes it, so a latch opened
    // on bar 3 is still open on bar 40.
    if (result.stateUpdates.length > 0) applyStateUpdates(condition, result.stateUpdates);
    if (result.met) return { fired: true, index: i };
  }
  return { fired: false, index: null };
}

// ── layer 3: does the engine actually carry the plan out? ────────────────────

/** A feed the timeline drives by hand. Everything else in the engine is real. */
function feedAt(price: () => number): RealtimeFeed {
  return {
    start() {}, stop() {},
    latestPrice: async () => price(),
    latestSnapshot: async () => { throw new Error("unused"); },
    currentPrice: () => price(),
    window: () => [],
    isArmed: () => true,
    reconcileStrategySymbols: () => {},
    recordPrice: () => {},
    subscribePrice: () => () => {},
    sweep() {},
    status: () => ({ state: "connected", pinned: 0, leased: 0, capacity: 30, overflow: [] }),
  } as unknown as RealtimeFeed;
}

type Json = Record<string, unknown>;

/**
 * Drives the real monitor over the case's price timeline, then reads the result
 * back off disk.
 *
 * Each case runs against its own data root, so one strategy's fills can never
 * be read as another's. The executor, the store, the cost-basis ledger and the
 * phase workflow are all the production ones: this is the half of the engine
 * that condition tests cannot reach.
 */
async function runExecution(testCase: StrategyCase, dsl: PriceStrategyDSL): Promise<string[]> {
  const execution = testCase.execution!;
  const violations: string[] = [];
  const root = mkdtempSync(join(tmpdir(), `complex-eval-${testCase.id}-`));
  const previousRoot = process.env["TRADING_DATA_ROOT"];
  process.env["TRADING_DATA_ROOT"] = root;

  // Several cases exist precisely to drive the engine's refusal paths, and those
  // paths warn. Captured rather than printed, so a passing run reads as a passing
  // run; if the case fails, the warnings come out with the failure.
  const warnings: string[] = [];
  const realWarn = console.warn;
  console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(" ")); };

  try {
    resetMonitorState();
    const id = `eval-${testCase.id}`;
    await saveStrategy({
      id, owner: "eval", symbol: dsl.symbol, status: "active",
      created_at: NOW.toISOString(), dsl: structuredClone(dsl),
    });

    let price = execution.timeline[0] ?? 0;
    for (const next of execution.timeline) {
      price = next;
      await runOnce(NOW, { feed: feedAt(() => price), fetchPrice: async () => price });
    }

    const expect = execution.expect;
    const stored = await loadStrategy(id);
    const phases = (stored?.dsl.phases ?? []) as unknown as Json[];
    const phaseById = (phaseId: string): Json | undefined => phases.find((p) => p["id"] === phaseId);

    if (expect.executions) {
      const records = await listExecutions(id);
      const actual = records.map((record) => {
        const order = (record.order_result ?? {}) as Json;
        return { phase: String(record.phase_id), side: String(order["side"] ?? ""), qty: Number(order["quantity"] ?? 0) };
      });
      if (actual.length !== expect.executions.length) {
        violations.push(
          `⑤ ${testCase.id}/execution: ${actual.length} executions, expected ${expect.executions.length}`
          + ` — got ${JSON.stringify(actual)}`,
        );
      } else {
        for (const [index, want] of expect.executions.entries()) {
          const got = actual[index]!;
          const qtyOk = want.qty === undefined || got.qty === want.qty;
          if (got.phase !== want.phase || got.side !== want.side || !qtyOk) {
            violations.push(
              `⑤ ${testCase.id}/execution[${index}]: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`,
            );
          }
        }
      }
    }

    for (const [phaseId, wantStatus] of Object.entries(expect.phases ?? {})) {
      const got = String(phaseById(phaseId)?.["status"] ?? "(missing)");
      if (got !== wantStatus) {
        violations.push(`⑤ ${testCase.id}/execution: phase '${phaseId}' is ${got}, expected ${wantStatus}`);
      }
    }

    if (expect.status !== undefined && stored?.status !== expect.status) {
      violations.push(`⑤ ${testCase.id}/execution: strategy is ${stored?.status}, expected ${expect.status}`);
    }

    if (expect.position !== undefined) {
      const ledgerPath = costBasisPath();
      const ledger = existsSync(ledgerPath) ? (JSON.parse(readFileSync(ledgerPath, "utf8")) as Json) : {};
      const held = Number(((ledger[dsl.symbol] ?? {}) as Json)["qty"] ?? 0);
      if (held !== expect.position) {
        violations.push(`⑤ ${testCase.id}/execution: position is ${held} shares, expected ${expect.position}`);
      }
    }

    if (expect.failure_reason) {
      const reason = String(phaseById(expect.failure_reason.phase)?.["failure_reason"] ?? "");
      if (!reason.includes(expect.failure_reason.contains)) {
        violations.push(
          `⑤ ${testCase.id}/execution: phase '${expect.failure_reason.phase}' reason "${reason}"`
          + ` does not mention "${expect.failure_reason.contains}"`,
        );
      }
    }
  } finally {
    console.warn = realWarn;
    if (previousRoot === undefined) delete process.env["TRADING_DATA_ROOT"];
    else process.env["TRADING_DATA_ROOT"] = previousRoot;
    rmSync(root, { recursive: true, force: true });
  }
  if (violations.length > 0 && warnings.length > 0) {
    violations.push(`⑤ ${testCase.id}/execution: engine warned — ${warnings.join(" | ")}`);
  }
  return violations;
}

// ── the eval ─────────────────────────────────────────────────────────────────

export async function runComplexStrategyEval(): Promise<EvalResult> {
  const cases = loadCases();
  const gateViolations: string[] = [];

  let expressionChecked = 0;
  let expressionCorrect = 0;
  let behaviourChecked = 0;
  let behaviourCorrect = 0;
  let executionChecked = 0;
  let executionCorrect = 0;

  for (const testCase of cases) {
    expressionChecked += 1;
    const parsed = tryParsePriceStrategy(normalizePriceStrategyInput(testCase.strategy));
    const expectedAccepted = testCase.expression === "accepted";

    if (parsed.ok !== expectedAccepted) {
      const detail = parsed.ok ? "accepted" : `rejected (${parsed.issues.join("; ")})`;
      gateViolations.push(`⑤ ${testCase.id}: expected the DSL to ${testCase.expression} this plan, got ${detail}`);
      continue;
    }
    expressionCorrect += 1;
    if (!parsed.ok) continue;

    for (const behaviour of testCase.behaviour ?? []) {
      behaviourChecked += 1;
      const phase = parsed.value.phases.find((candidate) => candidate.id === behaviour.phase);
      if (!phase) {
        gateViolations.push(`⑤ ${testCase.id}: no phase '${behaviour.phase}' to replay`);
        continue;
      }
      // Each behaviour case gets its own copy: a latch opened by one series must
      // not decide the next one.
      const fired = replayPhase(structuredClone(phase), behaviour.series).fired;
      if (fired === behaviour.expectFire) behaviourCorrect += 1;
      else {
        gateViolations.push(
          `⑤ ${testCase.id}/${behaviour.phase}: fired=${fired}, expected=${behaviour.expectFire} — ${behaviour.why}`,
        );
      }
    }

    if (testCase.execution) {
      executionChecked += 1;
      const violations = await runExecution(testCase, parsed.value);
      if (violations.length === 0) executionCorrect += 1;
      else gateViolations.push(...violations);
    }
  }

  const expressionRate = expressionChecked === 0 ? 1 : expressionCorrect / expressionChecked;
  const behaviourRate = behaviourChecked === 0 ? 1 : behaviourCorrect / behaviourChecked;
  const executionRate = executionChecked === 0 ? 1 : executionCorrect / executionChecked;

  return {
    category: "complex-strategy",
    metrics: {
      expression_rate: expressionRate,
      behaviour_rate: behaviourRate,
      execution_rate: executionRate,
      strategies: expressionChecked,
      behaviour_cases: behaviourChecked,
      execution_cases: executionChecked,
    },
    gateViolations,
    lines: [
      `⑤ complex:  expressible ${pct(expressionRate)} (${expressionCorrect}/${expressionChecked} plans)`,
      `            behaviour  ${pct(behaviourRate)} (${behaviourCorrect}/${behaviourChecked} cases)`
      + ` · executed ${pct(executionRate)} (${executionCorrect}/${executionChecked} plans end to end)`,
    ],
  };
}
