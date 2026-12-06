// Server-only database access (Supabase). Uses the secret key, so never import this from a client component.
import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { RESTAURANT } from "@/config/restaurant";
import type { ToolCallTrace } from "./agent";
import type { Booking, Channel, ChatMessage, ConversationSummary } from "./types";
import { addDays, todayLocal } from "./time";

let client: SupabaseClient | null = null;

export function dbConfigured(): boolean {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY);
}

function db(): SupabaseClient {
  if (!client) {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SECRET_KEY;
    if (!url || !key) throw new Error("Supabase is not configured (SUPABASE_URL / SUPABASE_SECRET_KEY).");
    client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return client;
}

// ---------- Bookings ----------

type BookingRow = {
  id: string;
  ref: string;
  guest_name: string;
  phone: string;
  party_size: number;
  booking_date: string;
  start_time: string; // "20:00:00"
  table_id: string;
  notes: string | null;
  status: "confirmed" | "cancelled";
  channel: Channel;
  conversation_id: string | null;
  created_at: string;
};

const BOOKING_COLS =
  "id, ref, guest_name, phone, party_size, booking_date, start_time, table_id, notes, status, channel, conversation_id, created_at";

function toBooking(r: BookingRow): Booking {
  return {
    id: r.id,
    ref: r.ref,
    name: r.guest_name,
    phone: r.phone,
    partySize: r.party_size,
    date: r.booking_date,
    time: r.start_time.slice(0, 5),
    tableId: r.table_id,
    notes: r.notes ?? undefined,
    status: r.status,
    channel: r.channel,
    conversationId: r.conversation_id ?? "",
    createdAt: r.created_at,
  };
}

/** Bookings from a week ago through the booking window + a margin (availability checks and booking lookups). */
export async function loadUpcomingBookings(): Promise<Booking[]> {
  const today = todayLocal();
  const { data, error } = await db()
    .from("bookings")
    .select(BOOKING_COLS)
    .gte("booking_date", addDays(today, -7)) // past week: lets find_bookings spot past/cancelled bookings
    .lte("booking_date", addDays(today, RESTAURANT.bookingWindowDays + 8))
    .order("booking_date")
    .order("start_time");
  if (error) throw error;
  return (data as BookingRow[]).map(toBooking);
}

export async function loadBookingsForDate(date: string): Promise<Booking[]> {
  const { data, error } = await db()
    .from("bookings")
    .select(BOOKING_COLS)
    .eq("booking_date", date)
    .order("start_time");
  if (error) throw error;
  return (data as BookingRow[]).map(toBooking);
}

export type InsertResult = { ok: true; booking: Booking } | { ok: false; reason: "conflict" | "duplicate_ref" };

export async function insertBooking(b: Booking): Promise<InsertResult> {
  const { data, error } = await db()
    .from("bookings")
    .insert({
      id: b.id,
      ref: b.ref,
      guest_name: b.name,
      phone: b.phone,
      party_size: b.partySize,
      booking_date: b.date,
      start_time: b.time,
      table_id: b.tableId,
      notes: b.notes ?? null,
      status: b.status,
      channel: b.channel,
      conversation_id: b.conversationId || null,
    })
    .select(BOOKING_COLS)
    .single();
  if (error) {
    if (error.code === "23P01") return { ok: false, reason: "conflict" }; // exclusion constraint: table taken
    if (error.code === "23505") return { ok: false, reason: "duplicate_ref" };
    throw error;
  }
  return { ok: true, booking: toBooking(data as BookingRow) };
}

export async function cancelBookingById(id: string): Promise<Booking | null> {
  const { data, error } = await db()
    .from("bookings")
    .update({ status: "cancelled" })
    .eq("id", id)
    .eq("status", "confirmed")
    .select(BOOKING_COLS)
    .maybeSingle();
  if (error) throw error;
  return data ? toBooking(data as BookingRow) : null;
}

// ---------- Conversations & messages ----------

export async function ensureConversation(id: string, channel: Channel, customerPhone?: string) {
  const { error } = await db()
    .from("conversations")
    .upsert({ id, channel, customer_phone: customerPhone ?? null, updated_at: new Date().toISOString() }, { onConflict: "id" });
  if (error) throw error;
}

export async function addMessage(conversationId: string, role: "user" | "assistant", content: string, toolCalls?: ToolCallTrace[]) {
  const { error } = await db()
    .from("messages")
    .insert({ conversation_id: conversationId, role, content, tool_calls: toolCalls?.length ? toolCalls : null });
  if (error) throw error;
  await db().from("conversations").update({ updated_at: new Date().toISOString() }).eq("id", conversationId);
}

export async function loadMessages(conversationId: string, limit = 50): Promise<(ChatMessage & { toolCalls?: ToolCallTrace[] })[]> {
  const { data, error } = await db()
    .from("messages")
    .select("id, role, content, created_at, tool_calls")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? [])
    .reverse()
    .map((m) => ({ id: String(m.id), role: m.role, text: m.content, at: m.created_at, toolCalls: (m.tool_calls as ToolCallTrace[] | null) ?? undefined }));
}

export async function countUserMessages(conversationId: string): Promise<number> {
  const { count, error } = await db()
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversationId)
    .eq("role", "user");
  if (error) throw error;
  return count ?? 0;
}

export async function recentConversations(limit = 30): Promise<ConversationSummary[]> {
  const { data: convs, error } = await db()
    .from("conversations")
    .select("id, channel, updated_at")
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  if (!convs?.length) return [];
  const ids = convs.map((c) => c.id);

  const [{ data: msgs, error: mErr }, { data: bks, error: bErr }] = await Promise.all([
    db().from("messages").select("conversation_id, role, content, created_at").in("conversation_id", ids).order("created_at", { ascending: false }).limit(500),
    db().from("bookings").select("conversation_id").in("conversation_id", ids).eq("status", "confirmed"),
  ]);
  if (mErr) throw mErr;
  if (bErr) throw bErr;

  const last = new Map<string, { role: "user" | "assistant"; text: string }>();
  for (const m of msgs ?? []) if (!last.has(m.conversation_id)) last.set(m.conversation_id, { role: m.role, text: m.content });
  const counts = new Map<string, number>();
  for (const b of bks ?? []) counts.set(b.conversation_id, (counts.get(b.conversation_id) ?? 0) + 1);

  return convs
    .filter((c) => last.has(c.id))
    .map((c) => ({ id: c.id, channel: c.channel, updatedAt: c.updated_at, lastMessage: last.get(c.id) ?? null, bookings: counts.get(c.id) ?? 0 }));
}

// ---------- Usage / budget ----------

export async function logUsage(row: {
  conversationId: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costInr: number;
}) {
  const { error } = await db().from("usage_log").insert({
    conversation_id: row.conversationId,
    input_tokens: row.input,
    output_tokens: row.output,
    cache_read_tokens: row.cacheRead,
    cache_write_tokens: row.cacheWrite,
    cost_inr: Math.round(row.costInr * 10000) / 10000,
  });
  if (error) throw error;
}

export async function spendSince(since: Date): Promise<number> {
  const { data, error } = await db().rpc("spend_since", { since: since.toISOString() });
  if (error) throw error;
  return Number(data ?? 0);
}
