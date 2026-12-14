import { z } from "zod";
import { actionSchema, recurrenceSchema, type ConditionLeaf } from "./priceTrigger.ts";
import { conditionLeaves, conditionSchema, type Condition } from "./condition.ts";

const priceAnchorSchema = z.object({
  type: z.literal("phase_fill"),
  phase_id: z.string().min(1),
});

const phaseFillSchema = z.object({
  execution_id: z.string().min(1),
  price: z.number().positive(),
  quantity: z.number().positive(),
  side: z.enum(["BUY", "SELL"]),
  at: z.string().min(1),
});

export const strategyPhaseSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  status: z.enum(["waiting", "active", "running", "completed", "paused", "cancelled", "failed"]).default("active"),
  depends_on: z.array(z.string().min(1)).default([]),
  activate_on: z.enum(["first_fill", "phase_completed"]).default("phase_completed"),
  price_anchor: priceAnchorSchema.optional(),
  cancel_group: z.string().min(1).optional(),
  /**
   * Narrows when this phase may fire, inside the regular session. Eastern time,
   * the same clock the calendar uses. The global gate already prevents anything
   * from firing outside 09:30-16:00, so a window outside that range is a typo
   * rather than an intention, and is rejected.
   */
  session_window: z.object({
    from: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use HH:MM in Eastern time"),
    to: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use HH:MM in Eastern time"),
  }).optional(),
  condition: conditionSchema,
  action: actionSchema,
  recurrence: recurrenceSchema,
  last_fill: phaseFillSchema.optional(),
  cancel_reason: z.string().optional(),
  failure_reason: z.string().optional(),
});

export const priceStrategySchema = z.object({
  name: z.string().min(1),
  symbol: z.string().regex(/^[A-Z]{1,5}(?:\.[A-Z])?$/, "use a US stock or ETF ticker such as AAPL or BRK.B"),
  mode: z.enum(["paper", "shadow"]).default("paper"),
  phases: z.array(strategyPhaseSchema).min(1),
  guardrails: z
    .object({
      max_notional_usd: z.number().positive().optional(),
      total_budget_usd: z.number().positive().optional(),
    })
    .optional(),
}).superRefine((strategy, context) => {
  const phaseById = new Map<string, (typeof strategy.phases)[number]>();
  for (const [index, phase] of strategy.phases.entries()) {
    if (phaseById.has(phase.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["phases", index, "id"],
        message: `duplicate phase id '${phase.id}'`,
      });
    } else {
      phaseById.set(phase.id, phase);
    }
  }

  for (const [index, phase] of strategy.phases.entries()) {
    if (new Set(phase.depends_on).size !== phase.depends_on.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["phases", index, "depends_on"], message: "phase dependencies must be unique" });
    }
    for (const dependencyId of phase.depends_on) {
      if (dependencyId === phase.id) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ["phases", index, "depends_on"], message: "a phase cannot depend on itself" });
      } else if (!phaseById.has(dependencyId)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ["phases", index, "depends_on"], message: `unknown phase dependency '${dependencyId}'` });
      } else {
        const dependency = phaseById.get(dependencyId)!;
        if (phase.activate_on === "phase_completed" && dependency.recurrence.mode === "recurring" && dependency.recurrence.max_triggers === undefined) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["phases", index, "activate_on"],
            message: `phase '${dependencyId}' recurs without max_triggers and can never satisfy phase_completed; use first_fill or add max_triggers`,
          });
        }
      }
    }
    const window = phase.session_window;
    if (window) {
      const from = hhmmToMinutes(window.from);
      const to = hhmmToMinutes(window.to);
      if (from >= to) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["phases", index, "session_window"],
          message: "session_window.from must be earlier than session_window.to",
        });
      }
      // Outside the regular session nothing is evaluated at all, so a window
      // reaching past it asks for something that can never happen.
      if (from < 9 * 60 + 30 || to > 16 * 60) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["phases", index, "session_window"],
          message: "session_window must fall inside the regular session, 09:30 to 16:00 Eastern",
        });
      }
    }

    // An anchor feeds every leaf in the tree that can take one, so these checks
    // are about the tree as a whole rather than about a single trigger.
    const leaves = conditionLeaves(phase.condition);
    const anchorable = leaves.filter((leaf) => leaf.type === "relative_change" || leaf.type === "trailing_stop");
    if (phase.price_anchor) {
      if (!phase.depends_on.includes(phase.price_anchor.phase_id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["phases", index, "price_anchor", "phase_id"],
          message: "price_anchor.phase_id must also appear in depends_on",
        });
      }
      if (anchorable.length === 0) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["phases", index, "price_anchor"],
          message: "price_anchor needs at least one relative_change or trailing_stop leaf in the condition to anchor",
        });
      }
      if (anchorable.some((leaf) => leaf.reference_price !== undefined)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["phases", index, "condition"],
          message: "do not set reference_price when price_anchor supplies it from a phase fill",
        });
      }
    }
    if (!phase.price_anchor && leaves.some((leaf) => leaf.type === "relative_change" && leaf.reference_price === undefined)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["phases", index, "condition"],
        message: "relative_change requires either reference_price or a phase_fill price_anchor",
      });
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (phaseId: string): boolean => {
    if (visiting.has(phaseId)) return true;
    if (visited.has(phaseId)) return false;
    visiting.add(phaseId);
    const phase = phaseById.get(phaseId);
    if (phase?.depends_on.some((dependencyId) => phaseById.has(dependencyId) && visit(dependencyId))) return true;
    visiting.delete(phaseId);
    visited.add(phaseId);
    return false;
  };
  for (const [index, phase] of strategy.phases.entries()) {
    if (visit(phase.id)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["phases", index, "depends_on"], message: "phase dependencies must not contain a cycle" });
      break;
    }
  }
});

export type StrategyPhase = z.infer<typeof strategyPhaseSchema>;
export type PriceStrategyDSL = z.infer<typeof priceStrategySchema>;

export function parsePriceStrategy(value: unknown): PriceStrategyDSL {
  return priceStrategySchema.parse(value);
}

export function tryParsePriceStrategy(
  value: unknown,
): { ok: true; value: PriceStrategyDSL } | { ok: false; issues: string[] } {
  const result = priceStrategySchema.safeParse(value);
  if (result.success) return { ok: true, value: result.data };
  const issues = result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
  return { ok: false, issues };
}

function hhmmToMinutes(value: string): number {
  const [hours, minutes] = value.split(":");
  return Number(hours) * 60 + Number(minutes);
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function toNum(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number.parseFloat(v.replace(/[%\s,]/g, ""));
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function firstNum(o: Record<string, unknown>, keys: string[]): number | undefined {
  for (const k of keys) {
    const n = toNum(o[k]);
    if (n !== undefined) return n;
  }
  return undefined;
}

function normalizeSymbol(raw: string): string {
  return raw.trim().toUpperCase();
}

function slug(value: string, fallback: string): string {
  const s = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return s || fallback;
}

function normalizeTrigger(raw: unknown): Record<string, unknown> {
  const t = asObj(raw);
  const src = { ...asObj(t["params"]), ...t };
  const out: Record<string, unknown> = {};
  const type = str(src["type"]).toLowerCase();
  if (type) out["type"] = type;
  let direction = str(src["direction"]).toLowerCase();
  const pct = firstNum(src, ["pct", "percentage", "percent", "change_percent", "percentage_change", "retrace_pct", "drawdown_pct", "change"]);
  const win = firstNum(src, ["window_minutes", "window", "minutes", "window_min", "time_window_minutes"]);
  const price = firstNum(src, ["price", "level", "target_price", "price_level"]);
  const referencePrice = firstNum(src, ["reference_price", "anchor_price"]);
  const threshold = firstNum(src, ["threshold", "rsi_threshold", "level"]);
  if (pct !== undefined) {
    out["pct"] = Math.abs(pct);
    if (!direction && pct < 0) direction = "down";
    if (!direction && pct > 0 && type === "rolling_change") direction = "up";
  }
  if (win !== undefined) out["window_minutes"] = win;
  if (price !== undefined) out["price"] = price;
  if (referencePrice !== undefined) out["reference_price"] = referencePrice;
  if (threshold !== undefined) {
    if (type === "absolute_threshold" && price === undefined) out["price"] = threshold;
    else out["threshold"] = threshold;
  }
  if (["up", "down", "above", "below", "bullish", "bearish", "above_upper", "below_lower", "inside"].includes(direction)) {
    out["direction"] = direction;
  }
  const timeframe = str(src["timeframe"] || src["time_frame"] || src["interval"]);
  if (timeframe) out["timeframe"] = timeframe;
  const period = firstNum(src, ["period", "rsi_period"]);
  const fastPeriod = firstNum(src, ["fast_period", "fast"]);
  const slowPeriod = firstNum(src, ["slow_period", "slow"]);
  const signalPeriod = firstNum(src, ["signal_period", "signal"]);
  if (period !== undefined) out["period"] = period;
  if (fastPeriod !== undefined) out["fast_period"] = fastPeriod;
  if (slowPeriod !== undefined) out["slow_period"] = slowPeriod;
  if (signalPeriod !== undefined) out["signal_period"] = signalPeriod;
  const averageType = str(src["average_type"] || src["ma_type"]).toLowerCase();
  if (averageType) out["average_type"] = averageType;
  const stdMult = firstNum(src, ["std_mult", "std", "stddev", "standard_deviations"]);
  if (stdMult !== undefined) out["std_mult"] = stdMult;
  // `value` is atr_threshold's level. It is read only for that type: several other
  // leaves carry a `value` in loose input meaning something else entirely.
  if (type === "atr_threshold") {
    const value = firstNum(src, ["value", "atr", "level"]);
    if (value !== undefined) out["value"] = value;
    const unit = str(src["unit"]).toLowerCase();
    if (unit === "absolute" || unit === "pct_of_price") out["unit"] = unit;
  }
  const multiple = firstNum(src, ["multiple", "times", "multiplier", "x"]);
  if (multiple !== undefined) out["multiple"] = multiple;
  const confirm = str(src["confirm"]).toLowerCase();
  if (confirm === "bar_close" || confirm === "intrabar") out["confirm"] = confirm;
  return out;
}

const COMBINATORS = new Set(["all", "any", "not", "ever"]);

/**
 * Normalizes a condition, which may be a bare leaf or a tree. Anything whose
 * `type` is not a combinator is handed to the leaf normalizer unchanged, so a
 * single-condition phase normalizes exactly as it did before trees existed.
 */
function normalizeCondition(raw: unknown): Record<string, unknown> {
  const node = asObj(raw);
  const type = str(node["type"]).toLowerCase();
  if (!COMBINATORS.has(type)) return normalizeTrigger(raw);
  if (type === "all" || type === "any") {
    const children = Array.isArray(node["conditions"]) ? node["conditions"] : [];
    return { type, conditions: children.map(normalizeCondition) };
  }
  if (type === "ever") {
    const out: Record<string, unknown> = { type, condition: normalizeCondition(node["condition"]) };
    const latchedAt = str(node["latched_at"]);
    if (latchedAt) out["latched_at"] = latchedAt;
    return out;
  }
  return { type, condition: normalizeCondition(node["condition"]) };
}

function normalizeAction(raw: unknown): Record<string, unknown> {
  const src = { ...asObj(asObj(raw)["params"]), ...asObj(raw) };
  const side = str(src["side"] || src["op"] || src["action"]).toUpperCase();
  let orderType = str(src["order_type"] || src["type"]).toLowerCase();
  if (orderType.includes("marketable") || orderType === "limit") orderType = "marketable_limit";
  else if (orderType.includes("market")) orderType = "market";
  else if (!orderType) orderType = "marketable_limit";

  const existing = asObj(src["size"]);
  let sizeType = str(existing["type"]);
  let sizeVal = toNum(existing["value"]);
  if (!sizeType) {
    const pctPos = firstNum(src, ["percentage_of_balance", "percentage_of_position", "base_size_pct", "position_pct", "pct_of_position"]);
    const pctPort = firstNum(src, ["percentage_of_portfolio", "pct_of_portfolio", "portfolio_pct"]);
    const quote = firstNum(src, ["quote_size", "quote_usd", "usd", "fixed_quote_usd", "amount_usd", "notional_usd"]);
    const base = src["base_size"] ?? src["base_qty"] ?? src["quantity"] ?? src["fixed_base_qty"];
    if (pctPos !== undefined) { sizeType = "pct_of_position"; sizeVal = pctPos; }
    else if (pctPort !== undefined) { sizeType = "pct_of_portfolio"; sizeVal = pctPort; }
    else if (quote !== undefined) { sizeType = "fixed_quote_usd"; sizeVal = quote; }
    else if (base !== undefined) {
      const bs = str(base).toLowerCase();
      if (bs === "all" || bs === "everything" || bs === "100%" || bs === "100") { sizeType = "pct_of_position"; sizeVal = 100; }
      else { const bn = toNum(base); if (bn !== undefined) { sizeType = "fixed_base_qty"; sizeVal = bn; } }
    }
  }

  // Risk-based sizing carries different fields from the four fixed rules, so it
  // is read straight through rather than squeezed into type/value.
  if (str(existing["type"]) === "risk_based_atr" || src["risk_pct"] !== undefined) {
    const riskPct = firstNum(existing, ["risk_pct"]) ?? firstNum(src, ["risk_pct", "risk_percent"]);
    if (riskPct !== undefined) {
      const risk: Record<string, unknown> = { type: "risk_based_atr", risk_pct: riskPct };
      const period = firstNum(existing, ["atr_period"]) ?? firstNum(src, ["atr_period"]);
      const multiple = firstNum(existing, ["atr_multiple"]) ?? firstNum(src, ["atr_multiple"]);
      const tf = str(existing["timeframe"]) || str(src["timeframe"]);
      if (period !== undefined) risk["atr_period"] = period;
      if (multiple !== undefined) risk["atr_multiple"] = multiple;
      if (tf) risk["timeframe"] = tf;
      sizeType = "";
      const out: Record<string, unknown> = { size: risk };
      if (side) out["side"] = side;
      out["order_type"] = orderType;
      const slip = firstNum(src, ["max_slippage_bps", "slippage_bps", "slippage_bps_max"]);
      out["max_slippage_bps"] = slip ?? 50;
      return out;
    }
  }

  const out: Record<string, unknown> = {};
  if (side) out["side"] = side;
  out["order_type"] = orderType;
  if (sizeType && sizeVal !== undefined) out["size"] = { type: sizeType, value: sizeVal };
  const slip = firstNum(src, ["max_slippage_bps", "slippage_bps", "slippage_bps_max"]);
  out["max_slippage_bps"] = slip ?? 50;
  return out;
}

function normalizeRecurrence(raw: unknown): Record<string, unknown> {
  if (typeof raw === "string") {
    const recurring = /recur|repeat|each|every/.test(raw.toLowerCase());
    return { mode: recurring ? "recurring" : "one_shot", reanchor: false, trigger_count: 0 };
  }
  const r = asObj(raw);
  let mode = str(r["mode"]).toLowerCase();
  if (mode === "once" || mode === "one-shot" || mode === "oneshot") mode = "one_shot";
  if (mode === "repeat" || mode === "repeating") mode = "recurring";
  const max = firstNum(r, ["max_triggers", "max_executions", "times", "count", "max_count", "repeat_count"]);
  const cooldown = firstNum(r, ["cooldown_minutes", "cooldown", "cooldown_min"]);
  if (mode !== "one_shot" && mode !== "recurring") mode = max !== undefined && max > 1 ? "recurring" : "one_shot";
  const out: Record<string, unknown> = { mode, reanchor: typeof r["reanchor"] === "boolean" ? r["reanchor"] : false, trigger_count: 0 };
  if (max !== undefined) out["max_triggers"] = max;
  if (cooldown !== undefined) out["cooldown_minutes"] = cooldown;
  return out;
}

function normalizePhase(raw: unknown, index: number): Record<string, unknown> {
  const p = asObj(raw);
  const name = str(p["name"]) || `Phase ${index + 1}`;
  const dependencies = Array.isArray(p["depends_on"])
    ? p["depends_on"].map(str).filter(Boolean)
    : [];
  const activateOn = str(p["activate_on"]).toLowerCase();
  const rawAnchor = asObj(p["price_anchor"]);
  const anchorPhaseId = str(rawAnchor["phase_id"]);
  const priceAnchor = str(rawAnchor["type"]).toLowerCase() === "phase_fill" && anchorPhaseId
    ? { type: "phase_fill", phase_id: anchorPhaseId }
    : undefined;
  const out: Record<string, unknown> = {
    id: str(p["id"]) || slug(name, `phase-${index + 1}`),
    name,
    status: dependencies.length > 0 ? "waiting" : "active",
    depends_on: dependencies,
    activate_on: activateOn === "first_fill" ? "first_fill" : "phase_completed",
    condition: normalizeCondition(p["condition"]),
    action: normalizeAction(p["action"]),
    recurrence: normalizeRecurrence(p["recurrence"]),
  };
  if (priceAnchor) out["price_anchor"] = priceAnchor;
  const cancelGroup = str(p["cancel_group"]);
  if (cancelGroup) out["cancel_group"] = cancelGroup;
  const rawWindow = asObj(p["session_window"]);
  const from = str(rawWindow["from"]);
  const to = str(rawWindow["to"]);
  if (from && to) out["session_window"] = { from, to };
  return out;
}

export function normalizePriceStrategyInput(input: Record<string, unknown>): Record<string, unknown> {
  const rawPhases = Array.isArray(input["phases"]) ? input["phases"] : [];
  const out: Record<string, unknown> = {
    name: str(input["name"]) || "Price strategy",
    symbol: normalizeSymbol(str(input["symbol"])),
    phases: rawPhases.map(normalizePhase),
  };
  const mode = str(input["mode"]).toLowerCase();
  // Preserve an explicit unsupported mode so schema validation rejects it
  // instead of silently changing a requested live strategy into paper mode.
  out["mode"] = mode === "shadow" || mode === "live" ? mode : "paper";
  if (input["guardrails"] !== undefined) out["guardrails"] = input["guardrails"];
  return out;
}

function summarizeLeaf(t: ConditionLeaf): string {
  switch (t.type) {
    case "rolling_change":
      return `${t.direction === "down" ? "drops" : "rises"} ${t.pct}% within ${t.window_minutes}m`;
    case "absolute_threshold":
      return `price ${t.direction === "down" ? "<" : ">"} ${t.price}`;
    case "trailing_stop":
      return `trailing ${t.direction === "down" ? "stop" : "rebound"} ${t.pct}%`;
    case "relative_change":
      return `${t.direction === "down" ? "falls" : "rises"} ${t.pct}% from its anchor`;
    case "rsi_threshold":
      return `${t.timeframe} RSI(${t.period}) ${t.direction === "below" ? "<" : ">"} ${t.threshold}${confirmSuffix(t)}`;
    case "macd_cross":
      return `${t.timeframe} MACD(${t.fast_period},${t.slow_period},${t.signal_period}) ${t.direction} cross${confirmSuffix(t)}`;
    case "moving_average_cross":
      return `${t.timeframe} ${t.average_type.toUpperCase()}(${t.fast_period},${t.slow_period}) ${t.direction} cross${confirmSuffix(t)}`;
    case "bollinger_band":
      return t.direction === "inside"
        ? `${t.timeframe} price inside Bollinger(${t.period},${t.std_mult})${confirmSuffix(t)}`
        : `${t.timeframe} price ${t.direction === "above_upper" ? "above upper" : "below lower"} Bollinger(${t.period},${t.std_mult})${confirmSuffix(t)}`;
    case "atr_threshold":
      return `${t.timeframe} ATR(${t.period}) ${t.direction === "below" ? "<" : ">"} ${t.value}${t.unit === "pct_of_price" ? "% of price" : ""}${confirmSuffix(t)}`;
    case "volume_surge":
      return `${t.timeframe} volume ≥ ${t.multiple}× its ${t.period}-bar average${confirmSuffix(t)}`;
    case "vwap_cross":
      return `${t.timeframe} price ${t.direction} cross of VWAP${confirmSuffix(t)}`;
  }
}

/** Names the confirmation mode only when it differs from the leaf's default. */
function confirmSuffix(leaf: ConditionLeaf): string {
  if (!("confirm" in leaf) || leaf.confirm === undefined) return "";
  return leaf.confirm === "bar_close" ? " (on bar close)" : " (intrabar)";
}

/**
 * A condition in one line. Combinators are parenthesised so precedence is never
 * left to the reader's guess — the approval screen renders anything deeper than
 * one level as an indented tree instead, but this stays the single-line form
 * used in logs and tool summaries.
 */
export function summarizeCondition(condition: Condition): string {
  switch (condition.type) {
    case "all":
      return `(${condition.conditions.map(summarizeCondition).join(" and ")})`;
    case "any":
      return `(${condition.conditions.map(summarizeCondition).join(" or ")})`;
    case "not":
      return `not ${summarizeCondition(condition.condition)}`;
    case "ever":
      return `has ever ${summarizeCondition(condition.condition)}`;
    default:
      return summarizeLeaf(condition);
  }
}

function summarizeSize(phase: StrategyPhase, symbol: string): string {
  const size = phase.action.size;
  if (size.type === "risk_based_atr") {
    return `${size.risk_pct}% of portfolio at risk over ${size.atr_multiple}x ATR(${size.atr_period}) ${size.timeframe}`;
  }
  return size.type === "pct_of_position"
    ? `${size.value}% of position`
    : size.type === "pct_of_portfolio"
      ? `${size.value}% of portfolio`
      : size.type === "fixed_quote_usd"
        ? `$${size.value}`
        : `${size.value} ${symbol}`;
}

export function summarizeStrategyPhase(phase: StrategyPhase, symbol: string): string {
  const dependency = phase.depends_on.length > 0
    ? ` after ${phase.depends_on.join("+")} ${phase.activate_on === "first_fill" ? "fills" : "completes"}`
    : "";
  const oco = phase.cancel_group ? `, OCO ${phase.cancel_group}` : "";
  const window = phase.session_window ? `, only ${phase.session_window.from}-${phase.session_window.to} ET` : "";
  return `${phase.name}${dependency}: when ${symbol} ${summarizeCondition(phase.condition)}, ${phase.action.side} ${summarizeSize(phase, symbol)} (${phase.action.order_type}, ${phase.recurrence.mode}${oco}${window})`;
}

export function summarizePriceStrategy(s: PriceStrategyDSL): string {
  const phaseText = s.phases.map((phase) => summarizeStrategyPhase(phase, s.symbol)).join("; ");
  return `${s.name} [${s.mode}] ${s.symbol}: ${phaseText}`;
}
