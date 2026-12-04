// Spend + abuse guards.
// Budget: exact, from the usage_log table (every Claude call is logged with its cost in INR).
// Rate limit: per visitor IP, in server memory (best effort on serverless; the budget is the real cap).
import "server-only";
import { LIMITS } from "@/config/limits";
import { RESTAURANT } from "@/config/restaurant";
import { spendSince } from "./db";
import { todayLocal, weekStart } from "./time";

/** Midnight at the restaurant on `date`, as a real instant (handles the timezone offset). */
function localMidnight(date: string): Date {
  const probe = new Date(`${date}T12:00:00Z`);
  const offset =
    new Intl.DateTimeFormat("en-US", { timeZone: RESTAURANT.timezone, timeZoneName: "longOffset" })
      .formatToParts(probe)
      .find((p) => p.type === "timeZoneName")
      ?.value.replace("GMT", "") || "+00:00";
  return new Date(`${date}T00:00:00${offset === "" ? "+00:00" : offset}`);
}

export async function budgetStatus(now = new Date()) {
  const today = todayLocal(now);
  const [dayInr, weekInr] = await Promise.all([spendSince(localMidnight(today)), spendSince(localMidnight(weekStart(today)))]);
  return {
    dayInr,
    weekInr,
    dailyBudgetInr: LIMITS.dailyBudgetInr,
    weeklyBudgetInr: LIMITS.weeklyBudgetInr,
    blocked: dayInr >= LIMITS.dailyBudgetInr || weekInr >= LIMITS.weeklyBudgetInr,
  };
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
