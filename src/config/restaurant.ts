// Everything about the restaurant lives here. Change a value, push, and Vercel redeploys.

export type Table = { id: string; label: string; seats: number };

export const RESTAURANT = {
  name: "Little Lantern",
  emoji: "🏮",
  tagline: "Dinner by lantern light · 7 PM – 10 PM",
  timezone: "Asia/Kolkata",

  // 5 tables. Assumed mix: 2 two-seaters, 2 four-seaters, 1 six-seater.
  tables: [
    { id: "T1", label: "Table 1", seats: 2 },
    { id: "T2", label: "Table 2", seats: 2 },
    { id: "T3", label: "Table 3", seats: 4 },
    { id: "T4", label: "Table 4", seats: 4 },
    { id: "T5", label: "Table 5", seats: 6 },
  ] as Table[],

  // Dinner only. Seatings every 30 min; each booking holds the table for 90 min.
  firstSeating: "19:00",
  lastSeating: "21:30",
  slotMinutes: 30,
  bookingDurationMinutes: 90,

  // Booking window: bookings for a date open exactly this many days before, at this local time.
  // e.g. 7 + "09:00": bookings for Tue 8 Dec open on Tue 1 Dec at 9:00 AM.
  bookingWindowDays: 7,
  bookingOpensAt: "09:00",

  // Facts the agent may share. Sample content: edit freely.
  info: {
    address: "12 Lantern Lane, Indiranagar, Bengaluru (sample address)",
    phone: "+91 98765 43210 (sample number)",
    // The menu has not been shared with the assistant on purpose: it must not describe dishes, prices or dietary options.
    menu: "Not available in this chat. Guests can ask the team on the restaurant phone number.",
    policies: [
      "Tables are held for 15 minutes past the booking time.",
      "Each booking has the table for 1 hour 30 minutes.",
      "For groups larger than 6, guests should call the restaurant.",
    ],
  },
};

export const MAX_PARTY_SIZE = Math.max(...RESTAURANT.tables.map((t) => t.seats));
