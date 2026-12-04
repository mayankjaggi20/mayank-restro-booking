export type Channel = "web" | "whatsapp";

export type Booking = {
  id: string;
  ref: string; // short code guests see, e.g. LL-4821
  name: string;
  phone: string;
  partySize: number;
  date: string; // YYYY-MM-DD (restaurant local date)
  time: string; // HH:MM 24h
  tableId: string;
  notes?: string;
  status: "confirmed" | "cancelled";
  channel: Channel;
  conversationId: string;
  createdAt: string; // ISO
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: string; // ISO
};

export type AgentEvent =
  | { type: "booking_created"; booking: Booking }
  | { type: "booking_cancelled"; booking: Booking };

/** Web chat → /api/chat. The server keeps the history; the client only sends the new message. */
export type ChatRequest = {
  conversationId: string;
  message: string;
};

export type ChatResponse =
  | { ok: true; reply: string; bookingRefs: string[] }
  | { ok: false; error: string; code: string };

export type ConversationSummary = {
  id: string;
  channel: Channel;
  updatedAt: string;
  lastMessage: { role: "user" | "assistant"; text: string } | null;
  bookings: number;
};

export type DashboardData = {
  date: string;
  bookings: Booking[]; // phone numbers masked
  conversations: ConversationSummary[];
};
