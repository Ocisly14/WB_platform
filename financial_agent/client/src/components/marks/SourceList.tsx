import React, { useContext, useState } from "react";
import type { CSSProperties } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { decodeMarkPayload, parseMarkDate, sourceSiteLabel, type AnswerSourceLink } from "@/lib/semanticMarks";
import { AnswerSourcesContext } from "./citationContext";

/**
 * The answer's Sources section, set as compact cards instead of a numbered list
 * of long blue links — six headline-length titles wrapping across three lines
 * each was the noisiest block on the page.
 *
 * Two lines per entry: the title, then publisher and date. The index sits in the
 * same ruled box the inline `[[cite:…]]` marker uses, so following a superscript
 * ③ down to entry 3 is a shape match rather than a hunt.
 */

function publishedLabel(value: string | undefined): string | null {
    if (!value) return null;
    const parsed = parseMarkDate(value);
    return parsed ? parsed.toLocaleDateString(undefined, { year: "numeric", month: "2-digit", day: "2-digit" }) : null;
}

function SourceCard({
    item,
    className,
    style,
}: {
    item: AnswerSourceLink;
    className?: string;
    style?: CSSProperties;
}) {
    const { retrieved } = useContext(AnswerSourcesContext);
    const source = retrieved.find((candidate) => candidate.url === item.url);
    const published = publishedLabel(source?.publishedDate);

    return (
        <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            style={style}
            className={cn(
                "group flex min-w-0 items-start gap-2.5 rounded-md border border-sep bg-fill-1 px-2.5 py-2",
                "no-underline transition-colors hover:border-brand/40 hover:bg-brand/[0.06]",
                "focus-visible:border-brand/60 focus-visible:outline-none",
                className,
            )}
        >
            <span
                className={cn(
                    "fin-figure mt-px shrink-0 rounded-[3px] border px-1 py-px text-[10px] leading-[1.4]",
                    "border-brand/30 text-brand ",
                    "group-hover:border-brand/70 group-hover:bg-brand/10",
                )}
            >
                {item.index}
            </span>
            <span className="min-w-0 flex-1">
                {/* Two lines, not one: at two columns a truncated headline
                    ("Tesla (TSLA) Earnings: Lates…") loses the part that tells
                    you whether it is worth opening. */}
                <span className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground">
                    {source?.title ?? item.title}
                </span>
                <span className="mt-0.5 flex items-baseline gap-1.5 text-[10px] text-label-2">
                    <span className="truncate">{sourceSiteLabel(item.url)}</span>
                    {published && <span className="fin-figure ml-auto shrink-0 opacity-80">{published}</span>}
                </span>
            </span>
        </a>
    );
}

/** How many numbered chips the folded row shows before it abbreviates —
 *  past this the chips stop being scannable and become a second list. */
const FOLDED_CHIP_LIMIT = 8;

/**
 * Dispatch for `<SourceList items="…" />`, emitted by rewriteSourceList.
 *
 * Collapsible, folded by default: the sources are the answer's appendix, and
 * an appendix opens on request. The folded form is not a bare "N sources"
 * line: it keeps the numbered index boxes, so an inline superscript ③ still
 * has its shape-match target while the cards are away, plus a run of the
 * publishers so the reader knows roughly who is being cited without opening
 * the section. State is per message and not persisted — folding is a reading
 * gesture, not a preference.
 */
export const SourceListBlock: React.FC<{ items?: string }> = ({ items }) => {
    const { t } = useTranslation();
    const [collapsed, setCollapsed] = useState(true);

    let parsed: AnswerSourceLink[] = [];
    try {
        parsed = JSON.parse(decodeMarkPayload(items ?? "")) as AnswerSourceLink[];
    } catch {
        return null;
    }
    if (!Array.isArray(parsed) || parsed.length === 0) return null;

    if (collapsed) {
        const hosts = [...new Set(parsed.map((item) => sourceSiteLabel(item.url)))];
        return (
            <button
                type="button"
                onClick={() => setCollapsed(false)}
                aria-expanded={false}
                aria-label={t("sources.expand")}
                className={cn(
                    "mb-3 mt-2 flex w-full min-w-0 items-center gap-2 rounded-md border border-sep bg-fill-1 px-2.5 py-1.5 text-left",
                    "transition-colors hover:border-brand/40 hover:bg-brand/[0.06]",
                )}
            >
                <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
                    {parsed.slice(0, FOLDED_CHIP_LIMIT).map((item) => (
                        <span
                            key={`${item.index}-${item.url}`}
                            className="fin-figure rounded-[3px] border border-brand/30 px-1 py-px text-[10px] leading-[1.4] text-brand"
                        >
                            {item.index}
                        </span>
                    ))}
                    {parsed.length > FOLDED_CHIP_LIMIT && (
                        <span className="fin-figure text-[10px] text-label-3">
                            +{parsed.length - FOLDED_CHIP_LIMIT}
                        </span>
                    )}
                </span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-label-3">{hosts.join(" · ")}</span>
                <span className="fin-label shrink-0 text-label-3">
                    {t("sources.count", { count: parsed.length })}
                </span>
                <ChevronDown className="size-3.5 shrink-0 text-label-3" />
            </button>
        );
    }

    return (
        <div className="mb-3 mt-2">
            <div className="mb-1 flex justify-end">
                <button
                    type="button"
                    onClick={() => setCollapsed(true)}
                    aria-expanded
                    className="flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-label-3 transition-colors hover:bg-fill-1 hover:text-label-1"
                >
                    <span className="fin-label">{t("sources.collapse")}</span>
                    <ChevronUp className="size-3" />
                </button>
            </div>
            <div className="grid gap-1.5 sm:grid-cols-2">
                {/* Expansion only ever happens on a click, so the cascade is
                    always answering a gesture — never the message's own first
                    render (design v1 §11). */}
                {parsed.map((item, index) => (
                    <SourceCard
                        key={`${item.index}-${item.url}`}
                        item={item}
                        className="fin-rise"
                        style={{ "--fin-i": index } as CSSProperties}
                    />
                ))}
            </div>
        </div>
    );
};
