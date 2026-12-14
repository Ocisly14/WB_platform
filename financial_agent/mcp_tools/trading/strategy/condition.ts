import { z } from "zod";
import {
  conditionLeafSchema,
  evaluateLeaf,
  isTechnicalTrigger,
  leafConfirmMode,
  technicalLeafMinimumBars,
  technicalTriggerHistoryBars,
  type ConditionLeaf,
  type OhlcSample,
  type TechnicalSample,
} from "./priceTrigger.ts";

/**
 * A phase's firing condition: one leaf, or a boolean tree over leaves.
 *
 * A bare leaf is itself a valid condition, so the common single-condition phase
 * is written exactly as it was before the tree existed.
 *
 * `ever` is the only way to express "A happened, then later B". A boolean tree
 * is evaluated at one instant, so it cannot remember; `ever` records the moment
 * its child first became true and reads that fact back on later rounds.
 */
export type Condition =
  | ConditionLeaf
  | { type: "all"; conditions: Condition[] }
  | { type: "any"; conditions: Condition[] }
  | { type: "not"; condition: Condition }
  // `| undefined` is required by `exactOptionalPropertyTypes`: zod's `.optional()`
  // widens to `string | undefined`, which a bare `?:` would not accept.
  | { type: "ever"; condition: Condition; latched_at?: string | undefined };

/**
 * Depth is capped because approval is a human act: a reviewer has to be able to
 * read the condition back before allowing it to trade. The limit is a
 * readability gate, not a technical one.
 */
export const MAX_CONDITION_DEPTH = 4;

/** Nesting depth, counting a bare leaf as 1. */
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

// `z.lazy` is referenced by the union members below, so the node schema must be
// declared before it is defined. The exported schema wraps this one with the
// depth check, so that check runs once at the root rather than at every level.
//
// The input parameter is `unknown` rather than `Condition`: leaves carry
// defaults (`period`, `timeframe`, …), so what the schema accepts has optional
// fields that what it produces does not. Only the output is a `Condition`.
const conditionNodeSchema: z.ZodType<Condition, z.ZodTypeDef, unknown> = z.lazy(() =>
  z.union([
    conditionLeafSchema,
    z.object({ type: z.literal("all"), conditions: z.array(conditionNodeSchema).min(2) }),
    z.object({ type: z.literal("any"), conditions: z.array(conditionNodeSchema).min(2) }),
    z.object({ type: z.literal("not"), condition: conditionNodeSchema }),
    z.object({
      type: z.literal("ever"),
      condition: conditionNodeSchema,
      latched_at: z.string().min(1).optional(),
    }),
  ]),
);

export const conditionSchema = conditionNodeSchema.superRefine((condition, context) => {
  const depth = conditionDepth(condition);
  if (depth > MAX_CONDITION_DEPTH) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: `condition nests ${depth} levels deep; the limit is ${MAX_CONDITION_DEPTH} so a reviewer can still read it`,
    });
  }
});

// ── data needs ────────────────────────────────────────────────────────────────

/**
 * What one leaf needs in order to be evaluated. The monitor collects these
 * across the whole tree, fetches each distinct one once, and hands the results
 * back as an `EvalContext` — which keeps evaluation itself a pure function.
 */
export type DataNeed =
  | { kind: "realtime"; windowMs: number }
  /** `minBars` is the fewest bars the leaf can be evaluated on; `bars` is what it prefers. */
  | { kind: "technical"; timeframe: string; bars: number; minBars: number };

export function dataNeedKey(need: DataNeed): string {
  return need.kind === "realtime"
    ? `realtime:${need.windowMs}`
    : `technical:${need.timeframe}:${need.bars}:${need.minBars}`;
}

function leafDataNeed(leaf: ConditionLeaf): DataNeed | undefined {
  if (isTechnicalTrigger(leaf)) {
    if (!("timeframe" in leaf)) return undefined;
    return {
      kind: "technical",
      timeframe: leaf.timeframe,
      bars: technicalTriggerHistoryBars(leaf),
      minBars: technicalLeafMinimumBars(leaf),
    };
  }
  if (leaf.type === "rolling_change") {
    return { kind: "realtime", windowMs: leaf.window_minutes * 60_000 };
  }
  // absolute_threshold, relative_change and trailing_stop read only the current
  // price, which every evaluation already has.
  return undefined;
}

/**
 * Every distinct fetch the tree implies, deduplicated by key.
 *
 * Needs are deduplicated on their exact key rather than merged into the widest
 * request per timeframe. Merging would hand an RSI(14) leaf a longer history
 * than it asks for, which shifts the smoothed value slightly; keeping the key
 * exact means a leaf sees the same numbers it sees today.
 */
export function collectDataNeeds(condition: Condition): DataNeed[] {
  const byKey = new Map<string, DataNeed>();
  const walk = (node: Condition): void => {
    switch (node.type) {
      case "all":
      case "any":
        node.conditions.forEach(walk);
        return;
      case "not":
      case "ever":
        walk(node.condition);
        return;
      default: {
        const need = leafDataNeed(node);
        if (need) byKey.set(dataNeedKey(need), need);
      }
    }
  };
  walk(condition);
  return [...byKey.values()];
}

/** Every rolling window the tree needs armed before it can be evaluated. */
export function collectArmingWindows(condition: Condition): number[] {
  return collectDataNeeds(condition)
    .filter((need): need is Extract<DataNeed, { kind: "realtime" }> => need.kind === "realtime")
    .map((need) => need.windowMs);
}

// ── evaluation ────────────────────────────────────────────────────────────────

/**
 * What one satisfied `DataNeed` yields. A technical fetch carries both views of
 * the same bars, so a tree holding one `bar_close` leaf and one `intrabar` leaf
 * on the same timeframe still costs a single request.
 */
export type SampleSet =
  | { kind: "realtime"; samples: OhlcSample[] }
  | { kind: "technical"; closed: TechnicalSample[]; forming: TechnicalSample[] };

export type EvalContext = {
  /** Keyed by `dataNeedKey`. A leaf whose key is absent throws rather than reading false. */
  data: Map<string, SampleSet>;
  price: number;
  now: Date;
};

export type ObservedNode =
  | { type: "leaf"; leaf: ConditionLeaf["type"]; met: boolean; observed?: Record<string, number | string> }
  | { type: "all" | "any"; met: boolean; children: ObservedNode[] }
  | { type: "not"; met: boolean; child: ObservedNode }
  | { type: "ever"; met: boolean; latched: boolean; child: ObservedNode };

/**
 * A state change a node wants written back. Evaluation stays pure by returning
 * these rather than mutating; the monitor applies them and persists.
 *
 * `path` is the chain of child indices from the root — `not` and `ever` have a
 * single child at index 0.
 */
export type StateUpdate =
  | { path: number[]; kind: "reference_price"; value: number }
  | { path: number[]; kind: "latched_at"; value: string };

export type ConditionResult = {
  met: boolean;
  observed: ObservedNode;
  stateUpdates: StateUpdate[];
};

export class MissingConditionDataError extends Error {
  constructor(key: string) {
    super(`no data for condition need '${key}'; the monitor must fetch every need before evaluating`);
    this.name = "MissingConditionDataError";
  }
}

function evaluateLeafNode(
  leaf: ConditionLeaf,
  ctx: EvalContext,
  path: number[],
  updates: StateUpdate[],
): ObservedNode {
  const need = leafDataNeed(leaf);
  let samples: OhlcSample[] = [];
  if (need) {
    const key = dataNeedKey(need);
    const found = ctx.data.get(key);
    // Absent data must never read as `false`: under a `not` that would invert to
    // `true` and could fire a trade on data nobody ever looked at.
    if (found === undefined) throw new MissingConditionDataError(key);
    samples = found.kind === "realtime"
      ? found.samples
      : leafConfirmMode(leaf) === "bar_close" ? found.closed : found.forming;
  }

  const result = evaluateLeaf(leaf, samples, ctx.price);

  if (
    leaf.type === "trailing_stop" &&
    result.nextReferencePrice !== undefined &&
    result.nextReferencePrice !== leaf.reference_price
  ) {
    updates.push({ path, kind: "reference_price", value: result.nextReferencePrice });
  }

  const node: ObservedNode = { type: "leaf", leaf: leaf.type, met: result.conditionMet };
  if (result.observed) node.observed = result.observed;
  return node;
}

function walkEvaluate(
  condition: Condition,
  ctx: EvalContext,
  path: number[],
  updates: StateUpdate[],
): ObservedNode {
  switch (condition.type) {
    case "all":
    case "any": {
      // Deliberately not short-circuiting. A skipped arm would stop advancing its
      // trailing anchor and stop latching its `ever`, so a tree that reads false
      // today would silently corrupt the state it needs to read true tomorrow.
      const children = condition.conditions.map((child, index) =>
        walkEvaluate(child, ctx, [...path, index], updates),
      );
      const met = condition.type === "all"
        ? children.every((child) => child.met)
        : children.some((child) => child.met);
      return { type: condition.type, met, children };
    }
    case "not": {
      const child = walkEvaluate(condition.condition, ctx, [...path, 0], updates);
      return { type: "not", met: !child.met, child };
    }
    case "ever": {
      const child = walkEvaluate(condition.condition, ctx, [...path, 0], updates);
      const alreadyLatched = condition.latched_at !== undefined;
      // Forward-only: the latch is written the round it happens and read back
      // afterwards. Scanning history to ask "was this ever true" would answer
      // with information the moment of evaluation did not have.
      if (!alreadyLatched && child.met) {
        updates.push({ path, kind: "latched_at", value: ctx.now.toISOString() });
      }
      const latched = alreadyLatched || child.met;
      return { type: "ever", met: latched, latched, child };
    }
    default:
      return evaluateLeafNode(condition, ctx, path, updates);
  }
}

/**
 * Pure evaluation of a whole condition tree.
 *
 * Throws `MissingConditionDataError` when a leaf's data was not fetched. The
 * monitor treats that as "skip this round", the same way it already skips a
 * round whose technical fetch failed.
 */
export function evaluateCondition(condition: Condition, ctx: EvalContext): ConditionResult {
  const stateUpdates: StateUpdate[] = [];
  const observed = walkEvaluate(condition, ctx, [], stateUpdates);
  return { met: observed.met, observed, stateUpdates };
}

function nodeAt(condition: Condition, path: readonly number[]): Condition | undefined {
  let node: Condition = condition;
  for (const index of path) {
    if (node.type === "all" || node.type === "any") {
      const next = node.conditions[index];
      if (next === undefined) return undefined;
      node = next;
    } else if (node.type === "not" || node.type === "ever") {
      if (index !== 0) return undefined;
      node = node.condition;
    } else {
      return undefined;
    }
  }
  return node;
}

/** Writes the updates from `evaluateCondition` into the tree the monitor persists. */
export function applyStateUpdates(condition: Condition, updates: readonly StateUpdate[]): void {
  for (const update of updates) {
    const node = nodeAt(condition, update.path);
    if (!node) continue;
    if (update.kind === "reference_price" && node.type === "trailing_stop") {
      node.reference_price = update.value;
    } else if (update.kind === "latched_at" && node.type === "ever") {
      node.latched_at = update.value;
    }
  }
}

/**
 * Clears the state a phase accumulates within one cycle: raised trailing
 * anchors and `ever` latches.
 *
 * Both are cleared together on purpose. Clearing anchors but keeping latches
 * would let the next cycle fire on a condition that stopped being true long
 * ago, which is the opposite of what "start this cycle fresh" means.
 */
export function clearPerCycleState(condition: Condition): void {
  switch (condition.type) {
    case "all":
    case "any":
      condition.conditions.forEach(clearPerCycleState);
      return;
    case "not":
      clearPerCycleState(condition.condition);
      return;
    case "ever":
      delete condition.latched_at;
      clearPerCycleState(condition.condition);
      return;
    case "trailing_stop":
      delete condition.reference_price;
      return;
    default:
  }
}

/** Every leaf in the tree, in evaluation order. */
export function conditionLeaves(condition: Condition): ConditionLeaf[] {
  switch (condition.type) {
    case "all":
    case "any":
      return condition.conditions.flatMap(conditionLeaves);
    case "not":
    case "ever":
      return conditionLeaves(condition.condition);
    default:
      return [condition];
  }
}
