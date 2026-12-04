import { NextResponse } from "next/server";
import { cancelBookingById, dbConfigured } from "@/lib/db";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Restaurant-side cancel from the dashboard.
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  if (!dbConfigured()) return NextResponse.json({ error: "Database not configured" }, { status: 500 });
  try {
    const booking = await cancelBookingById(id);
    if (!booking) return NextResponse.json({ error: "Booking not found or already cancelled." }, { status: 404 });
    return NextResponse.json({ ok: true, ref: booking.ref });
  } catch (err) {
    console.error("Cancel error", err);
    return NextResponse.json({ error: "Couldn't cancel the booking." }, { status: 500 });
  }
}
