// Runs ONE eval case (fixed clock, in-memory seeded bookings) for the /evals page.
// Disabled unless EVAL_PASSWORD is set in Vercel; requires that password in the x-eval-password header.
import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runEvalCase, type EvalCase } from "@/lib/eval-runner";

export const runtime = "nodejs";
export const maxDuration = 120;

const sha = (s: string) => createHash("sha256").update(s).digest();

function authorized(req: Request): boolean {
  const expected = process.env.EVAL_PASSWORD;
  const given = req.headers.get("x-eval-password") ?? "";
  if (!expected || !given) return false;
  return timingSafeEqual(sha(given), sha(expected));
}

export async function POST(req: Request) {
  if (!process.env.EVAL_PASSWORD) return NextResponse.json({ error: "Evals are disabled (EVAL_PASSWORD not set)." }, { status: 404 });
  if (!authorized(req)) return NextResponse.json({ error: "Wrong eval password." }, { status: 401 });
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "ANTHROPIC_API_KEY not set." }, { status: 500 });

  const c = (await req.json().catch(() => null)) as EvalCase | null;
  if (!c || typeof c.id !== "string" || !Array.isArray(c.turns) || !c.turns.length || Number.isNaN(Date.parse(c.now))) {
    return NextResponse.json({ error: "Body must be one case: {id, now, seed, turns}." }, { status: 400 });
  }
  if (c.turns.length > 8) return NextResponse.json({ error: "Too many turns." }, { status: 400 });

  const result = await runEvalCase({ id: c.id, now: c.now, seed: Array.isArray(c.seed) ? c.seed : [], turns: c.turns.map(String) });
  return NextResponse.json(result);
}
