/**
 * End-to-end smoke for the half of the engine the unit tests stub out.
 *
 * Everything up to "the condition is true" is covered elsewhere. What has never
 * been exercised as one piece is what happens next: the executor runs, guardrails
 * decide, a fill is recorded, the position and the day's PnL move, the phase
 * graph advances, and OCO peers are cancelled — all against the real persistence
 * layer rather than a stub.
 *
 * Only the price feed and the clock are faked here. The executor, the store, the
 * cost-basis ledger and the workflow are the production ones.
 *
 * NOTE ON "REAL": no order reaches a broker. `mode` is `paper` or `shadow` only,
 * every execution records `broker_order_submitted: false`, and nothing in the
 * repo talks to a trading API. "Real" here means the engine genuinely runs its
 * whole recorded-fill path and leaves real files behind, not that money moves.
 *
 * Run: node --env-file=.env --experimental-strip-types --experimental-sqlite \
 *        scripts/smoke/trade-engine-smoke.ts
 */
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The persistence layer roots itself at `process.cwd()/data` when it loads, so the
// working directory has to move before anything imports it. Everything the smoke
// writes then lands in a throwaway directory instead of the developer's own.
const SANDBOX = mkdtempSync(join(tmpdir(), "trade-engine-smoke-"));
const REPO = process.cwd();
process.chdir(SANDBOX);

const { runOnce, resetMonitorState } = await import(join(REPO, "src/trading/strategyMonitor.ts"));
const { saveStrategy, loadStrategy, listExecutions } = await import(join(REPO, "src/trading/persistence/strategyStore.ts"));
const { normalizePriceStrategyInput, tryParsePriceStrategy } = await import(
  join(REPO, "mcp_tools/trading/strategy/priceStrategy.ts")
);

type Json = Record<string, unknown>;

/** A Friday, 10:00 Eastern: inside the regular session the monitor gates on. */
const NOW = new Date("2026-08-14T14:00:00Z");

let failures = 0;
let checks = 0;

function check(label: string, condition: boolean, detail?: unknown): void {
  checks += 1;
  if (condition) {
    console.log(`  ✔ ${label}`);
    return;
  }
  failures += 1;
  console.log(`  ✘ ${label}`);
  if (detail !== undefined) console.log(`      ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
}

/** A feed that answers with whatever price the scenario is currently at. */
function feedAt(price: () => number | undefined) {
  return {
    start() {}, stop() {},
    latestPrice: async () => price() ?? 0,
    latestSnapshot: async () => { throw new Error("unused"); },
    currentPrice: () => price(),
    window: () => [],
    isArmed: () => true,
    reconcileStrategySymbols: () => {},
    recordPrice: () => {},
    subscribePrice: () => () => {},
    sweep() {},
    status: () => ({ state: "connected", pinned: 0, leased: 0, capacity: 30, overflow: [] }),
  };
}

/** Normalizes and parses a plan exactly as create_strategy would, then stores it active. */
async function admit(id: string, plan: Json): Promise<void> {
  const parsed = tryParsePriceStrategy(normalizePriceStrategyInput(plan));
  if (!parsed.ok) throw new Error(`plan ${id} was rejected: ${parsed.issues.join("; ")}`);
  await saveStrategy({
    id,
    owner: "smoke",
    symbol: String(plan["symbol"]),
    status: "active",
    created_at: NOW.toISOString(),
    dsl: parsed.value,
  });
}

/** One monitor pass at `price`, with the real executor and the real store. */
async function tick(price: number, at: Date = NOW): Promise<void> {
  await runOnce(at, { feed: feedAt(() => price), fetchPrice: async () => price });
}

function readJson(path: string): Json | undefined {
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Json) : undefined;
}

// ── Scenario 1: a bracket, from trigger through fill to OCO cancellation ──────

async function bracket(): Promise<void> {
  console.log("\n① A bracket runs end to end: entry fills, the target's anchor is seeded from that fill, the stop is cancelled when the target fills.");
  resetMonitorState();

  await admit("strat-bracket", {
    name: "Bracket", symbol: "AAPL", mode: "paper",
    phases: [
      { id: "entry", name: "Entry",
        condition: { type: "absolute_threshold", direction: "down", price: 100 },
        action: { side: "BUY", size: { type: "fixed_base_qty", value: 10 }, order_type: "market" },
        recurrence: { mode: "one_shot" } },
      { id: "target", name: "Target", depends_on: ["entry"], activate_on: "first_fill",
        price_anchor: { type: "phase_fill", phase_id: "entry" }, cancel_group: "exit",
        condition: { type: "relative_change", direction: "up", pct: 6 },
        action: { side: "SELL", size: { type: "pct_of_position", value: 100 }, order_type: "market" },
        recurrence: { mode: "one_shot" } },
      { id: "stop", name: "Stop", depends_on: ["entry"], activate_on: "first_fill",
        price_anchor: { type: "phase_fill", phase_id: "entry" }, cancel_group: "exit",
        condition: { type: "relative_change", direction: "down", pct: 3 },
        action: { side: "SELL", size: { type: "pct_of_position", value: 100 }, order_type: "market" },
        recurrence: { mode: "one_shot" } },
    ],
  });

  // Above the level: nothing should happen at all.
  await tick(105);
  check("no execution is recorded while the level is untouched", (await listExecutions("strat-bracket")).length === 0);

  // Through the level: the entry must fill and leave records behind.
  await tick(99);
  const afterEntry = await listExecutions("strat-bracket");
  check("the entry produced exactly one execution record", afterEntry.length === 1, afterEntry.map((e: Json) => e["phase_id"]));

  const entryRecord = afterEntry[0] as Json | undefined;
  const entryOrder = (entryRecord?.["order_result"] ?? {}) as Json;
  check("the record carries a fill price and quantity", entryOrder["fill_price"] !== undefined && entryOrder["quantity"] === 10, entryOrder);
  check("the record is honest that nothing reached a broker", entryOrder["simulated"] === true && entryOrder["broker_order_submitted"] === false, entryOrder);

  const costBasis = readJson(join(SANDBOX, "data", "trading", "cost_basis.json"));
  const aapl = (costBasis?.["AAPL"] ?? {}) as Json;
  check("the position ledger on disk shows the 10 shares", Number(aapl["qty"]) === 10, costBasis);

  const stored = await loadStrategy("strat-bracket");
  const phases = stored?.dsl.phases as Json[];
  const byId = (id: string): Json => phases.find((p) => p["id"] === id) as Json;
  check("the entry phase is completed", byId("entry")["status"] === "completed", byId("entry")["status"]);
  check("the entry recorded its fill on the phase", (byId("entry")["last_fill"] as Json | undefined)?.["price"] !== undefined);

  const fillPrice = Number(((byId("entry")["last_fill"] ?? {}) as Json)["price"]);
  check("both exits activated once the entry filled",
    byId("target")["status"] === "active" && byId("stop")["status"] === "active",
    { target: byId("target")["status"], stop: byId("stop")["status"] });
  check("the target's anchor is the actual fill price, not the plan price",
    Number((byId("target")["condition"] as Json)["reference_price"]) === fillPrice,
    { anchor: (byId("target")["condition"] as Json)["reference_price"], fill: fillPrice });

  // Up through the target: it fills and cancels its OCO peer.
  await tick(fillPrice * 1.07);
  const afterTarget = await listExecutions("strat-bracket");
  check("the target produced a second execution record", afterTarget.length === 2, afterTarget.map((e: Json) => e["phase_id"]));

  const done = await loadStrategy("strat-bracket");
  const donePhases = done?.dsl.phases as Json[];
  const doneById = (id: string): Json => donePhases.find((p) => p["id"] === id) as Json;
  check("the target is completed", doneById("target")["status"] === "completed", doneById("target")["status"]);
  check("the stop was cancelled by the OCO group", doneById("stop")["status"] === "cancelled", doneById("stop")["status"]);
  check("the cancellation says which phase closed the group",
    String(doneById("stop")["cancel_reason"] ?? "").includes("exit"), doneById("stop")["cancel_reason"]);
  check("the strategy itself is finished", done?.status === "completed", done?.status);

  const flat = readJson(join(SANDBOX, "data", "trading", "cost_basis.json"));
  check("the position is flat again after the exit", Number(((flat?.["AAPL"] ?? {}) as Json)["qty"] ?? 0) === 0, flat);

  const pnlFile = join(SANDBOX, "data", "trading", `daily_pnl_${NOW.toISOString().slice(0, 10)}.json`);
  const pnl = readJson(pnlFile);
  check("the day's PnL ledger recorded the round trip", pnl !== undefined, pnlFile);
  if (pnl) {
    check("the realized PnL is positive after selling 7% above cost", Number(pnl["realized_pnl_usd"] ?? 0) > 0, pnl);
  }
}

// ── Scenario 2: a guardrail actually blocks ──────────────────────────────────

async function guardrail(): Promise<void> {
  console.log("\n② A notional guardrail refuses the trade rather than trimming it.");
  resetMonitorState();

  await admit("strat-guard", {
    name: "Oversized", symbol: "MSFT", mode: "paper",
    guardrails: { max_notional_usd: 100 },
    phases: [
      { id: "entry", name: "Entry",
        condition: { type: "absolute_threshold", direction: "down", price: 100 },
        action: { side: "BUY", size: { type: "fixed_base_qty", value: 50 }, order_type: "market" },
        recurrence: { mode: "one_shot" } },
    ],
  });

  await tick(99);
  const records = await listExecutions("strat-guard");
  check("no execution is recorded when the guardrail refuses", records.length === 0, records);

  const stored = await loadStrategy("strat-guard");
  const phase = (stored?.dsl.phases as Json[])[0] as Json;
  check("the phase is paused rather than silently retried", phase["status"] === "paused", phase["status"]);
  check("the reason names the guardrail and the numbers",
    String(phase["failure_reason"] ?? "").includes("max_notional_usd"), phase["failure_reason"]);

  const costBasis = readJson(join(SANDBOX, "data", "trading", "cost_basis.json"));
  check("no position was opened", ((costBasis?.["MSFT"] ?? {}) as Json)["qty"] === undefined
    || Number(((costBasis?.["MSFT"] ?? {}) as Json)["qty"]) === 0, costBasis);
}

// ── Scenario 3: a tree condition behind a price anchor ───────────────────────

async function anchoredTree(): Promise<void> {
  console.log("\n③ An exit whose condition is a tree, anchored to the entry's fill.");
  resetMonitorState();

  await admit("strat-tree", {
    name: "Anchored tree", symbol: "NVDA", mode: "paper",
    phases: [
      { id: "entry", name: "Entry",
        condition: { type: "absolute_threshold", direction: "down", price: 100 },
        action: { side: "BUY", size: { type: "fixed_base_qty", value: 5 }, order_type: "market" },
        recurrence: { mode: "one_shot" } },
      // The schema accepts this: the tree holds an anchorable leaf. Whether the
      // anchor actually reaches that leaf on activation is what this checks.
      { id: "exit", name: "Exit", depends_on: ["entry"], activate_on: "first_fill",
        price_anchor: { type: "phase_fill", phase_id: "entry" },
        condition: { type: "any", conditions: [
          { type: "relative_change", direction: "up", pct: 6 },
          { type: "absolute_threshold", direction: "up", price: 500 },
        ] },
        action: { side: "SELL", size: { type: "pct_of_position", value: 100 }, order_type: "market" },
        recurrence: { mode: "one_shot" } },
    ],
  });

  await tick(99);
  const stored = await loadStrategy("strat-tree");
  const exit = (stored?.dsl.phases as Json[]).find((p) => p["id"] === "exit") as Json;
  check("the anchored exit activated after the entry filled", exit["status"] === "active", exit["status"]);

  const arms = ((exit["condition"] ?? {}) as Json)["conditions"] as Json[] | undefined;
  const anchored = arms?.find((arm) => arm["type"] === "relative_change");
  check("the anchor reached the relative_change leaf inside the tree",
    anchored?.["reference_price"] !== undefined, exit["condition"]);
}

// ── run ──────────────────────────────────────────────────────────────────────

console.log(`=== Trade engine smoke — sandbox ${SANDBOX} ===`);
await bracket();
await guardrail();
await anchoredTree();

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures > 0) {
  console.log(`\n${failures} FAILED. The sandbox is left in place for inspection:\n  ${SANDBOX}`);
  process.exit(1);
}
process.exit(0);
