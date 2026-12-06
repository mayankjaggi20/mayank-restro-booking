import { NextResponse } from "next/server";
import { LIMITS } from "@/config/limits";
import { costInr, runAgent } from "@/lib/agent";
import { addMessage, cancelBookingById, countUserMessages, dbConfigured, ensureConversation, insertBooking, loadMessages, loadUpcomingBookings, logUsage } from "@/lib/db";
import { budgetStatus, rateLimited } from "@/lib/guards";
import type { ChatRequest, ChatResponse } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fail = (status: number, code: string, error: string) =>
  NextResponse.json<ChatResponse>({ ok: false, code, error }, { status });

export async function POST(req: Request) {
  let body: ChatRequest;
  try {
    body = await req.json();
  } catch {
    return fail(400, "bad_request", "Invalid request.");
  }

  // 1. Validate
  const conversationId = String(body.conversationId ?? "");
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!UUID.test(conversationId)) return fail(400, "bad_request", "Invalid conversation.");
  if (!message) return fail(400, "bad_request", "Send a message to start.");
  if (message.length > LIMITS.maxUserMessageChars) {
    return fail(400, "too_long", `Please keep messages under ${LIMITS.maxUserMessageChars} characters.`);
  }

  // 2. Setup checks
  if (!dbConfigured()) return fail(500, "no_db", "Server is missing the Supabase settings (SUPABASE_URL / SUPABASE_SECRET_KEY).");
  if (!process.env.ANTHROPIC_API_KEY) return fail(500, "no_key", "Server is missing ANTHROPIC_API_KEY.");

  // 3. Rate limit + budget
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (rateLimited(ip)) return fail(429, "rate_limit", "You're sending messages quickly. Please wait a few minutes.");

  try {
    if ((await budgetStatus()).blocked) {
      return fail(429, "budget", "The demo has hit its usage limit for now. Please try again later.");
    }

    await ensureConversation(conversationId, "web");
    if ((await countUserMessages(conversationId)) >= LIMITS.maxUserMessagesPerChat) {
      return fail(429, "chat_limit", "This chat has reached its message limit. Start a new chat to continue.");
    }
    await addMessage(conversationId, "user", message);

    // 4. History from the database (must start with a user turn)
    let history = (await loadMessages(conversationId, LIMITS.maxHistoryMessages)).map((m) => ({ role: m.role, text: m.text, toolCalls: m.toolCalls }));
    while (history.length && history[0].role !== "user") history = history.slice(1);

    const result = await runAgent({
      history,
      bookings: await loadUpcomingBookings(),
      conversationId,
      channel: "web",
      store: { insert: insertBooking, cancel: cancelBookingById },
    });

    await addMessage(conversationId, "assistant", result.reply, result.toolCalls);
    await logUsage({ conversationId, ...result.usage, costInr: costInr(result.usage) });

    return NextResponse.json<ChatResponse>({
      ok: true,
      reply: result.reply,
      bookingRefs: result.events.filter((e) => e.type === "booking_created").map((e) => e.booking.ref),
    });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status;
    console.error("Chat error", status, err);
    if (status === 401) return fail(500, "bad_key", "The Claude API key was rejected. Check ANTHROPIC_API_KEY in Vercel.");
    if (status === 429) return fail(429, "anthropic_limit", "Claude is busy or the spend limit was reached. Try again shortly.");
    if (status === 400 && String((err as Error)?.message ?? "").toLowerCase().includes("credit")) {
      return fail(402, "no_credit", "The Claude API account is out of credit.");
    }
    return fail(500, "server_error", "Something went wrong. Please try again.");
  }
}
