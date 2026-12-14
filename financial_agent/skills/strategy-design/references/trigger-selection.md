# Choosing triggers and wiring the phases

## Decision table

| The condition you decided on | Trigger | Notes |
| --- | --- | --- |
| A move of X% within Y minutes | `rolling_change` | Needs `window_minutes`. The only trigger that measures speed rather than level. |
| Price reaches a level | `absolute_threshold` | Use for support, resistance, and any level read off the chart. |
| A move of X% from an earlier fill | `relative_change` | Anchor it to the entry phase; this is how targets and stops are built. |
| Give back X% from the best price since entry | `trailing_stop` | Anchor to the entry. Trades a known exit for an unknown one. |
| RSI crosses a level | `rsi_threshold` | Momentum exhaustion or confirmation. |
| MACD turns | `macd_cross` | Trend change with a lag. Poor in a range. |
| Fast average crosses slow | `moving_average_cross` | Trend confirmation. Whipsaws badly in a range. |
| Price leaves its Bollinger band | `bollinger_band` | `above_upper` / `below_lower` / `inside`. Band width follows recent volatility. |
| Volatility itself is the condition | `atr_threshold` | `value` in dollars, or `pct_of_price` to scale with the stock. |
| Volume confirms a move | `volume_surge` | `multiple` of the trailing average. Judged on the closed bar — a partial bar is always short of volume. |
| Price crosses the session VWAP | `vwap_cross` | Uses the venue's own VWAP for each bar. |
| Several conditions must hold at once | `all` | Takes `conditions` (2 or more). Every arm judged on the same instant. |
| Any one of several conditions | `any` | Takes `conditions` (2 or more). |
| A condition must NOT hold | `not` | Takes a single `condition`. |
| A condition must have happened earlier | `ever` | Takes a single `condition`. Stays satisfied once it has been true. The only way to express "first A, then B". |

Nesting is capped at 4 levels, because a condition nobody can read back is a condition nobody can
approve.

Five rules the table cannot show:

- Nothing fires outside the regular session. Holidays and half days included — the monitor does
  not evaluate at all when the market is shut, so a level touched overnight is not a trigger.
  `session_window` narrows further inside the session: `from: "10:00"` skips the opening auction.
- Crosses are settled at the close. `macd_cross`, `moving_average_cross`, `vwap_cross` and
  `volume_surge` confirm on bar close unless `confirm: intrabar` is set. A cross seen mid-session
  can be gone by the close, and a strategy that acted on it has already traded. Thresholds
  (`rsi_threshold`, `bollinger_band`, `atr_threshold`) read the forming bar, because "RSI is below
  30" is a fact about right now.
- `all` is not a sequence. Every arm is judged on the same instant, so `all(RSI below 30, breaks
  250)` means both are true right now — usually impossible. When one condition has to happen
  *before* the other, wrap the earlier one in `ever`: `all(ever(RSI below 30), breaks 250)`.

- A condition the user stated in indicator terms stays an indicator trigger. Converting "buy when
  RSI drops below 30" into a price threshold silently changes what was asked for.
- A cross trigger in a range-bound tape fires repeatedly and loses on each one. Check the baseline
  for a trend before choosing one.

## Entry shapes

The baseline decides the shape; the shape decides the entry trigger and what the exits can be.

| Shape | When the baseline supports it | Entry trigger | Exits it admits |
| --- | --- | --- | --- |
| Pullback | Price above its averages, buyer wants in cheaper | `absolute_threshold` down at a support level, or `rolling_change` down over a window | Target and stop as an exclusive pair |
| Breakout | Price compressed under resistance | `absolute_threshold` up through the level | A lone trailing stop when the move should run, or a target and stop pair |
| Indicator turn | The user described the entry in indicator terms, and the tape trends | `rsi_threshold`, `macd_cross`, or `moving_average_cross` | Target and stop as an exclusive pair |
| Confirmed pullback | Buyer wants the dip but the tape argues against it — price below its averages, momentum still falling | `all` of the level and a confirmation that must come first, wrapped in `ever`: exhaustion (`rsi_threshold`) or a momentum turn (`macd_cross`) | Target and stop as an exclusive pair |
| Confirmed breakout | The level is near but the move needs proof — a breakout that has failed at this level before | `all` of `absolute_threshold` up through the level and `volume_surge`, or `vwap_cross` holding above | A lone trailing stop when the move should run, or a target and stop pair |
| Guarded entry | Any shape above, minus one condition that must not be true | The base shape's trigger with a `not` arm for the disqualifier — `volume_surge` under a support test reads as a panic flush, not a dip | Whatever the base shape admits |
| Aggregate ruleset | The user wants several levels or to add over time — scale in, average down, a grid | Each buy rule is its own root phase: one-shot rungs at levels, or `recurring` capped by `max_triggers` | Recurring guards on the whole position — `pct_of_position` sells that re-arm, no `cancel_group` |

## When to compose

A single trigger is the default; a second arm is earned by the baseline, never added out of
caution. The questions, in order:

- **Does the baseline argue against the trade?** A dip-buy while price trends below its averages,
  a breakout in a falling tape — the level alone is not a thesis there. Add the confirmation the
  baseline says is missing, and wrap the part that must happen first in `ever`, because `all`
  judges every arm on the same instant.
- **Is there one condition that would disqualify the setup?** Express it as a `not` arm. A `not`
  that merely restates the thesis inverted adds nothing; a `not` that names a distinct failure
  mode — panic volume, a violated session VWAP — earns its place.
- **Does each arm trace to a baseline figure?** The same rule as any number in the plan. An arm
  you cannot tie to a figure is decoration, and decoration on an entry can only stop the plan from
  firing when the thesis is right.
- **Can the user read it back?** Two arms is the working shape, three the ceiling; the schema caps
  nesting at 4 for the same reason. If the tree needs a diagram, the thesis is not settled yet.
- **Is time of day part of the setup?** Narrow with `session_window` — volume and VWAP conditions
  in particular are satisfied by the open for the wrong reason. Do not add one to a plain level.

## Wiring the phases

Every phase of a plan goes in the single `phases[]` array of one `create_strategy` call. The
structure, not the order of the array, decides what runs when.

- **The entry is a root phase.** No `depends_on`, so it monitors from the moment the strategy is
  activated.
- **Every exit depends on the entry** and sets `activate_on: "first_fill"`, so it starts watching
  only once there is a position to protect.
- **An exit takes its level from the fill, never from a predicted price.** Give it a `price_anchor`
  of type `phase_fill` naming the entry's id, then express the distance as `relative_change` or
  `trailing_stop`. Writing the level as an `absolute_threshold` computed by hand bakes in a fill
  price the market never had to honour.
- **Exits that must not both fire share one `cancel_group`.** The first to fill cancels its peer.
  A single exit — a lone trailing stop — needs no group, because there is nothing to cancel.
- **`recurrence.mode` is `one_shot`** for an entry and its exits. Use `recurring` only when the plan
  genuinely re-arms after firing, and cap it with `max_triggers`.
- **`mode` is `paper` or `shadow`**, and both `guardrails.total_budget_usd` and
  `guardrails.max_notional_usd` are set on every plan.

A phase referred to by another phase needs a stable `id`. Name ids for their role in the plan, so a
dependency reads as a sentence rather than as a pair of opaque strings.

An aggregate ruleset wires differently: its sells are root phases too, not dependents of an entry.
A `recurring` guard evaluated while flat computes a zero quantity and is skipped — it records
nothing, stays armed, and fires again once a later buy reopens the position. Three rules keep the
shape safe:

- **Guards are `recurring`, never `one_shot`.** A one-shot guard triggered while flat is consumed
  and pauses; the position a later rung opens then runs with no protection at all.
- **Guards take no `cancel_group`.** After one guard empties the position, its peers skip
  harmlessly — there is nothing to double-sell. Grouping them instead lets one fill cancel a guard
  forever, un-protecting every later reopen.
- **Guard levels are absolute or indicator-based, not fill-anchored.** There is no average-cost
  anchor: `relative_change` and `trailing_stop` anchor to one phase's fill, which stops meaning
  anything once several rungs are in the position.

## Two structural limits

Both come from the executor, not from style. Neither is negotiable by writing the plan differently.

**Exit sizing addresses the whole position.** `pct_of_position` is a percentage of the strategy's
aggregate position, not of the entry leg that caused the exit. So an exit that is meant to close the
trade uses the full position, and a multi-rung ladder cannot give each rung an independent exclusive
pair — a stop belonging to one rung would close every other rung with it. Per-leg position
accounting is required before a ladder like that is safe; until then, deliver one fully protected
entry instead and say why.

**A bracket plan does not add after its entry.** Its one-shot exits are consumed with the position
they closed, so an add that fires later silently reopens a stopped-out trade with no protection —
and the phase model cannot cancel the add without also cancelling the exits around it. When the
plan genuinely needs to add — a ladder, an average-down, a grid — do not bolt a leg onto a bracket:
write it as an aggregate ruleset, whose recurring guards re-arm and cover every reopen.
