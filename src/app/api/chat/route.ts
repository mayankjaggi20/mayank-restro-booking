import { NextResponse } from "next/server";
import { LIMITS } from "@/config/limits";
import { costInr, runAgent } from "@/lib/agent";
import { budgetStatus, rateLimited, recordSpend } from "@/lib/guards";
import type { Booking, ChatRequest, ChatResponse } from "@/lib/types";
import { isValidDateString, isValidTimeString } from "@/lib/time";

export const runtime = "nodejs";
export const maxDuration = 30;

const fail = (status: number, code: string, error: string) =>
  NextResponse.json<ChatResponse>({ ok: false, code, error }, { status });

function cleanBookings(raw: unknown): Booking[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 300)
    .filter(
      (b): b is Booking =>
        b &&
        typeof b === "object" &&
        typeof b.id === "string" &&
        typeof b.ref === "string" &&
        typeof b.tableId === "string" &&
        isValidDateString(b.date) &&
        isValidTimeString(b.time) &&
        Number.isInteger(b.partySize) &&
        (b.status === "confirmed" || b.status === "cancelled"),
    );
}

export async function POST(req: Request) {
  let body: ChatRequest;
  try {
    body = await req.json();
  } catch {
    return fail(400, "bad_request", "Invalid request.");
  }

  // 1. Optional access code
  const requiredCode = process.env.DEMO_ACCESS_CODE?.trim();
  if (requiredCode && body.accessCode?.trim() !== requiredCode) {
    return fail(401, "access_code", "Please enter the demo access code.");
  }

  // 2. Validate the conversation
  const history = Array.isArray(body.messages)
    ? body.messages
        .filter((m) => (m?.role === "user" || m?.role === "assistant") && typeof m.text === "string" && m.text.trim())
        .map((m) => ({ role: m.role, text: m.text.slice(0, 2000) }))
    : [];
  const last = history[history.length - 1];
  if (!last || last.role !== "user") return fail(400, "bad_request", "Send a message to start.");
  if (last.text.length > LIMITS.maxUserMessageChars) {
    return fail(400, "too_long", `Please keep messages under ${LIMITS.maxUserMessageChars} characters.`);
  }
  if (history.filter((m) => m.role === "user").length > LIMITS.maxUserMessagesPerChat) {
    return fail(429, "chat_limit", "This chat has reached its message limit. Start a new chat to continue.");
  }

  // 3. Rate limit + budget
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (rateLimited(ip)) return fail(429, "rate_limit", "You're sending messages quickly. Please wait a few minutes.");
  if (budgetStatus().blocked) {
    return fail(429, "budget", "The demo has hit its usage limit for now. Please try again later.");
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    return fail(500, "no_key", "Server is missing ANTHROPIC_API_KEY. Add it in Vercel → Settings → Environment Variables.");
  }

  // 4. Only send recent history to Claude (must start with a user turn)
  let recent = history.slice(-LIMITS.maxHistoryMessages);
  while (recent.length && recent[0].role !== "user") recent = recent.slice(1);

  try {
    const result = await runAgent({
      history: recent,
      bookings: cleanBookings(body.bookings),
      conversationId: String(body.conversationId || "unknown").slice(0, 64),
      channel: "web",
    });
    const cost = costInr(result.usage);
    recordSpend(cost);
    return NextResponse.json<ChatResponse>({
      ok: true,
      reply: result.reply,
      bookings: result.bookings,
      events: result.events,
      costInr: Math.round(cost * 10000) / 10000,
    });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status;
    console.error("Agent error", status, err);
    if (status === 401) return fail(500, "bad_key", "The Claude API key was rejected. Check ANTHROPIC_API_KEY in Vercel.");
    if (status === 429) return fail(429, "anthropic_limit", "Claude is busy or the spend limit was reached. Try again shortly.");
    if (status === 400 && String((err as Error)?.message ?? "").toLowerCase().includes("credit")) {
      return fail(402, "no_credit", "The Claude API account is out of credit.");
    }
    return fail(500, "agent_error", "Something went wrong talking to the assistant. Please try again.");
  }
}
