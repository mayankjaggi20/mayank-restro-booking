import { NextResponse } from "next/server";
import { dbConfigured } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Lets the UI show a setup message if something isn't configured yet.
export function GET() {
  return NextResponse.json({
    keyConfigured: Boolean(process.env.ANTHROPIC_API_KEY),
    dbConfigured: dbConfigured(),
  });
}
