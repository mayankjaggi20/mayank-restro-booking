import type Anthropic from "@anthropic-ai/sdk";
import { MAX_PARTY_SIZE, RESTAURANT } from "@/config/restaurant";
import type { AgentEvent, Booking, Channel } from "./types";
import { availableTimes, bookableTimes, checkDate, earlierAndLater, nextAvailable, pickTable, seatingTimes } from "./availability";
import { addDays, formatDate, formatTime, isValidDateString, isValidTimeString, todayLocal } from "./time";

export const TOOLS: Anthropic.Tool[] = [
  {
    name: "check_availability",
    description:
      "Check table availability for a date and party size. With `time`: says whether that seating is free; if not, gives the nearest earlier and later free times that day; if the whole day is full for that party size, gives the next available date and time. Without `time`: lists the free times (only use this when the guest asked to see times).",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD" },
        party_size: { type: "integer", minimum: 1 },
        time: { type: "string", description: "Optional seating time, HH:MM 24h, e.g. 19:30" },
      },
      required: ["date", "party_size"],
    },
  },
  {
    name: "create_booking",
    description:
      "Create a confirmed booking. Only call after the guest has given name, phone, party size, date and time AND confirmed the summary.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        phone: { type: "string", description: "Guest phone number, at least 10 digits" },
        party_size: { type: "integer", minimum: 1 },
        date: { type: "string", description: "YYYY-MM-DD" },
        time: { type: "string", description: "HH:MM 24h" },
        notes: { type: "string", description: "Optional: occasion, allergies, seating preference" },
      },
      required: ["name", "phone", "party_size", "date", "time"],
    },
  },
  {
    name: "find_bookings",
    description:
      "Find the guest's bookings by THEIR OWN phone number. Searches upcoming bookings, then recently cancelled ones, then the past 7 days. Pass `date` if the guest mentioned one.",
    input_schema: {
      type: "object",
      properties: {
        phone: { type: "string", description: "The guest's own phone number" },
        date: { type: "string", description: "Optional YYYY-MM-DD if the guest mentioned the booking date" },
      },
      required: ["phone"],
    },
  },
  {
    name: "cancel_booking",
    description: "Cancel a booking. Requires the booking reference and the phone number used to book. Confirm with the guest first.",
    input_schema: {
      type: "object",
      properties: {
        ref: { type: "string", description: "Booking reference, e.g. LL-4821" },
        phone: { type: "string" },
      },
      required: ["ref", "phone"],
    },
  },
];

export type BookingStore = {
  insert: (b: Booking) => Promise<{ ok: true; booking: Booking } | { ok: false; reason: "conflict" | "duplicate_ref" }>;
  cancel: (id: string) => Promise<Booking | null>;
};

export type ToolContext = {
  bookings: Booking[];
  conversationId: string;
  channel: Channel;
  now: Date;
  events: AgentEvent[];
  /** Where bookings are saved. Omitted in tests (in-memory only). */
  store?: BookingStore;
  /**
   * The guest's own phone number: the first one they typed in this chat (or the WhatsApp sender).
   * find_bookings / cancel_booking only work for this number, never on someone else's behalf.
   */
  guestPhone?: string;
  /**
   * Text of the agent's previous reply (before the guest's latest message). cancel_booking only works if that
   * reply showed the booking ref, i.e. the guest has been asked to confirm and has answered since.
   */
  lastAssistantText?: string;
};

type Input = Record<string, unknown>;

const digits = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const samePhone = (a: string, b: string) => {
  const x = digits(a);
  const y = digits(b);
  return x.length >= 10 && y.length >= 10 && x.slice(-10) === y.slice(-10);
};

/** Guardrail: lookups and cancellations only for the guest's own number (first one they gave in this chat). */
function ownPhoneError(phone: unknown, ctx: ToolContext): unknown | null {
  if (!ctx.guestPhone) {
    return { error: "need_guest_phone", message: "Ask the guest for THEIR OWN phone number first (the one used to book)." };
  }
  if (!samePhone(String(phone), ctx.guestPhone)) {
    return {
      error: "not_guest_phone",
      message:
        "Only the guest's own number (the first one they gave in this chat) can be used. Politely explain you can't look up or change someone else's booking; that person needs to contact us themselves.",
    };
  }
  return null;
}

function newRef(existing: Booking[]): string {
  const used = new Set(existing.map((b) => b.ref));
  for (let i = 0; i < 50; i++) {
    const ref = `LL-${Math.floor(1000 + Math.random() * 9000)}`;
    if (!used.has(ref)) return ref;
  }
  return `LL-${Date.now().toString().slice(-6)}`;
}

function partyError(size: unknown): string | null {
  if (!Number.isInteger(size) || (size as number) < 1) return "party_size must be a whole number of at least 1.";
  if ((size as number) > MAX_PARTY_SIZE) {
    return `Our largest table seats ${MAX_PARTY_SIZE}. For bigger groups please ask the guest to call ${RESTAURANT.info.phone}.`;
  }
  return null;
}

function describe(b: Booking) {
  const table = RESTAURANT.tables.find((t) => t.id === b.tableId);
  return {
    ref: b.ref,
    name: b.name,
    party_size: b.partySize,
    date: b.date,
    date_label: formatDate(b.date),
    time: formatTime(b.time),
    status: b.status,
    table: table ? `${table.label} (${table.seats} seats)` : b.tableId,
    notes: b.notes ?? null,
  };
}

export async function executeTool(name: string, input: Input, ctx: ToolContext): Promise<unknown> {
  switch (name) {
    case "check_availability": {
      const { date, party_size, time } = input;
      if (!isValidDateString(date)) return { error: "date must be YYYY-MM-DD" };
      const dateCheck = checkDate(date, ctx.now);
      if (!dateCheck.ok) return { error: dateCheck.reason, ...dateCheck };
      const pErr = partyError(party_size);
      if (pErr) return { error: pErr };
      const size = party_size as number;
      const free = availableTimes(ctx.bookings, date, size, ctx.now);
      const hasTime = time !== undefined && time !== null && time !== "";
      if (hasTime && !isValidTimeString(time)) return { error: "time must be HH:MM 24h" };

      // Nothing on this day for this party size: say so, and give the next open day (checked here, not guessed).
      const dayFull = () => {
        const next = nextAvailable(ctx.bookings, date, size, hasTime ? String(time) : null, ctx.now);
        const todayOver = bookableTimes(date, ctx.now).length === 0;
        return {
          available: false,
          date,
          date_label: formatDate(date),
          party_size: size,
          fully_booked_for_party: true,
          reason: todayOver
              ? "Today's last bookable seating has passed (seatings need at least 15 minutes' notice)."
              : `No table for ${size} at any time on this day.`,
          next_available: next ? { date: next.date, date_label: formatDate(next.date), time: formatTime(next.time) } : null,
          note: next
            ? `Tell the guest ${todayOver ? "today's last seating has passed" : "this day is fully booked for their party size"} and offer next_available (only that, nothing invented).`
            : `Nothing is free for this party size on any date that is open for booking. Tell the guest, and mention bookings for later dates open ${RESTAURANT.bookingWindowDays} days before at ${formatTime(RESTAURANT.bookingOpensAt)}, or they can call ${RESTAURANT.info.phone}.`,
        };
      };

      if (hasTime) {
        const t = String(time);
        if (free.length === 0) return dayFull();
        if (free.includes(t)) return { available: true, date, date_label: formatDate(date), time: formatTime(t), party_size: size };
        const { earlier, later } = earlierAndLater(free, t);
        const offSlot = !bookableTimes(date, ctx.now).includes(t);
        return {
          available: false,
          date,
          date_label: formatDate(date),
          party_size: size,
          reason: offSlot && seatingTimes().includes(t)
            ? "Too soon: same-day seatings need at least 15 minutes' notice."
            : offSlot
            ? `Not a seating time. Seatings are every ${RESTAURANT.slotMinutes} min from ${formatTime(RESTAURANT.firstSeating)} to ${formatTime(RESTAURANT.lastSeating)}, at least 15 minutes from now.`
            : "Fully booked at that time.",
          nearest_earlier: earlier ? formatTime(earlier) : null,
          nearest_later: later ? formatTime(later) : null,
          suggestions: [earlier, later].filter((x): x is string => !!x).map(formatTime),
          note: "Offer nearest_earlier and/or nearest_later (whichever are not null). Do not offer any other time.",
        };
      }
      if (free.length === 0) return dayFull();
      return {
        date,
        date_label: formatDate(date),
        party_size: size,
        available_times: free.map(formatTime),
        fully_booked: false,
      };
    }

    case "create_booking": {
      const { name: guest, phone, party_size, date, time, notes } = input;
      if (typeof guest !== "string" || guest.trim().length < 2) return { error: "Need the guest's name." };
      if (digits(phone).length < 10) return { error: "Need a valid phone number (at least 10 digits)." };
      if (!isValidDateString(date)) return { error: "date must be YYYY-MM-DD" };
      if (!isValidTimeString(time)) return { error: "time must be HH:MM 24h" };
      const dateCheck = checkDate(date, ctx.now);
      if (!dateCheck.ok) return { error: dateCheck.reason, ...dateCheck };
      const pErr = partyError(party_size);
      if (pErr) return { error: pErr };
      if (!bookableTimes(date, ctx.now).includes(time)) return { error: "That is not a bookable seating time." };

      // Guardrail: one booking per guest (phone) per day
      const existing = ctx.bookings.find((b) => b.status === "confirmed" && b.date === date && samePhone(b.phone, String(phone)));
      if (existing) {
        return {
          error: "already_booked",
          message: "This guest already has a booking on this day. Only one booking per guest per day. Tell them they're already booked with us.",
          existing_booking: describe(existing),
        };
      }

      // Try tables smallest-first. If the database says a table was just taken (race with another
      // guest), mark it busy locally and try the next one.
      for (let attempt = 0; attempt < RESTAURANT.tables.length + 2; attempt++) {
        const table = pickTable(ctx.bookings, date, time, party_size as number);
        if (!table) {
          const free = availableTimes(ctx.bookings, date, party_size as number, ctx.now);
          const { earlier, later } = earlierAndLater(free, time);
          return {
            error: "No table free at that time.",
            nearest_earlier: earlier ? formatTime(earlier) : null,
            nearest_later: later ? formatTime(later) : null,
          };
        }

        let booking: Booking = {
          id: crypto.randomUUID(),
          ref: newRef(ctx.bookings),
          name: guest.trim().slice(0, 60),
          phone: String(phone).trim().slice(0, 20),
          partySize: party_size as number,
          date,
          time,
          tableId: table.id,
          notes: typeof notes === "string" && notes.trim() ? notes.trim().slice(0, 200) : undefined,
          status: "confirmed",
          channel: ctx.channel,
          conversationId: ctx.conversationId,
          createdAt: new Date().toISOString(),
        };

        if (ctx.store) {
          const res = await ctx.store.insert(booking);
          if (!res.ok) {
            // Placeholder so pickTable skips this table (conflict) or the ref (duplicate) next round
            ctx.bookings.push({ ...booking, id: `blocked-${attempt}`, status: res.reason === "conflict" ? "confirmed" : "cancelled" });
            continue;
          }
          booking = res.booking;
        }

        ctx.bookings.push(booking);
        ctx.events.push({ type: "booking_created", booking });
        return { success: true, booking: describe(booking) };
      }
      return { error: "Couldn't save the booking. Please try again." };
    }

    case "find_bookings": {
      const { phone, date } = input;
      if (digits(phone).length < 10) return { error: "Need a valid phone number." };
      const guard = ownPhoneError(phone, ctx);
      if (guard) return guard;

      const today = todayLocal(ctx.now);
      const mine = ctx.bookings
        .filter((b) => samePhone(b.phone, String(phone)))
        .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
      const NOT_FOUND = {
        status: "not_found",
        bookings: [],
        message: `No reservation found for this number. Tell the guest we couldn't find their reservation and ask them to call ${RESTAURANT.info.phone}.`,
      };

      // Guest named a date: show what's on that date (any status)
      if (isValidDateString(date)) {
        const onDate = mine.filter((b) => b.date === date).map(describe);
        return onDate.length ? { status: "found_on_date", bookings: onDate } : NOT_FOUND;
      }

      const window = (from: number, to: number) => (b: Booking) => b.date >= addDays(today, from) && b.date <= addDays(today, to);
      // 1. Open (confirmed) bookings from today onward
      const upcoming = mine.filter((b) => b.status === "confirmed" && b.date >= today);
      if (upcoming.length) return { status: "found_upcoming", bookings: upcoming.map(describe) };
      // 2. Recently cancelled (dates in the last 7 days … next 7 days)
      const cancelled = mine.filter((b) => b.status === "cancelled" && window(-7, 7)(b));
      if (cancelled.length) {
        return {
          status: "only_cancelled",
          bookings: cancelled.map(describe),
          message: "These bookings are ALREADY CANCELLED. Tell the guest clearly. Do not suggest their phone number is wrong.",
        };
      }
      // 3. Confirmed bookings in the past 7 days (guest may have forgotten the date)
      const past = mine.filter((b) => b.status === "confirmed" && window(-7, -1)(b));
      if (past.length) {
        return { status: "only_past", bookings: past.map(describe), message: "This booking date has already passed. Tell the guest the date it was for." };
      }
      return NOT_FOUND;
    }

    case "cancel_booking": {
      const { ref, phone } = input;
      const guard = ownPhoneError(phone, ctx);
      if (guard) return guard;
      const b = ctx.bookings.find((x) => x.ref.toUpperCase() === String(ref ?? "").trim().toUpperCase());
      if (!b || !samePhone(b.phone, String(phone))) {
        return { error: "not_found", message: `No booking with that reference for this number. Ask them to double-check the reference, or call ${RESTAURANT.info.phone}.` };
      }
      if (b.status === "cancelled") {
        return { error: "already_cancelled", message: "This booking is already cancelled. Tell the guest clearly.", booking: describe(b) };
      }
      // Guardrail: confirm before cancelling. The booking (with its ref) must have been shown to the guest in
      // your previous message, and the guest has replied since. Otherwise show it and ask first.
      if (!(ctx.lastAssistantText ?? "").toUpperCase().includes(b.ref.toUpperCase())) {
        return {
          error: "confirm_first",
          message: `Not cancelled yet. First show the guest this booking (ref ${b.ref}, day, date, time, party size) and ask them to confirm the cancellation. Cancel only after they say yes in their next message.`,
          booking: describe(b),
        };
      }
      if (ctx.store) {
        const saved = await ctx.store.cancel(b.id);
        if (!saved) return { error: "That booking is already cancelled." };
      }
      b.status = "cancelled";
      ctx.events.push({ type: "booking_cancelled", booking: { ...b } });
      return { success: true, cancelled: describe(b) };
    }

    default:
      return { error: `Unknown tool: ${name}` };
  }
}
