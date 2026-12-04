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

export type Conversation = {
  id: string;
  channel: Channel;
  startedAt: string;
  updatedAt: string;
  messages: ChatMessage[];
};

export type AgentEvent =
  | { type: "booking_created"; booking: Booking }
  | { type: "booking_cancelled"; booking: Booking };

export type ChatRequest = {
  conversationId: string;
  messages: { role: "user" | "assistant"; text: string }[];
  bookings: Booking[];
  accessCode?: string;
};

export type ChatResponse =
  | { ok: true; reply: string; bookings: Booking[]; events: AgentEvent[]; costInr: number }
  | { ok: false; error: string; code: string };
