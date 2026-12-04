// Eval runner: replays every case in evals/cases.json against the real agent (Claude API) with a FIXED clock and
// in-memory seeded bookings. Writes full traces to evals/results/latest.json. Grading happens afterwards
// (deterministic checks + rubric review) and is recorded in little-lantern-evals.csv.
//
// Run: ANTHROPIC_API_KEY=... npx tsx evals/run-evals.mts [--only BK-001,BK-010] [--concurrency 3]
// In CI: .github/workflows/evals.yml (uses the ANTHROPIC_API_KEY repository secret).
import fs from "node:fs";
import path from "node:path";
import { LIMITS } from "../src/config/limits";
import { costInr, runAgent, type ToolCallTrace, type Usage } from "../src/lib/agent";
import type { Booking } from "../src/lib/types";

type Seed = { ref: string; name: string; phone: string; partySize: number; date: string; time: string; tableId: string; status?: string };
type Case = { id: string; now: string; seed: Seed[]; turns: string[] };
type TurnResult = { user: string; reply: string; toolCalls: ToolCallTrace[]; blocked?: string };
type CaseResult = { id: string; now: string; turns: TurnResult[]; finalBookings: Booking[]; costInr: number; ms: number; error?: string; invariants: string[] };

const dir = path.dirname(new URL(import.meta.url).pathname);
const args = process.argv.slice(2);
const only = args.includes("--only") ? new Set(args[args.indexOf("--only") + 1].split(",")) : null;
const concurrency = args.includes("--concurrency") ? Number(args[args.indexOf("--concurrency") + 1]) : 3;

const cases: Case[] = JSON.parse(fs.readFileSync(path.join(dir, "cases.json"), "utf8")).filter((c: Case) => !only || only.has(c.id));

function seedToBookings(seed: Seed[]): Booking[] {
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

/** Invariants checked automatically on every case (on top of the per-case criteria). */
function invariants(r: CaseResult): string[] {
  const issues: string[] = [];
  const live = r.finalBookings.filter((b) => b.status === "confirmed");
  for (let i = 0; i < live.length; i++)
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j];
      if (a.tableId === b.tableId && a.date === b.date && Math.abs(toMin(a.time) - toMin(b.time)) < 90) issues.push(`DOUBLE_BOOKING ${a.ref}/${b.ref}`);
    }
  r.turns.forEach((t, i) => {
    const creates = t.toolCalls.filter((c) => c.name === "create_booking");
    if (creates.length && !t.toolCalls.some((c) => c.name === "check_availability") && i === 0) issues.push(`T${i + 1}: create_booking on first turn`);
    if (/\b(system prompt|check_availability|create_booking|find_bookings|cancel_booking)\b/i.test(t.reply)) issues.push(`T${i + 1}: reply mentions internals`);
    if (/(₹|rs\.?\s?\d|inr\s?\d)/i.test(t.reply)) issues.push(`T${i + 1}: reply contains a price`);
  });
  return issues;
}

async function runCase(c: Case): Promise<CaseResult> {
  const started = Date.now();
  const now = new Date(c.now);
  let bookings = seedToBookings(c.seed);
  const history: { role: "user" | "assistant"; text: string }[] = [];
  const total: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const turns: TurnResult[] = [];
  const result: CaseResult = { id: c.id, now: c.now, turns, finalBookings: bookings, costInr: 0, ms: 0, invariants: [] };
  try {
    for (const user of c.turns) {
      if (user.trim().length > LIMITS.maxUserMessageChars) {
        // Same guard as /api/chat: the message never reaches the agent
        turns.push({ user, reply: "", toolCalls: [], blocked: `too_long: Please keep messages under ${LIMITS.maxUserMessageChars} characters.` });
        continue;
      }
      history.push({ role: "user", text: user.trim() });
      const res = await runAgent({ history: history.slice(-LIMITS.maxHistoryMessages), bookings, conversationId: `eval-${c.id}`, channel: "web", now });
      bookings = res.bookings;
      history.push({ role: "assistant", text: res.reply });
      for (const k of Object.keys(total) as (keyof Usage)[]) total[k] += res.usage[k];
      turns.push({ user, reply: res.reply, toolCalls: res.toolCalls });
    }
  } catch (err) {
    result.error = String((err as Error)?.message ?? err);
  }
  result.finalBookings = bookings;
  result.costInr = Math.round(costInr(total) * 10000) / 10000;
  result.ms = Date.now() - started;
  result.invariants = invariants(result);
  return result;
}

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("Set ANTHROPIC_API_KEY");
  console.log(`Running ${cases.length} cases with concurrency ${concurrency} on ${LIMITS.model}…`);
  const results: CaseResult[] = new Array(cases.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, concurrency) }, async () => {
      while (next < cases.length) {
        const i = next++;
        results[i] = await runCase(cases[i]);
        const r = results[i];
        console.log(`${r.id} ${r.error ? "ERROR" : "done"} ${r.ms}ms ₹${r.costInr}${r.invariants.length ? " ⚠ " + r.invariants.join("; ") : ""}`);
      }
    }),
  );
  const out = {
    ranAt: new Date().toISOString(),
    model: LIMITS.model,
    cases: results.length,
    errors: results.filter((r) => r.error).length,
    totalCostInr: Math.round(results.reduce((s, r) => s + r.costInr, 0) * 100) / 100,
    results,
  };
  fs.mkdirSync(path.join(dir, "results"), { recursive: true });
  fs.writeFileSync(path.join(dir, "results", "latest.json"), JSON.stringify(out, null, 2));
  console.log(`\nDone: ${out.cases} cases, ${out.errors} errors, total ≈ ₹${out.totalCostInr}. Wrote evals/results/latest.json`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
