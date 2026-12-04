import { RESTAURANT, type Table } from "@/config/restaurant";
import type { Booking } from "./types";
import { addDays, fromMinutes, nowMinutesLocal, todayLocal, toMinutes } from "./time";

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

export type DateCheck = { ok: true } | { ok: false; reason: string };

/** Is the date inside the booking window (today .. today + window)? */
export function checkDate(date: string, now = new Date()): DateCheck {
  const today = todayLocal(now);
  const last = addDays(today, RESTAURANT.bookingWindowDays);
  if (date < today) return { ok: false, reason: "That date is in the past." };
  if (date > last) {
    return { ok: false, reason: `We only take bookings up to ${RESTAURANT.bookingWindowDays} days ahead (until ${last}).` };
  }
  return { ok: true };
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

/** Available times closest to the requested time (for suggestions). */
export function nearestAlternatives(available: string[], time: string, count = 3): string[] {
  return [...available]
    .sort((a, b) => Math.abs(toMinutes(a) - toMinutes(time)) - Math.abs(toMinutes(b) - toMinutes(time)))
    .slice(0, count)
    .sort();
}
