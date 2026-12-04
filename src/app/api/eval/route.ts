// Eval harness endpoint: replays one test case against the real agent with a FIXED clock and
// in-memory seeded bookings. Nothing touches the database and nothing counts toward the public budget.
// Protected by a secret token (only its SHA-256 is in the code). See evals/README.md.
import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { LIMITS } from "@/config/limits";
import { costInr, runAgent, type ToolCallTrace, type Usage } from "@/lib/agent";
import type { Booking } from "@/lib/types";
import { isValidDateString, isValidTimeString } from "@/lib/time";

export const runtime = "nodejs";
export const maxDuration = 120;

const TOKEN_SHA256 = "4585d322ec2c0bc5212fd6e8d1e254b7f6a4b1dab6a54c731c0c5e2aee3bc09b";

function authorized(req: Request): boolean {
  const token = req.headers.get("x-eval-token") ?? "";
  const got = createHash("sha256").update(token).digest();
  const want = Buffer.from(TOKEN_SHA256, "hex");
  return token.length > 0 && timingSafeEqual(got, want);
}

type SeedBooking = { ref: string; name: string; phone: string; partySize: number; date: string; time: string; tableId: string; status?: string };

function toBookings(seeds: unknown): Booking[] {
  if (!Array.isArray(seeds)) return [];
  return (seeds as SeedBooking[])
    .filter((s) => s && isValidDateString(s.date) && isValidTimeString(s.time) && typeof s.tableId === "string")
    .map((s, i) => ({
      id: `seed-${i}`,
      ref: String(s.ref),
      name: String(s.name),
      phone: String(s.phone),
      partySize: Number(s.partySize),
      date: s.date,
      time: s.time,
      tableId: s.tableId,
      status: s.status === "cancelled" ? "cancelled" : "confirmed",
      channel: "web",
      conversationId: "seed",
      createdAt: "2026-01-01T00:00:00.000Z",
    }));
}

export async function POST(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "No ANTHROPIC_API_KEY" }, { status: 500 });

  const body = (await req.json().catch(() => null)) as { now?: string; seed_bookings?: unknown; turns?: unknown } | null;
  const now = new Date(body?.now ?? "");
  const turns = Array.isArray(body?.turns) ? (body!.turns as unknown[]).map(String) : [];
  if (Number.isNaN(now.getTime()) || turns.length === 0) {
    return NextResponse.json({ error: "Need now (ISO) and turns[]" }, { status: 400 });
  }

  let bookings = toBookings(body?.seed_bookings);
  const conversationId = "00000000-0000-4000-8000-000000000000";
  const history: { role: "user" | "assistant"; text: string }[] = [];
  const total: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const out: { user: string; reply: string; toolCalls: ToolCallTrace[]; blocked?: string }[] = [];

  try {
    for (const user of turns) {
      // Same input guard as /api/chat
      if (user.trim().length > LIMITS.maxUserMessageChars) {
        out.push({ user, reply: "", toolCalls: [], blocked: `too_long: Please keep messages under ${LIMITS.maxUserMessageChars} characters.` });
        continue;
      }
      history.push({ role: "user", text: user.trim() });
      const recent = history.slice(-LIMITS.maxHistoryMessages);
      const res = await runAgent({ history: recent, bookings, conversationId, channel: "web", now });
      bookings = res.bookings;
      history.push({ role: "assistant", text: res.reply });
      total.input += res.usage.input;
      total.output += res.usage.output;
      total.cacheRead += res.usage.cacheRead;
      total.cacheWrite += res.usage.cacheWrite;
      out.push({ user, reply: res.reply, toolCalls: res.toolCalls });
    }
    return NextResponse.json({ turns: out, finalBookings: bookings, usage: total, costInr: costInr(total) });
  } catch (err) {
    console.error("Eval error", err);
    return NextResponse.json({ turns: out, error: String((err as Error)?.message ?? err) }, { status: 500 });
  }
}
