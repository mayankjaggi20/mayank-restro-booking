// Spend and abuse guards. The Anthropic Console monthly spend limit is the hard backstop;
// these keep day-to-day usage small.

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const LIMITS = {
  model: "claude-haiku-5-5",

  // Per reply / per chat
  maxOutputTokens: 500,
  maxHistoryMessages: 20, // only the last N messages are sent to Claude
  maxUserMessageChars: 500,
  maxUserMessagesPerChat: 25,
  maxToolRounds: 5,

  // Per visitor IP (best effort on serverless)
  rateLimit: { requests: 20, windowSeconds: 600 },

  // Budget in INR (best effort until the database arrives in Phase 2)
  dailyBudgetInr: num(process.env.DAILY_BUDGET_INR, 20),
  weeklyBudgetInr: num(process.env.WEEKLY_BUDGET_INR, 100),

  // Pricing for cost tracking: Claude Haiku 5.5, USD per million tokens (prompts ≤100K tokens)
  usdPerMTok: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  usdToInr: 95,
};
