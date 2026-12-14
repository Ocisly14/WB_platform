import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";
import { apiClient } from "@/lib/api";
import { cn } from "@/lib/utils";
import { summarizeRecurrence } from "@/lib/strategySummary";
import type { StoredStrategy, StrategyLifecycle } from "@/types/core";
import { Masthead } from "@/components/workspace/Masthead";
import { ModeChip, useTradingMode } from "@/components/workspace/ModeChip";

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

/** Tone → design-token classes for the status pill and its dot. */
const TONE_CLASSES: Record<string, { pill: string; dot: string }> = {
    live: { pill: "border-up/40 bg-up/10 text-up", dot: "bg-up" },
    wait: { pill: "border-hold/40 bg-hold/10 text-hold", dot: "bg-hold" },
    hold: { pill: "border-sep-strong bg-fill-2 text-label-2", dot: "bg-label-2" },
    done: { pill: "border-sep bg-fill-1 text-label-3", dot: "bg-label-3" },
    dead: { pill: "border-sep bg-fill-1 text-label-4", dot: "bg-label-4" },
    fail: { pill: "border-down/40 bg-down/10 text-down", dot: "bg-down" },
};

const STATUS_FILTERS: Array<StrategyLifecycle | ""> = [
    "",
    "draft",
    "pending_approval",
    "active",
    "running",
    "paused",
    "completed",
    "cancelled",
    "failed",
];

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

export default function StrategiesPage() {
    const { t } = useTranslation();
    const { tenantId } = useParams<{ tenantId: string }>();
    const navigate = useNavigate();
    const [statusFilter, setStatusFilter] = useState<StrategyLifecycle | "">("");
    const tradingMode = useTradingMode();

    const query = useQuery({
        queryKey: ["user", "strategies"],
        queryFn: async () => {
            const res = await apiClient.listStrategies();
            return res.strategies;
        },
        refetchInterval: 15_000,
    });

    const strategies = useMemo(() => {
        const all = query.data ?? [];
        return statusFilter ? all.filter((s) => s.status === statusFilter) : all;
    }, [query.data, statusFilter]);

    const activeCount = useMemo(
        () => (query.data ?? []).filter((s) => s.status === "active" || s.status === "running").length,
        [query.data],
    );

    return (
        // The frame first (design v2 §7): the same masthead as the workspace,
        // with the way back always on screen — the page used to have no exit
        // at all. Content scrolls under it.
        <div className="flex h-dvh flex-col overflow-hidden bg-background">
            <Masthead>
                <Link
                    to={`/topic/${tenantId}`}
                    aria-label={t("masthead.home")}
                    title={t("masthead.home")}
                    className="flex size-[26px] shrink-0 items-center justify-center rounded-[5px] text-mast-fg-2 transition-colors hover:bg-mast-fill hover:text-mast-fg-1"
                >
                    <ArrowLeft className="size-3.5" />
                </Link>
                <span className="truncate text-sm font-medium text-mast-fg-1">{t("strategies.title")}</span>
            </Masthead>
            <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-6xl px-6 py-8">
                <header className="mb-6 flex items-baseline justify-between gap-4 border-b border-sep pb-6">
                    <h1 className="text-2xl font-semibold tracking-[-0.02em]">{t("strategies.title")}</h1>
                    <div className="flex shrink-0 items-center gap-3">
                        <ModeChip mode={tradingMode} />
                        <span className="fin-figure text-xs text-label-3">
                            {t("strategies.summary.total", { count: (query.data ?? []).length })} ·{" "}
                            {t("strategies.summary.active", { count: activeCount })}
                        </span>
                    </div>
                </header>

                <div className="mb-6 flex flex-wrap items-center gap-1.5">
                    {STATUS_FILTERS.map((value) => {
                        const isActive = statusFilter === value;
                        return (
                            <button
                                key={value || "all"}
                                type="button"
                                className={cn(
                                    "fin-figure shrink-0 rounded-[5px] border px-2.5 py-1 text-xs font-semibold tracking-wide transition-colors",
                                    isActive
                                        ? "border-foreground/20 bg-foreground text-background"
                                        : "border-sep bg-fill-1 text-label-2 hover:border-sep-strong hover:bg-fill-2 hover:text-label-1",
                                )}
                                onClick={() => setStatusFilter(value)}
                            >
                                {value === "" ? t("strategies.filters.all") : t(`strategies.status.${value}`)}
                            </button>
                        );
                    })}
                </div>

                {query.isLoading ? (
                    <p className="text-sm text-label-2">{t("strategies.loading")}</p>
                ) : strategies.length === 0 ? (
                    <p className="text-sm text-label-2">{t("strategies.empty")}</p>
                ) : (
                    <div className="material overflow-hidden rounded-lg border border-sep shadow-e2-rim" data-testid="strategies-table">
                        <table className="w-full text-sm">
                            <thead>
                                <tr>
                                    <th className="fin-label border-b border-sep px-4 py-3 text-left text-label-3">
                                        {t("strategies.columns.status")}
                                    </th>
                                    <th className="fin-label border-b border-sep px-4 py-3 text-left text-label-3">
                                        {t("strategies.columns.symbol")}
                                    </th>
                                    <th className="fin-label border-b border-sep px-4 py-3 text-left text-label-3">
                                        {t("strategies.columns.mode")}
                                    </th>
                                    {/* No trigger prose in the row — a phase's
                                        conditions are the detail page's job.
                                        The recurrence summary already states
                                        what kind of thing this is ("4 phases,
                                        1 recurring"); the row's job ends there. */}
                                    <th className="fin-label border-b border-sep px-4 py-3 text-left text-label-3">
                                        {t("strategies.columns.recurrence")}
                                    </th>
                                    <th className="fin-label border-b border-sep px-4 py-3 text-left text-label-3">
                                        {t("strategies.columns.created")}
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {strategies.map((s: StoredStrategy) => (
                                    <tr
                                        key={s.id}
                                        data-testid="strategies-row"
                                        className="cursor-pointer border-b border-sep transition-colors last:border-0 hover:bg-fill-1"
                                        onClick={() => navigate(`/strategies/${tenantId}/${s.id}`)}
                                    >
                                        <td className="px-4 py-3.5 align-middle">
                                            <StatusPill status={s.status} />
                                        </td>
                                        <td className="px-4 py-3.5 align-middle">
                                            <span className="fin-figure text-sm font-semibold text-label-1">{s.symbol}</span>
                                        </td>
                                        <td className="px-4 py-3.5 align-middle">
                                            <ModeChip mode={s.dsl.mode} />
                                        </td>
                                        <td className="px-4 py-3.5 align-middle text-label-3">{summarizeRecurrence(s.dsl)}</td>
                                        <td className="px-4 py-3.5 align-middle text-label-3">{new Date(s.created_at).toLocaleString()}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
            </div>
        </div>
    );
}
