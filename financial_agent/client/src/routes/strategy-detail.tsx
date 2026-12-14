import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { apiClient } from "@/lib/api";
import { cn } from "@/lib/utils";
import LineChart from "@/components/admin/line-chart";
import { fetchStockQuote } from "@/components/StockChart";
import { useQuoteStream } from "@/hooks/useQuoteStream";
import type { ConditionLeaf, ExecutionLogEntry, StrategyLifecycle, StrategyPhase } from "@/types/core";
import { conditionDepth, conditionLines } from "@/lib/strategySummary";
import { Button } from "@/components/ui/button";
import { Masthead } from "@/components/workspace/Masthead";
import { ModeChip } from "@/components/workspace/ModeChip";

/** `1,234.56`-style figure for the live band. */
function money(value: number): string {
    return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Signed P&L with percent context: `+123.45 (+1.2%)`. */
function signedPnl(value: number, pct?: number): string {
    const sign = value > 0 ? "+" : "";
    const base = `${sign}${money(value)}`;
    if (pct === undefined || !Number.isFinite(pct)) return base;
    const pctSign = pct > 0 ? "+" : "";
    return `${base} (${pctSign}${pct.toFixed(2)}%)`;
}

/** Compact action-size label for a collapsed phase row. */
function phaseSizeText(s: StrategyPhase["action"]["size"]): string {
    if (s.type === "risk_based_atr") return `${s.risk_pct}% risk`;
    switch (s.type) {
        case "pct_of_position":
            return `${s.value}% pos`;
        case "pct_of_portfolio":
            return `${s.value}% port`;
        case "fixed_quote_usd":
            return `$${s.value}`;
        default:
            return `${s.value} base`;
    }
}

/** Lifecycle → status-pill tone. Tones are rendered by TONE_CLASSES below. */
const STATUS_TONE: Record<StrategyLifecycle, string> = {
    draft: "dead",
    pending_approval: "wait",
    active: "live",
    running: "live",
    paused: "hold",
    completed: "done",
    cancelled: "dead",
    failed: "fail",
};

/** Phase status → the same tone vocabulary as STATUS_TONE. */
const PHASE_STATUS_TONE: Record<StrategyPhase["status"], string> = {
    waiting: "hold",
    active: "live",
    running: "wait",
    completed: "done",
    paused: "hold",
    cancelled: "dead",
    failed: "fail",
};

/** Tone → design-token classes for a status pill and its dot. */
const TONE_CLASSES: Record<string, { pill: string; dot: string }> = {
    live: { pill: "border-up/40 bg-up/10 text-up", dot: "bg-up" },
    wait: { pill: "border-hold/40 bg-hold/10 text-hold", dot: "bg-hold" },
    hold: { pill: "border-sep-strong bg-fill-2 text-label-2", dot: "bg-label-2" },
    done: { pill: "border-sep bg-fill-1 text-label-3", dot: "bg-label-3" },
    dead: { pill: "border-sep bg-fill-1 text-label-4", dot: "bg-label-4" },
    fail: { pill: "border-down/40 bg-down/10 text-down", dot: "bg-down" },
};

function StatusPill({ status }: { status: StrategyLifecycle }) {
    const { t } = useTranslation();
    const tone = TONE_CLASSES[STATUS_TONE[status] ?? "dead"];
    return (
        <span className={cn("fin-label inline-flex items-center gap-1.5 rounded-[4px] border px-1.5 py-1", tone.pill)}>
            <span className={cn("size-1.5 shrink-0 rounded-full", tone.dot)} aria-hidden="true" />
            {t(`strategies.status.${status}`)}
        </span>
    );
}

function PhaseStatusPill({ status }: { status: StrategyPhase["status"] }) {
    const tone = TONE_CLASSES[PHASE_STATUS_TONE[status] ?? "dead"];
    return (
        <span
            className={cn(
                "fin-label inline-flex w-fit items-center gap-1.5 rounded-[4px] border px-1.5 py-0.5 text-[9px]",
                tone.pill,
            )}
        >
            <span className={cn("size-1 shrink-0 rounded-full", tone.dot)} aria-hidden="true" />
            {status}
        </span>
    );
}

function Readout({ k, v, tone }: { k: string; v: React.ReactNode; tone?: "buy" | "sell" | "amber" }) {
    return (
        <div className="flex items-baseline justify-between gap-4 border-b border-sep py-2 last:border-0">
            <span className="fin-label text-label-3">{k}</span>
            <span
                className={cn(
                    "fin-figure text-right text-sm text-label-1",
                    tone === "buy" && "text-up",
                    tone === "sell" && "text-down",
                    tone === "amber" && "text-hold",
                )}
            >
                {v}
            </span>
        </div>
    );
}

/** One figure in the live mark-to-market band. Unlike `Readout` it draws no
 *  rule of its own — the band is a single row, and per-cell underlines would
 *  read as three cells being different from the fourth. */
function LiveCell({ k, v, tone }: { k: string; v: React.ReactNode; tone?: "up" | "down" }) {
    return (
        <div className="flex min-w-0 items-baseline justify-between gap-4 py-2.5">
            <span className="fin-label shrink-0 text-label-3">{k}</span>
            <span
                className={cn(
                    "fin-figure truncate text-right text-sm text-label-1",
                    tone === "up" && "text-up",
                    tone === "down" && "text-down",
                )}
            >
                {v}
            </span>
        </div>
    );
}

function CopyId({ value }: { value: string }) {
    const [copied, setCopied] = useState(false);
    const head = value.length > 14 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
    return (
        <button
            type="button"
            className="fin-figure text-xs text-label-3 transition-colors hover:text-label-1"
            title={`Copy ${value}`}
            onClick={() => {
                void navigator.clipboard?.writeText(value);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1200);
            }}
        >
            {copied ? "copied" : head}
        </button>
    );
}

/**
 * The page's frame: masthead with the way back to the list, content scrolling
 * under it. All three states — loading, not found, loaded — render inside it,
 * so the exit exists before the data does.
 */
function DetailFrame({ tenantId, title, children }: { tenantId: string | undefined; title?: string; children: ReactNode }) {
    const { t } = useTranslation();
    return (
        <div className="flex h-dvh flex-col overflow-hidden bg-background">
            <Masthead>
                <Link
                    to={`/strategies/${tenantId}`}
                    aria-label={t("strategies.backToList")}
                    title={t("strategies.backToList")}
                    className="flex size-[26px] shrink-0 items-center justify-center rounded-[5px] text-mast-fg-2 transition-colors hover:bg-mast-fill hover:text-mast-fg-1"
                >
                    <ArrowLeft className="size-3.5" />
                </Link>
                <span className="shrink-0 text-sm text-mast-fg-2">{t("strategies.title")}</span>
                {title && (
                    <>
                        <span className="shrink-0 text-mast-fg-2" aria-hidden="true">
                            /
                        </span>
                        <span className="truncate text-sm font-medium text-mast-fg-1">{title}</span>
                    </>
                )}
            </Masthead>
            <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="mx-auto max-w-6xl px-6 py-8">{children}</div>
            </div>
        </div>
    );
}

export default function StrategyDetailPage() {
    const { t } = useTranslation();
    const { tenantId, strategyId } = useParams<{ tenantId: string; strategyId: string }>();
    const queryClient = useQueryClient();

    const query = useQuery({
        queryKey: ["user", "strategy", strategyId],
        queryFn: () => apiClient.getStrategy(strategyId ?? ""),
        enabled: !!strategyId,
        refetchInterval: 15_000,
    });

    const invalidate = () => {
        void queryClient.invalidateQueries({ queryKey: ["user", "strategies"] });
        void queryClient.invalidateQueries({ queryKey: ["user", "strategy", strategyId] });
    };

    const activate = useMutation({
        mutationFn: (decision: "approve" | "reject") => apiClient.activateStrategy(strategyId ?? "", decision),
        onSuccess: invalidate,
        onError: (err) => toast.error(err instanceof Error ? err.message : String(err)),
    });

    const setStatus = useMutation({
        mutationFn: (op: "pause" | "resume" | "cancel") => apiClient.setStrategyStatus(strategyId ?? "", op),
        onSuccess: invalidate,
        onError: (err) => toast.error(err instanceof Error ? err.message : String(err)),
    });

    const navigate = useNavigate();
    // Restart = clone: cancelled is terminal on the original (its phase state
    // and history stay untouched); the server hands back a fresh copy in
    // pending_approval, and we land on it with the approve button showing.
    const clone = useMutation({
        mutationFn: () => apiClient.cloneStrategy(strategyId ?? ""),
        onSuccess: (result) => {
            void queryClient.invalidateQueries({ queryKey: ["user", "strategies"] });
            navigate(`/strategies/${tenantId}/${result.strategy.id}`);
        },
        onError: (err) => toast.error(err instanceof Error ? err.message : String(err)),
    });

    // Which phase rows are expanded. Collapsed by default — click a row to open.
    const [openPhases, setOpenPhases] = useState<Set<string>>(() => new Set());
    const togglePhase = (id: string) =>
        setOpenPhases((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });

    const strategy = query.data?.strategy;
    const executions = useMemo<ExecutionLogEntry[]>(() => query.data?.executions ?? [], [query.data]);
    const position = query.data?.position ?? null;

    // The live mark. The stream pushes prices into the same ["stock-quote"]
    // cache entry StockChart uses; this REST query seeds that entry (the
    // stream only folds into an existing payload) and stays as the slow
    // backstop for when the stream is down. Called before the early returns
    // below — hooks are unconditional; `enabled` does the gating.
    const symbol = strategy?.symbol ?? "";
    useQuoteStream(symbol, Boolean(symbol));
    const quoteQuery = useQuery({
        queryKey: ["stock-quote", symbol],
        queryFn: () => fetchStockQuote(symbol, "none"),
        enabled: Boolean(symbol),
        refetchInterval: 30_000,
        refetchIntervalInBackground: false,
        staleTime: 2_000,
        placeholderData: (previous) => previous,
    });
    const livePrice = quoteQuery.data?.quote?.price ?? null;

    const sortedExecutions = useMemo(
        () => [...executions].sort((a, b) => new Date(a.ts).getTime() - new Date(b.ts).getTime()),
        [executions],
    );

    const pnlChart = useMemo(() => {
        if (sortedExecutions.length < 2) return null;
        let cumulative = 0;
        const labels: string[] = [];
        const data: number[] = [];
        for (const e of sortedExecutions) {
            cumulative += e.realized_pnl ?? 0;
            labels.push(new Date(e.ts).toLocaleString());
            data.push(cumulative);
        }
        return { labels, data };
    }, [sortedExecutions]);

    if (query.isLoading) {
        return (
            <DetailFrame tenantId={tenantId}>
                <p className="text-sm text-label-2">{t("strategies.loading")}</p>
            </DetailFrame>
        );
    }

    if (!strategy) {
        return (
            <DetailFrame tenantId={tenantId}>
                <p className="text-sm text-label-2">{t("strategies.notFound")}</p>
            </DetailFrame>
        );
    }

    const dsl = strategy.dsl;
    const phaseById = new Map(dsl.phases.map((phase) => [phase.id, phase]));

    // Marked to the streamed price on every frame; realized comes from the
    // execution log. `sizedPosition` gates the whole band — no position,
    // nothing to mark.
    const sizedPosition = position && position.qty > 0 ? position : null;
    const unrealized =
        sizedPosition && livePrice !== null ? (livePrice - sizedPosition.avg_cost_usd) * sizedPosition.qty : null;
    const unrealizedPct =
        sizedPosition && livePrice !== null && sizedPosition.avg_cost_usd > 0
            ? (livePrice / sizedPosition.avg_cost_usd - 1) * 100
            : undefined;
    const realizedTotal = executions.reduce((sum, entry) => sum + (entry.realized_pnl ?? 0), 0);
    const pnlTone = (value: number | null): "up" | "down" | undefined =>
        value === null || value === 0 ? undefined : value > 0 ? "up" : "down";

    return (
        <DetailFrame tenantId={tenantId} title={dsl.name || strategy.symbol}>
                {/* Identity left, controls right: what this strategy is and
                    what you can do to it share one line, instead of the
                    actions drifting below the phase table. */}
                <header className="mb-6 flex flex-wrap items-center gap-3 border-b border-sep pb-6">
                    <h1 className="text-2xl font-semibold tracking-[-0.02em]">{dsl.name || strategy.symbol}</h1>
                    <StatusPill status={strategy.status} />
                    <ModeChip mode={dsl.mode} />
                    <div className="ml-auto flex flex-wrap items-center gap-2">
                        {strategy.status === "pending_approval" && (
                            <>
                                <Button
                                    type="button"
                                    size="sm"
                                    className="bg-brand text-white hover:bg-brand/90"
                                    onClick={() => activate.mutate("approve")}
                                    disabled={activate.isPending}
                                >
                                    {t("strategies.actions.approve")}
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => activate.mutate("reject")}
                                    disabled={activate.isPending}
                                >
                                    {t("strategies.actions.reject")}
                                </Button>
                            </>
                        )}
                        {strategy.status === "active" && (
                            <>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setStatus.mutate("pause")}
                                    disabled={setStatus.isPending}
                                >
                                    {t("strategies.actions.pause")}
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="destructive"
                                    onClick={() => setStatus.mutate("cancel")}
                                    disabled={setStatus.isPending}
                                >
                                    {t("strategies.actions.cancel")}
                                </Button>
                            </>
                        )}
                        {strategy.status === "paused" && (
                            <>
                                <Button
                                    type="button"
                                    size="sm"
                                    className="bg-brand text-white hover:bg-brand/90"
                                    onClick={() => setStatus.mutate("resume")}
                                    disabled={setStatus.isPending}
                                >
                                    {t("strategies.actions.resume")}
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="destructive"
                                    onClick={() => setStatus.mutate("cancel")}
                                    disabled={setStatus.isPending}
                                >
                                    {t("strategies.actions.cancel")}
                                </Button>
                            </>
                        )}
                        {(strategy.status === "cancelled" ||
                            strategy.status === "completed" ||
                            strategy.status === "failed") && (
                            <Button
                                type="button"
                                size="sm"
                                className="bg-brand text-white hover:bg-brand/90"
                                onClick={() => clone.mutate()}
                                disabled={clone.isPending}
                            >
                                {t("strategies.actions.duplicate")}
                            </Button>
                        )}
                    </div>
                </header>

                {/* Live mark-to-market: the streamed price × the position the
                    strategy trades against. The pip on the price is the live
                    signal; realized rides alongside so the two P&L numbers
                    are never read apart. */}
                {sizedPosition && (
                    <div className="material mb-6 grid grid-cols-2 gap-x-8 rounded-lg border border-sep px-4 shadow-e1-rim sm:grid-cols-4">
                        <LiveCell
                            k={t("strategies.live.position")}
                            v={`${sizedPosition.qty.toLocaleString(undefined, { maximumFractionDigits: 4 })} @ ${money(sizedPosition.avg_cost_usd)}`}
                        />
                        <LiveCell
                            k={t("strategies.live.last")}
                            v={
                                livePrice !== null ? (
                                    <span className="inline-flex items-baseline gap-1.5">
                                        <span
                                            className="fin-pip inline-block size-1.5 self-center rounded-full bg-brand text-brand"
                                            aria-hidden="true"
                                        />
                                        {money(livePrice)}
                                    </span>
                                ) : (
                                    "—"
                                )
                            }
                        />
                        <LiveCell
                            k={t("strategies.live.unrealized")}
                            v={unrealized === null ? "—" : signedPnl(unrealized, unrealizedPct)}
                            tone={pnlTone(unrealized)}
                        />
                        <LiveCell
                            k={t("strategies.live.realized")}
                            v={signedPnl(realizedTotal)}
                            tone={pnlTone(realizedTotal)}
                        />
                    </div>
                )}

                <div className="material mb-6 overflow-hidden rounded-lg border border-sep shadow-e2-rim">
                    <div className="grid grid-cols-[42px_minmax(110px,1.1fr)_128px_minmax(180px,1.7fr)_26px] items-center gap-3.5 border-b border-sep px-4 py-3">
                        <span className="fin-label text-label-3">#</span>
                        <span className="fin-label text-label-3">{t("strategies.config.phase", "Phase")}</span>
                        <span className="fin-label text-label-3">{t("strategies.columns.status")}</span>
                        <span className="fin-label text-label-3">{t("strategies.config.execution", "Execution")}</span>
                        <span />
                    </div>

                    {dsl.phases.map((phase, index) => {
                        const condition = phase.condition;
                        // A single leaf keeps the flat readout it has always had; only a
                        // tree needs the indented form, and only then is it worth the room.
                        const trigger = condition as ConditionLeaf;
                        const isTree = conditionDepth(condition) > 1;
                        const action = phase.action;
                        const recurrence = phase.recurrence;
                        const sideTone = action.side === "BUY" ? "buy" : "sell";
                        const isOpen = openPhases.has(phase.id);
                        return (
                            <section
                                className={cn("border-b border-sep last:border-0", isOpen && "bg-hold/5")}
                                key={phase.id}
                                data-testid="phase-row"
                            >
                                <button
                                    type="button"
                                    className="grid w-full grid-cols-[42px_minmax(110px,1.1fr)_128px_minmax(180px,1.7fr)_26px] items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-fill-1"
                                    onClick={() => togglePhase(phase.id)}
                                    aria-expanded={isOpen}
                                >
                                    <span className="fin-figure text-xs text-label-3">{String(index + 1).padStart(2, "0")}</span>
                                    <span className="truncate text-sm font-semibold text-label-1">{phase.name}</span>
                                    <PhaseStatusPill status={phase.status} />
                                    {/* No trigger prose in the collapsed row —
                                        the expanded readout below carries every
                                        condition as labelled values. The row
                                        states only the outcome: which way, how
                                        much. */}
                                    <span className="fin-figure flex min-w-0 items-center gap-2 text-xs text-label-2">
                                        <span className={cn("font-semibold", sideTone === "buy" ? "text-up" : "text-down")}>
                                            {action.side}
                                        </span>
                                        <span className="whitespace-nowrap text-label-1">{phaseSizeText(action.size)}</span>
                                    </span>
                                    <span
                                        className={cn(
                                            "justify-self-end text-xs text-label-3 transition-transform",
                                            isOpen && "rotate-180 text-label-1",
                                        )}
                                        aria-hidden
                                    >
                                        ▾
                                    </span>
                                </button>

                                {isOpen && (
                                    <div className="px-4 pb-4">
                                        <div className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-x-6 border-t border-sep pt-1">
                                            {isTree ? (
                                                <div className="col-span-full py-2">
                                                    <div className="fin-label text-label-3 pb-1">{t("strategies.config.triggerType")}</div>
                                                    {conditionLines(condition).map((line, i) => (
                                                        <div
                                                            key={i}
                                                            className="font-mono text-xs leading-5 text-label-2"
                                                            style={{ paddingLeft: `${line.depth * 14}px` }}
                                                        >
                                                            {line.connective
                                                                ? <span className="text-label-3">{line.connective}{line.latched ? " ✓" : ""}</span>
                                                                : line.text}
                                                        </div>
                                                    ))}
                                                </div>
                                            ) : (
                                                <>
                                                    <Readout k={t("strategies.config.triggerType")} v={trigger.type} />
                                                    <Readout k={t("strategies.config.direction")} v={trigger.direction} />
                                                </>
                                            )}
                                            {!isTree && trigger.pct !== undefined && (
                                                <Readout k={t("strategies.config.pct")} v={`${trigger.pct}%`} tone="amber" />
                                            )}
                                            {!isTree && trigger.window_minutes !== undefined && (
                                                <Readout k={t("strategies.config.windowMinutes")} v={`${trigger.window_minutes}m`} />
                                            )}
                                            {!isTree && trigger.price !== undefined && (
                                                <Readout k={t("strategies.config.price")} v={trigger.price} tone="amber" />
                                            )}
                                            {!isTree && trigger.reference_price !== undefined && (
                                                <Readout k={t("strategies.config.referencePrice", "Ref price")} v={trigger.reference_price} />
                                            )}
                                            {!isTree && trigger.threshold !== undefined && (
                                                <Readout k="Threshold" v={trigger.threshold} tone="amber" />
                                            )}
                                            {!isTree && trigger.timeframe !== undefined && (
                                                <Readout k="Timeframe" v={trigger.timeframe} />
                                            )}
                                            {!isTree && trigger.period !== undefined && (
                                                <Readout k="Period" v={trigger.period} />
                                            )}
                                            {!isTree && trigger.average_type !== undefined && (
                                                <Readout k="Average" v={trigger.average_type.toUpperCase()} />
                                            )}
                                            {!isTree && trigger.fast_period !== undefined && (
                                                <Readout k="Fast period" v={trigger.fast_period} />
                                            )}
                                            {!isTree && trigger.slow_period !== undefined && (
                                                <Readout k="Slow period" v={trigger.slow_period} />
                                            )}
                                            {!isTree && trigger.signal_period !== undefined && (
                                                <Readout k="Signal period" v={trigger.signal_period} />
                                            )}
                                            {!isTree && <Readout k={t("strategies.config.confirmSamples")} v={trigger.confirm_samples ?? 2} />}
                                            <Readout k={t("strategies.config.side")} v={action.side} tone={sideTone} />
                                            <Readout k={t("strategies.config.size")} v={phaseSizeText(action.size)} />
                                            <Readout k={t("strategies.config.orderType")} v={action.order_type} />
                                            <Readout k={t("strategies.config.maxSlippage")} v={`${action.max_slippage_bps ?? 0} bps`} />
                                            <Readout k={t("strategies.config.mode")} v={recurrence.mode} />
                                            {recurrence.cooldown_minutes !== undefined && (
                                                <Readout k={t("strategies.config.cooldown")} v={`${recurrence.cooldown_minutes}m`} />
                                            )}
                                            <Readout
                                                k={t("strategies.config.triggerCount")}
                                                v={`${recurrence.trigger_count ?? 0}${recurrence.max_triggers ? ` / ${recurrence.max_triggers}` : ""}`}
                                                tone="amber"
                                            />
                                            {phase.depends_on.length > 0 && (
                                                <Readout k="Depends on" v={`${phase.depends_on.join(", ")} · ${phase.activate_on}`} />
                                            )}
                                            {phase.price_anchor && (
                                                <Readout k="Price anchor" v={`fill from ${phase.price_anchor.phase_id}`} />
                                            )}
                                            {phase.cancel_group && <Readout k="OCO group" v={phase.cancel_group} />}
                                            {phase.last_fill && (
                                                <Readout k="Last fill" v={`${phase.last_fill.quantity} @ ${phase.last_fill.price}`} tone="amber" />
                                            )}
                                            {phase.cancel_reason && <Readout k="Cancelled" v={phase.cancel_reason} />}
                                            {phase.failure_reason && <Readout k="Failure" v={phase.failure_reason} tone="amber" />}
                                        </div>
                                    </div>
                                )}
                            </section>
                        );
                    })}

                    {(dsl.guardrails?.max_notional_usd !== undefined || dsl.guardrails?.total_budget_usd !== undefined) && (
                        <div className="flex flex-wrap items-center gap-4 border-t border-sep bg-fill-1 px-4 py-3">
                            <span className="fin-label text-label-3">{t("strategies.config.guardrails")}</span>
                            {dsl.guardrails.max_notional_usd !== undefined && (
                                <span className="fin-figure text-xs text-label-2">
                                    {t("strategies.config.maxNotional")} <b className="font-semibold text-hold">${dsl.guardrails.max_notional_usd}</b>
                                </span>
                            )}
                            {dsl.guardrails.total_budget_usd !== undefined && (
                                <span className="fin-figure text-xs text-label-2">
                                    Total budget <b className="font-semibold text-hold">${dsl.guardrails.total_budget_usd}</b>
                                </span>
                            )}
                        </div>
                    )}
                </div>

                <div className="mb-8">
                    <h2 className="fin-label mb-3 flex items-center gap-3 text-label-3">
                        <span>{t("strategies.pnlChart")}</span>
                        <span className="h-px flex-1 bg-sep" />
                    </h2>
                    {pnlChart ? (
                        <div className="relative mb-2 h-[220px] rounded-lg border border-sep bg-fill-1 p-4">
                            <LineChart
                                labels={pnlChart.labels}
                                datasets={[
                                    {
                                        label: t("strategies.pnlChart"),
                                        data: pnlChart.data,
                                        borderColor: "rgb(var(--up-rgb))",
                                        backgroundColor: "rgb(var(--up-rgb) / 0.14)",
                                    },
                                ]}
                                beginAtZero={false}
                            />
                        </div>
                    ) : (
                        <p className="text-sm text-label-2">{t("strategies.pnlChartEmpty")}</p>
                    )}
                </div>

                <div>
                    <h2 className="fin-label mb-3 flex items-center gap-3 text-label-3">
                        <span>{t("strategies.executions")}</span>
                        <span className="h-px flex-1 bg-sep" />
                    </h2>
                    {executions.length === 0 ? (
                        <p className="text-sm text-label-2">{t("strategies.noExecutions")}</p>
                    ) : (
                        <div className="material overflow-hidden rounded-lg border border-sep shadow-e2-rim">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr>
                                        <th className="fin-label border-b border-sep px-4 py-3 text-left text-label-3">
                                            {t("strategies.columns.time")}
                                        </th>
                                        <th className="fin-label border-b border-sep px-4 py-3 text-left text-label-3">
                                            {t("strategies.config.side")}
                                        </th>
                                        <th className="fin-label border-b border-sep px-4 py-3 text-left text-label-3">
                                            {t("strategies.columns.fillPrice")}
                                        </th>
                                        <th className="fin-label border-b border-sep px-4 py-3 text-left text-label-3">
                                            {t("strategies.columns.realizedPnl")}
                                        </th>
                                        <th className="fin-label border-b border-sep px-4 py-3 text-left text-label-3">
                                            {t("strategies.columns.orderId")}
                                        </th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {[...executions].reverse().map((e) => {
                                        const fillPrice =
                                            (e.order_result?.["fillPrice"] as number | undefined) ??
                                            (e.trigger_snapshot?.["price"] as number | undefined);
                                        const pnl = e.realized_pnl ?? 0;
                                        const phase = phaseById.get(e.phase_id);
                                        return (
                                            <tr key={e.execution_id} className="border-b border-sep last:border-0">
                                                <td className="px-4 py-3 align-middle text-label-3">{new Date(e.ts).toLocaleString()}</td>
                                                <td className="fin-figure px-4 py-3 align-middle text-label-2">{phase?.action.side ?? "—"}</td>
                                                <td className="fin-figure px-4 py-3 align-middle text-label-2">{fillPrice ?? "—"}</td>
                                                <td
                                                    className={cn(
                                                        "fin-figure px-4 py-3 align-middle",
                                                        pnl > 0 ? "text-up" : pnl < 0 ? "text-down" : "text-label-2",
                                                    )}
                                                >
                                                    {pnl > 0 ? `+${pnl}` : pnl}
                                                </td>
                                                <td className="px-4 py-3 align-middle">
                                                    {e.order_id ? <CopyId value={e.order_id} /> : <span className="text-label-3">—</span>}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
        </DetailFrame>
    );
}
