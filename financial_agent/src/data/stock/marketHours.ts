export type MarketSession = "pre-market" | "regular" | "after-hours" | "closed";

const ET_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  weekday: "short",
  hour12: false,
});

type EtClock = { date: string; minutes: number; weekday: string };

function etClock(now: Date): EtClock {
  const parts = ET_PARTS.formatToParts(now);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
  // On some runtimes, hour12:false renders midnight as "24"
  const hour = get("hour") === "24" ? 0 : Number(get("hour"));
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: hour * 60 + Number(get("minute")),
    weekday: get("weekday"),
  };
}

/** Eastern-time calendar date "YYYY-MM-DD". */
export function etDateString(now: Date): string {
  return etClock(now).date;
}

/**
 * Dates the NYSE is closed all day.
 *
 * A static table rather than a call to a venue API: the monitor consults this on
 * every pass, and a gate that can fail to answer is a gate that has to decide
 * what to do when it cannot — which is exactly the decision nobody wants made at
 * 09:30. The cost is that the table expires; `assertCalendarIsCurrent` makes
 * that expiry loud, months before it can matter.
 *
 * Verify against the NYSE holiday calendar when extending.
 */
const HOLIDAYS = new Set<string>([
  // 2026
  "2026-01-01", // New Year's Day
  "2026-01-19", // Martin Luther King Jr. Day
  "2026-02-16", // Washington's Birthday
  "2026-04-03", // Good Friday
  "2026-05-25", // Memorial Day
  "2026-06-19", // Juneteenth
  "2026-07-03", // Independence Day (observed; July 4 is a Saturday)
  "2026-09-07", // Labor Day
  "2026-11-26", // Thanksgiving Day
  "2026-12-25", // Christmas Day
  // 2027
  "2027-01-01", // New Year's Day
  "2027-01-18", // Martin Luther King Jr. Day
  "2027-02-15", // Washington's Birthday
  "2027-03-26", // Good Friday
  "2027-05-31", // Memorial Day
  "2027-06-18", // Juneteenth (observed; June 19 is a Saturday)
  "2027-07-05", // Independence Day (observed; July 4 is a Sunday)
  "2027-09-06", // Labor Day
  "2027-11-25", // Thanksgiving Day
  "2027-12-24", // Christmas Day (observed; December 25 is a Saturday)
]);

/** Dates the NYSE closes early, mapped to the closing time in ET minutes. */
const EARLY_CLOSES = new Map<string, number>([
  ["2026-11-27", 13 * 60], // day after Thanksgiving
  ["2026-12-24", 13 * 60], // Christmas Eve
  ["2027-11-26", 13 * 60], // day after Thanksgiving
]);

/**
 * The last date this calendar can be trusted through.
 *
 * Past it, `marketSession` would report a holiday as a normal trading day. The
 * guard test fails while there is still time to extend the table, not after.
 */
export const CALENDAR_VALID_THROUGH = "2027-12-31";

/** How much warning the guard test gives before the calendar runs out. */
export const CALENDAR_WARNING_DAYS = 90;

/**
 * Throws once the calendar is within `CALENDAR_WARNING_DAYS` of running out.
 * Called from a test so the warning lands in CI rather than in a trading session.
 */
export function assertCalendarIsCurrent(now: Date = new Date()): void {
  const expiry = Date.parse(`${CALENDAR_VALID_THROUGH}T00:00:00Z`);
  const daysLeft = Math.floor((expiry - now.getTime()) / 86_400_000);
  if (daysLeft > CALENDAR_WARNING_DAYS) return;
  throw new Error(
    `The market calendar in src/data/stock/marketHours.ts runs out on ${CALENDAR_VALID_THROUGH} `
    + `(${daysLeft} days away). Add next year's NYSE holidays and early closes to HOLIDAYS and `
    + `EARLY_CLOSES, then move CALENDAR_VALID_THROUGH forward. Until then the monitor will treat `
    + `holidays as ordinary trading days.`,
  );
}

/** Whether US equities trade at all on this Eastern-time date. */
export function isTradingDay(now: Date): boolean {
  const { date, weekday } = etClock(now);
  if (weekday === "Sat" || weekday === "Sun") return false;
  return !HOLIDAYS.has(date);
}

/** The regular-session close for this date in ET minutes; early-close days end sooner. */
export function regularCloseMinutes(now: Date): number {
  return EARLY_CLOSES.get(etClock(now).date) ?? 16 * 60;
}

/**
 * Which session US equities are currently in.
 *
 * Holiday- and early-close-aware, so it is safe to gate execution on and not
 * only to label a screen with. Pre-market 04:00-09:30, regular 09:30 to the
 * day's close, after-hours until 20:00 (Eastern time).
 */
export function marketSession(now: Date): MarketSession {
  if (!isTradingDay(now)) return "closed";
  const { date, minutes } = etClock(now);
  const close = EARLY_CLOSES.get(date) ?? 16 * 60;
  if (minutes >= 4 * 60 && minutes < 9 * 60 + 30) return "pre-market";
  if (minutes >= 9 * 60 + 30 && minutes < close) return "regular";
  // An early close ends the trading day; there is no after-hours session to run
  // into, so anything past it is simply closed.
  if (close === 16 * 60 && minutes >= close && minutes < 20 * 60) return "after-hours";
  return "closed";
}

/** Minutes since Eastern midnight — the clock a `session_window` is written in. */
export function etMinutesOfDay(now: Date): number {
  return etClock(now).minutes;
}
