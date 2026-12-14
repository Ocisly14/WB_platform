import { z } from "zod";
import { atr, bollinger, ema, macd, rsi, sma } from "../../technical/indicators.ts";
import { parseTechnicalTimeframe } from "../../technical/stockTechnicalData.ts";

const timeframe = z.string().default("1Day").refine(
  (value) => parseTechnicalTimeframe(value) !== undefined,
  "use 1Day or a 1-390 minute/hour timeframe such as 15Min, 1h, or 4Hour",
);

/**
 * When an indicator condition counts as true.
 *
 * `intrabar` judges the bar being built right now; `bar_close` waits for it to
 * close. A *threshold* ("RSI is above 70") is a fact about the present and reads
 * correctly intrabar. A *cross* is defined relative to a close: a cross seen at
 * 10am can be gone by 4pm, and a strategy that acted on it has already traded.
 * Defaults follow that split — see `leafConfirmMode`.
 */
const confirmSchema = z.enum(["bar_close", "intrabar"]).optional();

const rollingChangeTriggerSchema = z.object({
  type: z.literal("rolling_change"),
  direction: z.enum(["up", "down"]),
  pct: z.number().positive(),
  window_minutes: z.number().int().min(1).max(10080),
});

const absoluteThresholdTriggerSchema = z.object({
  type: z.literal("absolute_threshold"),
  direction: z.enum(["up", "down"]),
  price: z.number().positive(),
});

const trailingStopTriggerSchema = z.object({
  type: z.literal("trailing_stop"),
  direction: z.enum(["up", "down"]),
  pct: z.number().positive(),
  reference_price: z.number().positive().optional(),
});

const relativeChangeTriggerSchema = z.object({
  type: z.literal("relative_change"),
  direction: z.enum(["up", "down"]),
  pct: z.number().positive(),
  reference_price: z.number().positive().optional(),
});

const rsiThresholdTriggerSchema = z.object({
  type: z.literal("rsi_threshold"),
  direction: z.enum(["above", "below"]),
  threshold: z.number().min(0).max(100),
  period: z.number().int().min(2).max(100).default(14),
  timeframe,
  confirm: confirmSchema,
});

const macdCrossTriggerSchema = z.object({
  type: z.literal("macd_cross"),
  direction: z.enum(["bullish", "bearish"]),
  fast_period: z.number().int().min(2).max(200).default(12),
  slow_period: z.number().int().min(3).max(500).default(26),
  signal_period: z.number().int().min(2).max(100).default(9),
  timeframe,
  confirm: confirmSchema,
}).superRefine((trigger, context) => {
  if (trigger.fast_period >= trigger.slow_period) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "fast_period must be smaller than slow_period",
      path: ["fast_period"],
    });
  }
});

const movingAverageCrossTriggerSchema = z.object({
  type: z.literal("moving_average_cross"),
  direction: z.enum(["bullish", "bearish"]),
  average_type: z.enum(["sma", "ema"]).default("sma"),
  fast_period: z.number().int().min(2).max(200).default(20),
  slow_period: z.number().int().min(3).max(500).default(50),
  timeframe,
  confirm: confirmSchema,
}).superRefine((trigger, context) => {
  if (trigger.fast_period >= trigger.slow_period) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "fast_period must be smaller than slow_period",
      path: ["fast_period"],
    });
  }
});

const bollingerBandTriggerSchema = z.object({
  type: z.literal("bollinger_band"),
  direction: z.enum(["above_upper", "below_lower", "inside"]),
  period: z.number().int().min(2).max(200).default(20),
  std_mult: z.number().positive().max(10).default(2),
  timeframe,
  confirm: confirmSchema,
});

const atrThresholdTriggerSchema = z.object({
  type: z.literal("atr_threshold"),
  direction: z.enum(["above", "below"]),
  value: z.number().positive(),
  unit: z.enum(["absolute", "pct_of_price"]).default("absolute"),
  period: z.number().int().min(2).max(200).default(14),
  timeframe,
  confirm: confirmSchema,
});

const volumeSurgeTriggerSchema = z.object({
  type: z.literal("volume_surge"),
  multiple: z.number().positive(),
  period: z.number().int().min(2).max(200).default(20),
  timeframe,
  confirm: confirmSchema,
});

const vwapCrossTriggerSchema = z.object({
  type: z.literal("vwap_cross"),
  direction: z.enum(["bullish", "bearish"]),
  timeframe,
  confirm: confirmSchema,
});

export const conditionLeafSchema = z.union([
  rollingChangeTriggerSchema,
  absoluteThresholdTriggerSchema,
  trailingStopTriggerSchema,
  relativeChangeTriggerSchema,
  rsiThresholdTriggerSchema,
  macdCrossTriggerSchema,
  movingAverageCrossTriggerSchema,
  bollingerBandTriggerSchema,
  atrThresholdTriggerSchema,
  volumeSurgeTriggerSchema,
  vwapCrossTriggerSchema,
]);

/**
 * How much to trade.
 *
 * The first four are fixed rules: the same input always names the same size.
 * `risk_based_atr` instead holds *risk* constant and lets the size vary — a
 * quiet stock gets more shares than a violent one for the same dollar exposure,
 * which is the point.
 */
export const sizeSchema = z.union([
  z.object({
    type: z.enum(["pct_of_position", "pct_of_portfolio", "fixed_quote_usd", "fixed_base_qty"]),
    value: z.number().positive(),
  }),
  z.object({
    type: z.literal("risk_based_atr"),
    /** Share of the portfolio put at risk if the stop distance is hit, typically 1-2. */
    risk_pct: z.number().positive().max(100),
    atr_period: z.number().int().min(2).max(200).default(14),
    /** Stop distance in ATRs; quantity = risk dollars / (ATR x this). */
    atr_multiple: z.number().positive().max(20).default(2),
    timeframe,
  }),
]);

export const actionSchema = z.object({
  side: z.enum(["BUY", "SELL"]),
  size: sizeSchema,
  order_type: z.enum(["market", "marketable_limit"]),
  max_slippage_bps: z.number().int().min(0).default(50),
});

export const recurrenceSchema = z.object({
  mode: z.enum(["one_shot", "recurring"]),
  cooldown_minutes: z.number().int().min(0).optional(),
  reanchor: z.boolean().default(false),
  max_triggers: z.number().int().min(1).optional(),
  trigger_count: z.number().int().min(0).default(0),
});

export type ConditionLeaf = z.infer<typeof conditionLeafSchema>;
export type StrategyAction = z.infer<typeof actionSchema>;
export type StrategyRecurrence = z.infer<typeof recurrenceSchema>;

export interface OhlcSample {
  ts: number;
  high: number;
  low: number;
  close: number;
}

/**
 * A bar from the indicator fetch. Carries what the realtime buffer cannot:
 * volume, and the venue's own VWAP for the bar. Leaves that read either of
 * those are always technical, so they are always handed one of these.
 */
export interface TechnicalSample extends OhlcSample {
  volume: number;
  vwap: number;
}

export interface TriggerEvaluation {
  conditionMet: boolean;
  nextReferencePrice?: number;
  observed?: Record<string, number | string>;
}

/**
 * The confirmation mode a leaf runs in, applying the per-type default when the
 * author did not choose.
 *
 * Crosses default to `bar_close` because a cross is defined against a close;
 * thresholds default to `intrabar` because "RSI is below 30" is true or false
 * right now. `volume_surge` counts as a cross-like reading: a partial bar's
 * volume is always short of a full bar's, so intrabar it would fire only near
 * the close anyway, and misleadingly before that.
 */
export function leafConfirmMode(leaf: ConditionLeaf): "bar_close" | "intrabar" {
  // Keyed off the leaf's type, not off whether the key happens to be present:
  // omitting `confirm` is exactly the case the defaults below exist for.
  const explicit = "confirm" in leaf ? leaf.confirm : undefined;
  if (explicit) return explicit;
  switch (leaf.type) {
    case "macd_cross":
    case "moving_average_cross":
    case "vwap_cross":
    case "volume_surge":
      return "bar_close";
    default:
      return "intrabar";
  }
}

/**
 * Volume-bearing samples, asserted rather than proven.
 *
 * The invariant is structural: every leaf that reads volume is a technical
 * leaf, and every technical need is filled from the indicator fetch, which
 * returns `TechnicalSample`. The throw is here so that if that invariant is
 * ever broken the failure names itself instead of reading volume as `undefined`
 * and quietly deciding the condition is false.
 */
function withVolume(buffer: readonly OhlcSample[]): readonly TechnicalSample[] {
  const first = buffer[0];
  if (first !== undefined && typeof (first as TechnicalSample).volume !== "number") {
    throw new Error("a volume-based leaf was handed samples without volume; it must use the indicator fetch");
  }
  return buffer as readonly TechnicalSample[];
}

function crossed(
  previousLeft: number,
  previousRight: number,
  currentLeft: number,
  currentRight: number,
  direction: "bullish" | "bearish",
): boolean {
  return direction === "bullish"
    ? previousLeft <= previousRight && currentLeft > currentRight
    : previousLeft >= previousRight && currentLeft < currentRight;
}

/** Pure evaluation against already time-aligned OHLC samples. */
export function evaluateLeaf(
  trigger: ConditionLeaf,
  buffer: OhlcSample[],
  currentPrice: number,
): TriggerEvaluation {
  switch (trigger.type) {
    case "absolute_threshold":
      return {
        conditionMet: trigger.direction === "down" ? currentPrice < trigger.price : currentPrice > trigger.price,
        observed: { price: currentPrice, threshold: trigger.price },
      };
    case "rolling_change": {
      if (trigger.direction === "down") {
        const high = Math.max(currentPrice, ...buffer.map((sample) => sample.high));
        const changePct = high > 0 ? ((high - currentPrice) / high) * 100 : 0;
        return { conditionMet: changePct >= trigger.pct, observed: { change_pct: changePct } };
      }
      const low = Math.min(currentPrice, ...buffer.map((sample) => sample.low));
      const changePct = low > 0 ? ((currentPrice - low) / low) * 100 : 0;
      return { conditionMet: changePct >= trigger.pct, observed: { change_pct: changePct } };
    }
    case "relative_change": {
      const referencePrice = trigger.reference_price;
      if (referencePrice === undefined) return { conditionMet: false };
      const changePct = trigger.direction === "down"
        ? ((referencePrice - currentPrice) / referencePrice) * 100
        : ((currentPrice - referencePrice) / referencePrice) * 100;
      return {
        conditionMet: changePct >= trigger.pct,
        observed: { change_pct: changePct, reference_price: referencePrice },
      };
    }
    case "trailing_stop": {
      if (trigger.direction === "down") {
        const anchor = Math.max(trigger.reference_price ?? currentPrice, currentPrice);
        const retracePct = anchor > 0 ? ((anchor - currentPrice) / anchor) * 100 : 0;
        return {
          conditionMet: retracePct >= trigger.pct,
          nextReferencePrice: anchor,
          observed: { retrace_pct: retracePct, reference_price: anchor },
        };
      }
      const anchor = Math.min(trigger.reference_price ?? currentPrice, currentPrice);
      const reboundPct = anchor > 0 ? ((currentPrice - anchor) / anchor) * 100 : 0;
      return {
        conditionMet: reboundPct >= trigger.pct,
        nextReferencePrice: anchor,
        observed: { rebound_pct: reboundPct, reference_price: anchor },
      };
    }
    case "rsi_threshold": {
      const value = rsi(buffer.map((sample) => sample.close), trigger.period).at(-1);
      if (value === undefined) return { conditionMet: false };
      return {
        conditionMet: trigger.direction === "below" ? value < trigger.threshold : value > trigger.threshold,
        observed: { rsi: value, threshold: trigger.threshold },
      };
    }
    case "macd_cross": {
      const values = macd(
        buffer.map((sample) => sample.close),
        trigger.fast_period,
        trigger.slow_period,
        trigger.signal_period,
      );
      if (values.signal.length < 2) return { conditionMet: false };
      const macdOffset = values.macd.length - values.signal.length;
      const lastSignal = values.signal.length - 1;
      const previousSignal = lastSignal - 1;
      const previousMacd = values.macd[macdOffset + previousSignal]!;
      const currentMacd = values.macd[macdOffset + lastSignal]!;
      return {
        conditionMet: crossed(
          previousMacd,
          values.signal[previousSignal]!,
          currentMacd,
          values.signal[lastSignal]!,
          trigger.direction,
        ),
        observed: { macd: currentMacd, signal: values.signal[lastSignal]! },
      };
    }
    case "moving_average_cross": {
      const closes = buffer.map((sample) => sample.close);
      const calculate = trigger.average_type === "ema" ? ema : sma;
      const fast = calculate(closes, trigger.fast_period);
      const slow = calculate(closes, trigger.slow_period);
      if (slow.length < 2) return { conditionMet: false };
      const offset = fast.length - slow.length;
      const current = slow.length - 1;
      const previous = current - 1;
      return {
        conditionMet: crossed(
          fast[offset + previous]!,
          slow[previous]!,
          fast[offset + current]!,
          slow[current]!,
          trigger.direction,
        ),
        observed: { fast_average: fast[offset + current]!, slow_average: slow[current]! },
      };
    }
    case "bollinger_band": {
      const closes = buffer.map((sample) => sample.close);
      const bands = bollinger(closes, trigger.period, trigger.std_mult);
      const upper = bands.upper.at(-1);
      const lower = bands.lower.at(-1);
      if (upper === undefined || lower === undefined) return { conditionMet: false };
      const met = trigger.direction === "above_upper"
        ? currentPrice > upper
        : trigger.direction === "below_lower"
          ? currentPrice < lower
          : currentPrice <= upper && currentPrice >= lower;
      return { conditionMet: met, observed: { price: currentPrice, upper, lower } };
    }
    case "atr_threshold": {
      // `atr` reads high, low and the previous close, which is what a DailyBar
      // exposes under different names.
      const bars = buffer.map((sample) => ({
        t: "", o: sample.close, h: sample.high, l: sample.low, c: sample.close, v: 0, vw: 0,
      }));
      const value = atr(bars, trigger.period).at(-1);
      if (value === undefined) return { conditionMet: false };
      const threshold = trigger.unit === "pct_of_price" ? (currentPrice * trigger.value) / 100 : trigger.value;
      return {
        conditionMet: trigger.direction === "below" ? value < threshold : value > threshold,
        observed: { atr: value, threshold },
      };
    }
    case "volume_surge": {
      const samples = withVolume(buffer);
      // The latest bar against the mean of the ones before it — comparing it
      // against a mean that includes itself would dilute exactly the spike
      // being looked for.
      if (samples.length < trigger.period + 1) return { conditionMet: false };
      const latest = samples.at(-1)!;
      const baseline = samples.slice(-1 - trigger.period, -1);
      const mean = baseline.reduce((sum, bar) => sum + bar.volume, 0) / baseline.length;
      if (!(mean > 0)) return { conditionMet: false };
      const ratio = latest.volume / mean;
      return {
        conditionMet: ratio >= trigger.multiple,
        observed: { volume: latest.volume, average_volume: mean, ratio },
      };
    }
    case "vwap_cross": {
      const samples = withVolume(buffer);
      if (samples.length < 2) return { conditionMet: false };
      const previous = samples.at(-2)!;
      const latest = samples.at(-1)!;
      if (!(previous.vwap > 0) || !(latest.vwap > 0)) return { conditionMet: false };
      return {
        conditionMet: crossed(previous.close, previous.vwap, latest.close, latest.vwap, trigger.direction),
        observed: { close: latest.close, vwap: latest.vwap },
      };
    }
  }
}

const TECHNICAL_LEAF_TYPES = new Set<ConditionLeaf["type"]>([
  "rsi_threshold", "macd_cross", "moving_average_cross",
  "bollinger_band", "atr_threshold", "volume_surge", "vwap_cross",
]);

export function isTechnicalTrigger(trigger: ConditionLeaf): boolean {
  return TECHNICAL_LEAF_TYPES.has(trigger.type);
}

/**
 * The fewest bars this leaf can be evaluated on at all. Lives here rather than
 * in the data layer so a fetch can be described by a leaf's own requirements
 * (`timeframe`, history, minimum) without the data layer knowing what a leaf is.
 */
export function technicalLeafMinimumBars(trigger: ConditionLeaf): number {
  if (trigger.type === "rsi_threshold") return trigger.period + 1;
  if (trigger.type === "macd_cross") return trigger.slow_period + trigger.signal_period + 1;
  if (trigger.type === "moving_average_cross") return trigger.slow_period + 1;
  if (trigger.type === "bollinger_band") return trigger.period + 1;
  if (trigger.type === "atr_threshold") return trigger.period + 2;
  if (trigger.type === "volume_surge") return trigger.period + 1;
  return 2;
}

export function technicalTriggerHistoryBars(trigger: ConditionLeaf): number {
  if (trigger.type === "rsi_threshold") return Math.max(60, trigger.period * 4);
  if (trigger.type === "macd_cross") return Math.max(100, (trigger.slow_period + trigger.signal_period) * 3);
  if (trigger.type === "moving_average_cross") return Math.max(100, trigger.slow_period * 3);
  if (trigger.type === "bollinger_band") return Math.max(60, trigger.period * 3);
  if (trigger.type === "atr_threshold") return Math.max(60, trigger.period * 4);
  if (trigger.type === "volume_surge") return Math.max(60, trigger.period * 3);
  if (trigger.type === "vwap_cross") return 30;
  return 0;
}
