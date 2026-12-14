import { test } from "node:test";
import assert from "node:assert/strict";
import { marketSession, etDateString } from "../marketHours.ts";

// 2026-07-28 is a Tuesday. EDT = UTC-4.
test("regular session", () => {
  assert.equal(marketSession(new Date("2026-07-28T14:00:00Z")), "regular"); // 10:00 ET
  assert.equal(marketSession(new Date("2026-07-28T13:30:00Z")), "regular"); // 09:30 ET, market open
  assert.equal(marketSession(new Date("2026-07-28T19:59:00Z")), "regular"); // 15:59 ET
});

test("pre-market session", () => {
  assert.equal(marketSession(new Date("2026-07-28T08:00:00Z")), "pre-market"); // 04:00 ET
  assert.equal(marketSession(new Date("2026-07-28T13:29:00Z")), "pre-market"); // 09:29 ET
});

test("after-hours session", () => {
  assert.equal(marketSession(new Date("2026-07-28T20:00:00Z")), "after-hours"); // 16:00 ET
  assert.equal(marketSession(new Date("2026-07-28T23:59:00Z")), "after-hours"); // 19:59 ET
});

test("closed outside trading hours and on weekends", () => {
  assert.equal(marketSession(new Date("2026-07-28T05:00:00Z")), "closed");     // 01:00 ET Tuesday
  assert.equal(marketSession(new Date("2026-07-25T14:00:00Z")), "closed");     // Saturday
  assert.equal(marketSession(new Date("2026-07-26T14:00:00Z")), "closed");     // Sunday
});

test("standard time EST = UTC-5", () => {
  // 2026-01-06 is a Tuesday; 14:00 UTC = 09:00 ET, market not yet open
  assert.equal(marketSession(new Date("2026-01-06T14:00:00Z")), "pre-market");
  assert.equal(marketSession(new Date("2026-01-06T15:00:00Z")), "regular"); // 10:00 ET
});

test("etDateString returns the Eastern-time calendar date", () => {
  assert.equal(etDateString(new Date("2026-07-28T14:00:00Z")), "2026-07-28");
  // 02:00 UTC Wednesday = 22:00 ET Tuesday
  assert.equal(etDateString(new Date("2026-07-29T02:00:00Z")), "2026-07-28");
});

// ── the calendar, now that execution depends on it ────────────────────────────

import {
  assertCalendarIsCurrent,
  CALENDAR_VALID_THROUGH,
  isTradingDay,
  regularCloseMinutes,
} from "../marketHours.ts";

/** 14:00 UTC is 10:00 ET during daylight saving, 09:00 ET otherwise. */
function et(date: string, hhmm: string): Date {
  return new Date(`${date}T${hhmm}:00-05:00`);
}

test("a weekday holiday is closed all day, not merely labelled", () => {
  assert.equal(isTradingDay(et("2026-11-26", "11:00")), false, "Thanksgiving");
  assert.equal(marketSession(et("2026-11-26", "11:00")), "closed");
});

test("an ordinary weekday is open", () => {
  assert.equal(isTradingDay(et("2026-11-25", "11:00")), true);
  assert.equal(marketSession(et("2026-11-25", "11:00")), "regular");
});

test("an early close ends the regular session at 13:00 and leaves no after-hours", () => {
  const earlyClose = "2026-11-27"; // day after Thanksgiving
  assert.equal(regularCloseMinutes(et(earlyClose, "10:00")), 13 * 60);
  assert.equal(marketSession(et(earlyClose, "12:30")), "regular");
  assert.equal(marketSession(et(earlyClose, "13:30")), "closed", "no after-hours on a half day");
});

test("a normal day still has an after-hours session", () => {
  assert.equal(marketSession(et("2026-11-25", "17:00")), "after-hours");
});

test("weekends stay closed", () => {
  assert.equal(isTradingDay(et("2026-11-28", "11:00")), false);
});

test("the calendar has not run out", () => {
  // Fails while there is still time to extend the table. When this goes red,
  // add next year's NYSE holidays and move CALENDAR_VALID_THROUGH forward.
  assertCalendarIsCurrent();
});

test("the calendar guard actually fires as its expiry approaches", () => {
  const nearExpiry = new Date(Date.parse(`${CALENDAR_VALID_THROUGH}T00:00:00Z`) - 10 * 86_400_000);
  assert.throws(() => assertCalendarIsCurrent(nearExpiry), /runs out/);
});
