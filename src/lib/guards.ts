// Spend + abuse guards.
//
// Phase 1 (no database): counters live in server memory. Vercel reuses warm instances, so this
// catches most abuse, but a cold start resets the counters. The Anthropic Console monthly spend
// limit is the hard cap. Phase 2 moves these counters into Supabase so they're exact.
import { LIMITS } from "@/config/limits";
import { todayLocal, weekStart } from "./time";

type Spend = { day: string; dayInr: number; week: string; weekInr: number };
const spend: Spend = { day: "", dayInr: 0, week: "", weekInr: 0 };

function roll(now: Date) {
  const day = todayLocal(now);
  const week = weekStart(day);
  if (spend.day !== day) {
    spend.day = day;
    spend.dayInr = 0;
  }
  if (spend.week !== week) {
    spend.week = week;
    spend.weekInr = 0;
  }
}

export function budgetStatus(now = new Date()) {
  roll(now);
  return {
    dayInr: spend.dayInr,
    weekInr: spend.weekInr,
    dailyBudgetInr: LIMITS.dailyBudgetInr,
    weeklyBudgetInr: LIMITS.weeklyBudgetInr,
    blocked: spend.dayInr >= LIMITS.dailyBudgetInr || spend.weekInr >= LIMITS.weeklyBudgetInr,
  };
}

export function recordSpend(inr: number, now = new Date()) {
  roll(now);
  spend.dayInr += inr;
  spend.weekInr += inr;
}

const hits = new Map<string, number[]>();

export function rateLimited(ip: string, now = Date.now()): boolean {
  const windowMs = LIMITS.rateLimit.windowSeconds * 1000;
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= LIMITS.rateLimit.requests) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear(); // keep memory bounded
  return false;
}
