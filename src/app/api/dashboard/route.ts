import { NextResponse } from "next/server";
import { dbConfigured, loadBookingsForDate, recentConversations } from "@/lib/db";
import { maskPhone, maskText } from "@/lib/privacy";
import { isValidDateString, todayLocal } from "@/lib/time";
import type { DashboardData } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!dbConfigured()) return NextResponse.json({ error: "Database not configured" }, { status: 500 });
  const param = new URL(req.url).searchParams.get("date");
  const date = isValidDateString(param) ? param : todayLocal();

  try {
    const [bookings, conversations] = await Promise.all([loadBookingsForDate(date), recentConversations(30)]);
    const data: DashboardData = {
      date,
      bookings: bookings.map((b) => ({ ...b, phone: maskPhone(b.phone) })),
      conversations: conversations.map((c) => ({
        ...c,
        lastMessage: c.lastMessage ? { ...c.lastMessage, text: maskText(c.lastMessage.text) } : null,
      })),
    };
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("Dashboard error", err);
    return NextResponse.json({ error: "Couldn't load the dashboard." }, { status: 500 });
  }
}
