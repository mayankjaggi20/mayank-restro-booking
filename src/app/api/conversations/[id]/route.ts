import { NextResponse } from "next/server";
import { dbConfigured, loadMessages } from "@/lib/db";
import { maskText } from "@/lib/privacy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Transcript for the dashboard (phone numbers masked).
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  if (!dbConfigured()) return NextResponse.json({ error: "Database not configured" }, { status: 500 });
  try {
    // Text only: tool calls stay server-side (they contain unmasked phone numbers)
    const messages = (await loadMessages(id, 100)).map((m) => ({ id: m.id, role: m.role, at: m.at, text: maskText(m.text) }));
    return NextResponse.json({ messages }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("Transcript error", err);
    return NextResponse.json({ error: "Couldn't load the conversation." }, { status: 500 });
  }
}
