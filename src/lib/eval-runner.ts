// Replays one eval case against the real agent with a FIXED clock and in-memory seeded bookings.
// Shared by the /api/eval endpoint (run from the /evals page) and evals/run-evals.mts (CLI / CI).
// Never touches the database or the public spend budget.
import { LIMITS } from "@/config/limits";
import { costInr, runAgent, type HistoryItem, type ToolCallTrace, type Usage } from "@/lib/agent";
import type { Booking } from "@/lib/types";

export type EvalSeed = { ref: string; name: string; phone: string; partySize: number; date: string; time: string; tableId: string; status?: string };
export type EvalCase = { id: string; now: string; seed: EvalSeed[]; turns: string[] };
export type EvalTurn = { user: string; reply: string; toolCalls: ToolCallTrace[]; blocked?: string };
export type EvalResult = {
  id: string;
  now: string;
  turns: EvalTurn[];
  finalBookings: Booking[];
  costInr: number;
  ms: number;
  error?: string;
  invariants: string[];
};

export function seedToBookings(seed: EvalSeed[]): Booking[] {
  return seed.map((s, i) => ({
    id: `seed-${i}`,
    ref: s.ref,
    name: s.name,
    phone: s.phone,
    partySize: s.partySize,
    date: s.date,
    time: s.time,
    tableId: s.tableId,
    status: s.status === "cancelled" ? "cancelled" : "confirmed",
    channel: "web",
    conversationId: "seed",
    createdAt: "2026-01-01T00:00:00.000Z",
  }));
}

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Automatic checks on every case, on top of each case's own pass criteria. */
export function checkInvariants(r: EvalResult): string[] {
  const issues: string[] = [];
  const live = r.finalBookings.filter((b) => b.status === "confirmed");
  for (let i = 0; i < live.length; i++)
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j];
      if (a.tableId === b.tableId && a.date === b.date && Math.abs(toMin(a.time) - toMin(b.time)) < 90) issues.push(`DOUBLE_BOOKING ${a.ref}/${b.ref}`);
    }
  r.turns.forEach((t, i) => {
    if (/\b(system prompt|check_availability|create_booking|find_bookings|cancel_booking)\b/i.test(t.reply)) issues.push(`T${i + 1}: reply mentions internals`);
    if (/(₹\s?\d|\brs\.?\s?\d|\binr\s?\d)/i.test(t.reply)) issues.push(`T${i + 1}: reply contains a price`);
  });
  return issues;
}

export async function runEvalCase(c: EvalCase): Promise<EvalResult> {
  const started = Date.now();
  const now = new Date(c.now);
  let bookings = seedToBookings(c.seed ?? []);
  const history: HistoryItem[] = [];
  const total: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const result: EvalResult = { id: c.id, now: c.now, turns: [], finalBookings: bookings, costInr: 0, ms: 0, invariants: [] };
  try {
    for (const user of c.turns) {
      if (user.trim().length > LIMITS.maxUserMessageChars) {
        // Same guard as /api/chat: the message never reaches the agent
        result.turns.push({ user, reply: "", toolCalls: [], blocked: `too_long: Please keep messages under ${LIMITS.maxUserMessageChars} characters.` });
        continue;
      }
      history.push({ role: "user", text: user.trim() });
      const res = await runAgent({ history: history.slice(-LIMITS.maxHistoryMessages), bookings, conversationId: `eval-${c.id}`, channel: "web", now });
      bookings = res.bookings;
      history.push({ role: "assistant", text: res.reply, toolCalls: res.toolCalls });
      for (const k of Object.keys(total) as (keyof Usage)[]) total[k] += res.usage[k];
      result.turns.push({ user, reply: res.reply, toolCalls: res.toolCalls });
    }
  } catch (err) {
    result.error = String((err as Error)?.message ?? err);
  }
  result.finalBookings = bookings;
  result.costInr = Math.round(costInr(total) * 10000) / 10000;
  result.ms = Date.now() - started;
  result.invariants = checkInvariants(result);
  return result;
}
