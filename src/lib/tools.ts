import type Anthropic from "@anthropic-ai/sdk";
import { MAX_PARTY_SIZE, RESTAURANT } from "@/config/restaurant";
import type { AgentEvent, Booking, Channel } from "./types";
import { availableTimes, bookableTimes, checkDate, nearestAlternatives, pickTable } from "./availability";
import { formatDate, formatTime, isValidDateString, isValidTimeString } from "./time";

export const TOOLS: Anthropic.Tool[] = [
  {
    name: "check_availability",
    description:
      "Check table availability for a date and party size. If `time` is given, says whether that exact seating is free and suggests nearby alternatives; otherwise lists all free seating times that day.",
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
    description: "Find a guest's upcoming confirmed bookings by phone number.",
    input_schema: {
      type: "object",
      properties: { phone: { type: "string" } },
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
};

type Input = Record<string, unknown>;

const digits = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const samePhone = (a: string, b: string) => {
  const x = digits(a);
  const y = digits(b);
  return x.length >= 10 && y.length >= 10 && x.slice(-10) === y.slice(-10);
};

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
      if (!dateCheck.ok) return { error: dateCheck.reason };
      const pErr = partyError(party_size);
      if (pErr) return { error: pErr };
      const size = party_size as number;
      const free = availableTimes(ctx.bookings, date, size, ctx.now);

      if (time !== undefined && time !== null && time !== "") {
        if (!isValidTimeString(time)) return { error: "time must be HH:MM 24h" };
        if (!bookableTimes(date, ctx.now).includes(time)) {
          return {
            available: false,
            reason: `Seatings are every ${RESTAURANT.slotMinutes} min from ${formatTime(RESTAURANT.firstSeating)} to ${formatTime(RESTAURANT.lastSeating)}, and must be at least 15 minutes from now.`,
            suggestions: nearestAlternatives(free, time).map(formatTime),
          };
        }
        const ok = free.includes(time);
        return ok
          ? { available: true, date, time: formatTime(time), party_size: size }
          : { available: false, reason: "Fully booked at that time.", suggestions: nearestAlternatives(free, time).map(formatTime) };
      }
      if (bookableTimes(date, ctx.now).length === 0) {
        return { date, date_label: formatDate(date), available_times: [], note: "Today's last seating has passed. Offer another day." };
      }
      return {
        date,
        date_label: formatDate(date),
        party_size: size,
        available_times: free.map(formatTime),
        fully_booked: free.length === 0,
      };
    }

    case "create_booking": {
      const { name: guest, phone, party_size, date, time, notes } = input;
      if (typeof guest !== "string" || guest.trim().length < 2) return { error: "Need the guest's name." };
      if (digits(phone).length < 10) return { error: "Need a valid phone number (at least 10 digits)." };
      if (!isValidDateString(date)) return { error: "date must be YYYY-MM-DD" };
      if (!isValidTimeString(time)) return { error: "time must be HH:MM 24h" };
      const dateCheck = checkDate(date, ctx.now);
      if (!dateCheck.ok) return { error: dateCheck.reason };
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
          return { error: "No table free at that time.", suggestions: nearestAlternatives(free, time).map(formatTime) };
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
      const { phone } = input;
      if (digits(phone).length < 10) return { error: "Need a valid phone number." };
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: RESTAURANT.timezone }).format(ctx.now);
      const found = ctx.bookings
        .filter((b) => b.status === "confirmed" && b.date >= today && samePhone(b.phone, String(phone)))
        .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
        .map(describe);
      return { bookings: found };
    }

    case "cancel_booking": {
      const { ref, phone } = input;
      const b = ctx.bookings.find((x) => x.ref.toUpperCase() === String(ref ?? "").trim().toUpperCase());
      if (!b || !samePhone(b.phone, String(phone))) return { error: "No booking found with that reference and phone number." };
      if (b.status === "cancelled") return { error: "That booking is already cancelled." };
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
