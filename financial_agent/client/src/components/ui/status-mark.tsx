import { cn } from "@/lib/utils";

/**
 * The status-mark family (design v2 §4.1): one constant 14×14 frame whose
 * core changes with the state. The frame never moves — "the instrument is
 * steady, the reading changes" — which is what makes three different states
 * read as one gauge rather than three icons.
 *
 * These two components are the only legal source of status iconography.
 * Colour comes from the caller via `currentColor`, and the caller may only
 * pick the status tokens: running → `text-brand`, ok → `text-up`,
 * error → `text-down` (design v2 §2).
 */

function Frame() {
    return (
        <rect
            x="1.25"
            y="1.25"
            width="11.5"
            height="11.5"
            rx="2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            opacity="0.3"
        />
    );
}

/** Work in progress: the core indexes a quarter turn per beat (.fin-working)
 *  — an escapement, not a throbber. Replaces `Loader2 animate-spin`. */
export function WorkingMark({ className }: { className?: string }) {
    return (
        <svg viewBox="0 0 14 14" className={cn("size-3.5 shrink-0", className)} aria-hidden="true">
            <Frame />
            <rect x="4.5" y="4.5" width="5" height="5" rx="0.75" fill="currentColor" className="fin-working" />
        </svg>
    );
}

/** A result that just landed: the stroke draws itself in (.fin-draw).
 *  Replaces `CheckCircle` / `XCircle` in status contexts. */
export function StatusMark({ status, className }: { status: "ok" | "error"; className?: string }) {
    return (
        <svg viewBox="0 0 14 14" className={cn("size-3.5 shrink-0", className)} aria-hidden="true">
            <Frame />
            {status === "ok" ? (
                <path
                    d="M4.2 7.3 L6.3 9.4 L9.9 4.9"
                    pathLength={1}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="fin-draw"
                />
            ) : (
                <path
                    d="M4.7 4.7 L9.3 9.3 M9.3 4.7 L4.7 9.3"
                    pathLength={1}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    className="fin-draw"
                />
            )}
        </svg>
    );
}
