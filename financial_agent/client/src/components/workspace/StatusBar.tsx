import { PanelLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TopicSummary } from "@/types/core";
import { Button } from "@/components/ui/button";
import { Masthead } from "./Masthead";

/**
 * The workspace's masthead content. The frame itself — ink bar, FA mark,
 * hairline, theme/language controls — lives in `Masthead`, shared with the
 * strategy pages; this component only supplies what identifies the surface:
 * the topic or Research on screen.
 *
 * Only real signals live here — see spec §8. No market clock, no P&L, no
 * account equity: there is no data source behind any of them, and a fake one
 * becomes a promise that has to be torn out in phase 2.
 *
 * The connection dot and the trading-mode chip used to sit on the right. Both
 * are gone: they read "LIVE" for unrelated reasons — one meant the event stream
 * was attached, the other meant real money — and two chips that share a word
 * while meaning different things is worse than neither. The trading mode still
 * has a home on the strategies pages, where it is about something the reader
 * is already looking at.
 *
 * `topic` is optional so the bar can render during the brief window before
 * the active topic has resolved (e.g. list still loading).
 *
 * `onOpenRail` is only supplied below 1024px, where the rail has left the
 * document flow and become an off-canvas sheet (spec §7); the button does not
 * exist at wider sizes, where the rail is always on screen.
 *
 * `research`, when present, replaces the topic identity entirely: a Research
 * shows its own name and its member count and **no `leadSymbol`** (spec §7.6).
 * With several members no single ticker represents the whole, and showing the
 * focused member's would make the bar flicker between symbols every time the
 * agent moved focus — the bar would then be reporting the view, not the thing.
 */
export function StatusBar({
    topic,
    research,
    onOpenRail,
}: {
    topic: TopicSummary | undefined;
    research?: { name: string; memberCount: number } | undefined;
    onOpenRail?: () => void;
}) {
    const { t } = useTranslation();

    return (
        <Masthead
            leading={
                onOpenRail && (
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("topics.openRail")}
                        onClick={onOpenRail}
                        className="size-[26px] shrink-0 rounded-[5px] text-mast-fg-2 hover:bg-mast-fill hover:text-mast-fg-1"
                    >
                        <PanelLeft className="size-3.5" />
                    </Button>
                )
            }
        >
            {research ? (
                <>
                    <span className="shrink-0 text-mast-fg-2" aria-hidden="true">
                        ◇
                    </span>
                    <span className="truncate text-sm font-medium text-mast-fg-1">{research.name}</span>
                    <span className="fin-label shrink-0 text-mast-fg-2">
                        · {t("research.memberCount", { count: research.memberCount })}
                    </span>
                </>
            ) : topic ? (
                <>
                    <span className="truncate text-sm font-medium text-mast-fg-1">{topic.name}</span>
                    {topic.leadSymbol && (
                        <span className="fin-figure inline-flex h-5 shrink-0 items-center justify-center rounded-[4px] border border-mast-sep bg-mast-fill px-1.5 text-[10px] font-semibold tracking-wide text-mast-fg-2">
                            {topic.leadSymbol}
                        </span>
                    )}
                </>
            ) : null}
        </Masthead>
    );
}
