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

  // How far ahead guests can book.
  bookingWindowDays: 14,

  // Facts the agent may share. Sample content: edit freely.
  info: {
    address: "12 Lantern Lane, Indiranagar, Bengaluru (sample address)",
    phone: "+91 98765 43210 (sample number)",
    cuisine: "Modern Indian small plates and slow-cooked curries",
    highlights: [
      "Smoked butter chicken",
      "Jackfruit biryani (vegan)",
      "Charred corn & chilli chaat",
      "Saffron kulfi with pistachio crumb",
    ],
    dietary: "Vegetarian, vegan and Jain options available. Tell us about allergies when booking.",
    policies: [
      "Tables are held for 15 minutes past the booking time.",
      "Each booking has the table for 1 hour 30 minutes.",
      "For groups larger than 6, guests should call the restaurant.",
    ],
  },
};

export const MAX_PARTY_SIZE = Math.max(...RESTAURANT.tables.map((t) => t.seats));
