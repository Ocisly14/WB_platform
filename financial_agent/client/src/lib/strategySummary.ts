import type { Condition, ConditionLeaf, PriceStrategyDSL, StrategyPhase } from "@/types/core";

/** One leaf in words. Mirrors the server's `summarizeLeaf` so both read alike. */
function leafText(t: ConditionLeaf): string {
    const confirm = t.confirm === "bar_close" ? " (on bar close)" : t.confirm === "intrabar" ? " (intrabar)" : "";
    switch (t.type) {
        case "rolling_change":
            return `${t.direction === "down" ? "drops" : "rises"} ${t.pct}% within ${t.window_minutes}m`;
        case "absolute_threshold":
            return `price ${t.direction === "down" ? "<" : ">"} ${t.price}`;
        case "relative_change":
            return `${t.direction === "down" ? "falls" : "rises"} ${t.pct}% from anchor`;
        case "trailing_stop":
            return `trailing ${t.direction === "down" ? "stop" : "rebound"} ${t.pct}%`;
        case "rsi_threshold":
            return `${t.timeframe} RSI(${t.period}) ${t.direction === "below" ? "<" : ">"} ${t.threshold}${confirm}`;
        case "macd_cross":
            return `${t.timeframe} MACD(${t.fast_period},${t.slow_period},${t.signal_period}) ${t.direction} cross${confirm}`;
        case "moving_average_cross":
            return `${t.timeframe} ${t.average_type?.toUpperCase()}(${t.fast_period},${t.slow_period}) ${t.direction} cross${confirm}`;
        case "bollinger_band":
            return t.direction === "inside"
                ? `${t.timeframe} inside Bollinger(${t.period},${t.std_mult})${confirm}`
                : `${t.timeframe} ${t.direction === "above_upper" ? "above upper" : "below lower"} Bollinger(${t.period},${t.std_mult})${confirm}`;
        case "atr_threshold":
            return `${t.timeframe} ATR(${t.period}) ${t.direction === "below" ? "<" : ">"} ${t.value}${t.unit === "pct_of_price" ? "% of price" : ""}${confirm}`;
        case "volume_surge":
            return `${t.timeframe} volume >= ${t.multiple}x its ${t.period}-bar average${confirm}`;
        case "vwap_cross":
            return `${t.timeframe} ${t.direction} cross of VWAP${confirm}`;
    }
}

/** Depth of a condition, counting a bare leaf as 1. */
export function conditionDepth(condition: Condition): number {
    switch (condition.type) {
        case "all":
        case "any":
            return 1 + Math.max(...condition.conditions.map(conditionDepth));
        case "not":
        case "ever":
            return 1 + conditionDepth(condition.condition);
        default:
            return 1;
    }
}

/** A condition on one line, parenthesised so precedence is never guessed. */
export function conditionText(condition: Condition): string {
    switch (condition.type) {
        case "all":
            return `(${condition.conditions.map(conditionText).join(" and ")})`;
        case "any":
            return `(${condition.conditions.map(conditionText).join(" or ")})`;
        case "not":
            return `not ${conditionText(condition.condition)}`;
        case "ever":
            return `has ever ${conditionText(condition.condition)}`;
        default:
            return leafText(condition);
    }
}

export interface ConditionLine {
    depth: number;
    /** "and" / "or" / "not" / "has ever", or undefined on a leaf line. */
    connective?: string;
    text?: string;
    latched?: boolean;
}

/**
 * A condition as indented lines, for anything deeper than a single leaf.
 *
 * A nested condition squeezed into one sentence is a condition an approver skims
 * instead of reads, and approval is the only thing standing between a generated
 * strategy and a trade. One row per node, indented by depth, keeps the shape of
 * the logic visible.
 */
export function conditionLines(condition: Condition, depth = 0): ConditionLine[] {
    switch (condition.type) {
        case "all":
        case "any": {
            const head: ConditionLine = { depth, connective: condition.type === "all" ? "all of" : "any of" };
            return [head, ...condition.conditions.flatMap((child) => conditionLines(child, depth + 1))];
        }
        case "not":
            return [{ depth, connective: "not" }, ...conditionLines(condition.condition, depth + 1)];
        case "ever":
            return [
                { depth, connective: "has ever", latched: Boolean(condition.latched_at) },
                ...conditionLines(condition.condition, depth + 1),
            ];
        default:
            return [{ depth, text: leafText(condition) }];
    }
}

function phaseTrigger(phase: StrategyPhase): string {
    return conditionText(phase.condition);
}

function phaseSize(phase: StrategyPhase): string {
    const s = phase.action.size;
    if (s.type === "risk_based_atr") return `${s.risk_pct}% risk / ${s.atr_multiple ?? 2}x ATR`;
    return s.type === "pct_of_position"
        ? `${s.value}% position`
        : s.type === "pct_of_portfolio"
            ? `${s.value}% portfolio`
            : s.type === "fixed_quote_usd"
                ? `$${s.value}`
                : `${s.value} base`;
}

export function summarizePhase(phase: StrategyPhase): string {
    const dependency = phase.depends_on.length > 0
        ? ` after ${phase.depends_on.join("+")} ${phase.activate_on === "first_fill" ? "fills" : "completes"}`
        : "";
    const oco = phase.cancel_group ? ` [OCO ${phase.cancel_group}]` : "";
    const window = phase.session_window ? ` [${phase.session_window.from}-${phase.session_window.to} ET]` : "";
    return `${phase.name}${dependency}: ${phaseTrigger(phase)} -> ${phase.action.side} ${phaseSize(phase)}${oco}${window}`;
}

export function summarizeStrategy(dsl: PriceStrategyDSL): string {
    return dsl.phases.map(summarizePhase).join(" | ");
}

export function summarizeRecurrence(dsl: PriceStrategyDSL): string {
    const recurring = dsl.phases.filter((phase) => phase.recurrence.mode === "recurring").length;
    return recurring > 0 ? `${dsl.phases.length} phases, ${recurring} recurring` : `${dsl.phases.length} phases`;
}
