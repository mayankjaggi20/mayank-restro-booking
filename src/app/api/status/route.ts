import { NextResponse } from "next/server";
import { budgetStatus } from "@/lib/guards";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Lets the UI know whether an access code is needed and whether the key is configured.
export function GET() {
  const b = budgetStatus();
  return NextResponse.json({
    accessCodeRequired: Boolean(process.env.DEMO_ACCESS_CODE?.trim()),
    keyConfigured: Boolean(process.env.ANTHROPIC_API_KEY),
    budgetBlocked: b.blocked,
  });
}
