// @hidden
import { useTranslation } from "react-i18next";
import { WorkingMark } from "@/components/ui/status-mark";

/** The assistant thinking before any text arrives. The same working mark as
 *  everywhere else (design v2 §4.1) — the app has exactly one way of saying
 *  "the machine is doing work", and bouncing dots were a second one. */
export default function MessageLoading() {
    const { t } = useTranslation();

    return (
        <span role="img" aria-label={t("common.loadingAnimation")} className="inline-flex items-center text-label-3">
            <WorkingMark className="size-4" />
        </span>
    );
}
