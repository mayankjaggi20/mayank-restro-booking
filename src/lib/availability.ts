import { RESTAURANT, type Table } from "@/config/restaurant";
import type { Booking } from "./types";
import { addDays, formatDate, formatTime, fromMinutes, nowMinutesLocal, todayLocal, toMinutes } from "./time";

/** All seating start times, e.g. ["19:00", "19:30", ... "21:30"]. */
export function seatingTimes(): string[] {
  const out: string[] = [];
  for (let m = toMinutes(RESTAURANT.firstSeating); m <= toMinutes(RESTAURANT.lastSeating); m += RESTAURANT.slotMinutes) {
    out.push(fromMinutes(m));
  }
  return out;
}

function overlaps(a: string, b: string): boolean {
  return Math.abs(toMinutes(a) - toMinutes(b)) < RESTAURANT.bookingDurationMinutes;
}

/** Tables with no confirmed booking overlapping `time` on `date`. */
export function freeTables(bookings: Booking[], date: string, time: string): Table[] {
  const busy = new Set(
    bookings
      .filter((b) => b.status === "confirmed" && b.date === date && overlaps(b.time, time))
      .map((b) => b.tableId),
  );
  return RESTAURANT.tables.filter((t) => !busy.has(t.id));
}

/** Smallest free table that fits the party, or null. */
export function pickTable(bookings: Booking[], date: string, time: string, partySize: number): Table | null {
  const fits = freeTables(bookings, date, time)
    .filter((t) => t.seats >= partySize)
    .sort((a, b) => a.seats - b.seats);
  return fits[0] ?? null;
}

export type DateCheck =
  | { ok: true }
  | { ok: false; code: "past"; reason: string }
  | { ok: false; code: "not_open_yet"; reason: string; opens_on: string; opens_at: string };

/** When bookings for `date` open: N days before, at the opening time (restaurant local). */
export function bookingOpensFor(date: string): { date: string; time: string } {
  return { date: addDays(date, -RESTAURANT.bookingWindowDays), time: RESTAURANT.bookingOpensAt };
}

/** Is the date bookable right now? Not in the past, and its booking window has opened. */
export function checkDate(date: string, now = new Date()): DateCheck {
  const today = todayLocal(now);
  if (date < today) return { ok: false, code: "past", reason: "That date is in the past." };
  const opens = bookingOpensFor(date);
  const opened = today > opens.date || (today === opens.date && nowMinutesLocal(now) >= toMinutes(opens.time));
  if (!opened) {
    const label = `${formatDate(opens.date)} at ${formatTime(opens.time)}`;
    return {
      ok: false,
      code: "not_open_yet",
      reason: `Bookings for ${formatDate(date)} open on ${label} (${RESTAURANT.bookingWindowDays} days before).`,
      opens_on: formatDate(opens.date),
      opens_at: formatTime(opens.time),
    };
  }
  return { ok: true };
}

/** Dates bookable right now (today … the furthest date whose window has opened). */
export function bookableDates(now = new Date()): string[] {
  const today = todayLocal(now);
  const out: string[] = [];
  for (let i = 0; i <= RESTAURANT.bookingWindowDays; i++) {
    const d = addDays(today, i);
    if (checkDate(d, now).ok) out.push(d);
  }
  return out;
}

/** Seating times still bookable on `date` (drops times already past if it's today). */
export function bookableTimes(date: string, now = new Date()): string[] {
  const times = seatingTimes();
  if (date !== todayLocal(now)) return times;
  const cutoff = nowMinutesLocal(now) + 15; // need at least 15 min notice
  return times.filter((t) => toMinutes(t) >= cutoff);
}

/** Times on `date` where a table for `partySize` is available. */
export function availableTimes(bookings: Booking[], date: string, partySize: number, now = new Date()): string[] {
  return bookableTimes(date, now).filter((t) => pickTable(bookings, date, t, partySize) !== null);
}

/** The closest available time before and after the requested time on the same day (either may be null). */
export function earlierAndLater(available: string[], time: string): { earlier: string | null; later: string | null } {
  const t = toMinutes(time);
  const before = available.filter((a) => toMinutes(a) < t).sort();
  const after = available.filter((a) => toMinutes(a) > t).sort();
  return { earlier: before.at(-1) ?? null, later: after[0] ?? null };
}

/**
 * First date after `afterDate` (within the open booking window) with a table for `partySize`,
 * and the free time on it closest to `preferredTime` (or the earliest). Null if nothing is open.
 */
export function nextAvailable(
  bookings: Booking[],
  afterDate: string,
  partySize: number,
  preferredTime: string | null,
  now = new Date(),
): { date: string; time: string } | null {
  for (const d of bookableDates(now)) {
    if (d <= afterDate) continue;
    const free = availableTimes(bookings, d, partySize, now);
    if (free.length === 0) continue;
    const time = preferredTime ? nearestAlternatives(free, preferredTime, 1)[0] : free[0];
    return { date: d, time };
  }
  return null;
}

/** Available times closest to the requested time (for suggestions). */
export function nearestAlternatives(available: string[], time: string, count = 3): string[] {
  return [...available]
    .sort((a, b) => Math.abs(toMinutes(a) - toMinutes(time)) - Math.abs(toMinutes(b) - toMinutes(time)))
    .slice(0, count)
    .sort();
}
