import { NextResponse } from "next/server";
import { dbConfigured } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Which kind of Supabase key is configured: never returns the key itself. */
function keyKind(k: string | undefined): string {
  if (!k) return "missing";
  const v = k.trim();
  if (v !== k) return "has-whitespace";
  if (v.startsWith("sb_secret_")) return "secret";
  if (v.startsWith("sb_publishable_")) return "publishable (wrong: needs sb_secret_)";
  if (v.startsWith("eyJ")) return "legacy JWT";
  if (v.includes("•") || v.includes("*")) return "masked text (copied the hidden display, not the key)";
  return "unrecognised";
}

// Lets the UI show a setup message if something isn't configured yet.
export function GET() {
  return NextResponse.json({
    keyConfigured: Boolean(process.env.ANTHROPIC_API_KEY),
    dbConfigured: dbConfigured(),
    supabaseKeyKind: keyKind(process.env.SUPABASE_SECRET_KEY),
    supabaseKeyLength: process.env.SUPABASE_SECRET_KEY?.length ?? 0,
    evalsEnabled: Boolean(process.env.EVAL_PASSWORD),
  });
}
