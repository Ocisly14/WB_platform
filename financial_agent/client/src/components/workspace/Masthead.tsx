import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Languages } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useLanguage } from "@/contexts/LanguageContext";

/**
 * The instrument's frame (design v2 §7): the ink bar that every full-page
 * surface — workspace, strategies list, strategy detail — renders at its top.
 * It is ink in both themes, carries the brand FA mark and the decaying brand
 * hairline, and holds the theme/language controls. One frame, one component:
 * before this existed the strategy pages simply dropped the frame, which is
 * why they had no way out.
 *
 * The FA mark is a link home — the mark on an instrument's face is also the
 * maker's plate, and clicking it always returns to the workspace.
 *
 * `leading` renders before the FA mark (the workspace's off-canvas rail
 * button); `children` render after the separator and are the surface's
 * identity: a topic name, a breadcrumb, a page title. Everything on the bar
 * must pick from the mast-* ladder — theme-relative tokens vanish against a
 * surface that never changes.
 */
export function Masthead({ leading, children }: { leading?: ReactNode; children?: ReactNode }) {
    const { t } = useTranslation();
    const { language, setLanguage } = useLanguage();

    return (
        <div className="shrink-0">
            <div className="flex h-10 items-center justify-between gap-3 bg-mast px-3">
                <div className="flex min-w-0 items-center gap-2.5">
                    {leading}
                    <Link
                        to="/"
                        aria-label={t("masthead.home")}
                        title={t("masthead.home")}
                        className="flex size-6 shrink-0 items-center justify-center rounded-[5px] bg-brand text-[10px] font-bold text-white transition-opacity hover:opacity-85"
                    >
                        FA
                    </Link>
                    <span className="h-4 w-px shrink-0 bg-mast-sep" aria-hidden="true" />
                    {children}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                    <ThemeToggle className="size-[26px] rounded-[5px] text-mast-fg-2 hover:bg-mast-fill hover:text-mast-fg-1" />

                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("workspace.statusBar.toggleLanguage")}
                        onClick={() => setLanguage(language === "en" ? "zh-CN" : "en")}
                        className="size-[26px] rounded-[5px] text-mast-fg-2 hover:bg-mast-fill hover:text-mast-fg-1"
                    >
                        <Languages className="size-3.5" />
                    </Button>
                </div>
            </div>
            <div className="fin-mast-rule" aria-hidden="true" />
        </div>
    );
}
