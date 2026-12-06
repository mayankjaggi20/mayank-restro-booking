// The shared "brain". Channel-agnostic: the web chat uses it now, WhatsApp will reuse it in Phase 3.
import Anthropic from "@anthropic-ai/sdk";
import { LIMITS } from "@/config/limits";
import { PROMPT_RULES, renderSection } from "@/config/guardrails";
import { MAX_PARTY_SIZE, RESTAURANT } from "@/config/restaurant";
import { checkDate } from "./availability";
import { executeTool, TOOLS, type BookingStore, type ToolContext } from "./tools";
import type { AgentEvent, Booking, Channel } from "./types";
import { addDays, formatTime, todayLocal, weekdayName, nowMinutesLocal, fromMinutes } from "./time";

const STATIC_PROMPT = [
  `You are the booking assistant for ${RESTAURANT.name} ${RESTAURANT.emoji}, a small restaurant. Guests chat with you in a WhatsApp-style chat.`,
  renderSection(PROMPT_RULES.scope, RESTAURANT.name),
  `## Restaurant facts (do not invent others)
- Dinner only. Seatings every ${RESTAURANT.slotMinutes} minutes from ${formatTime(RESTAURANT.firstSeating)} to ${formatTime(RESTAURANT.lastSeating)} (last seating). Open every day.
- ${RESTAURANT.tables.length} tables; the largest seats ${MAX_PARTY_SIZE}. Each booking has the table for ${RESTAURANT.bookingDurationMinutes} minutes.
- Booking window: bookings for a date open ${RESTAURANT.bookingWindowDays} days before, at ${formatTime(RESTAURANT.bookingOpensAt)} (e.g. for a Tuesday, from the previous Tuesday ${formatTime(RESTAURANT.bookingOpensAt)}).
- Address: ${RESTAURANT.info.address}
- Phone: ${RESTAURANT.info.phone}
- Menu: ${RESTAURANT.info.menu}
- Policies: ${RESTAURANT.info.policies.join(" ")}`,
  ...PROMPT_RULES.sections.map((sec) => renderSection(sec, RESTAURANT.name)),
].join("\n\n");

/** Exported for tests: the static part of the system prompt. */
export const STATIC_PROMPT_FOR_TESTS = STATIC_PROMPT;

function dynamicContext(now: Date): string {
  const today = todayLocal(now);
  // Two weeks, so relative dates resolve even beyond the window; each date says if it's open yet.
  const calendar = Array.from({ length: 15 }, (_, i) => {
    const d = addDays(today, i);
    const label = i === 0 ? " (today)" : i === 1 ? " (tomorrow)" : "";
    const check = checkDate(d, now);
    const status = check.ok ? "open for booking" : check.code === "not_open_yet" ? `opens ${check.opens_on} at ${check.opens_at}` : "closed";
    return `${weekdayName(d)} ${d}${label}: ${status}`;
  }).join("\n");
  return `## Right now
Current time at the restaurant: ${formatTime(fromMinutes(nowMinutesLocal(now)))}, ${weekdayName(today)} ${today}.

## Calendar (next two weeks)
${calendar}`;
}

/** The first phone number (10+ digits) the guest typed in this chat: their identity for lookups/cancels. */
export function guestPhoneFromHistory(history: HistoryItem[]): string | undefined {
  for (const m of history) {
    if (m.role !== "user") continue;
    for (const match of m.text.match(/\+?\d[\d\s-]{8,}\d/g) ?? []) {
      if (match.replace(/\D/g, "").length >= 10) return match.trim();
    }
  }
  return undefined;
}

export type HistoryItem = { role: "user" | "assistant"; text: string; toolCalls?: ToolCallTrace[] };

const MAX_TOOL_OUTPUT_CHARS = 1500;

/**
 * Turns stored history into Claude messages. An assistant turn that used tools is replayed as
 * tool_use → tool_result → final text, so on the next turn the model can see it really did check.
 */
export function toClaudeMessages(history: HistoryItem[]): Anthropic.MessageParam[] {
  const out: Anthropic.MessageParam[] = [];
  history.forEach((m, i) => {
    if (m.role === "assistant" && m.toolCalls?.length) {
      const ids = m.toolCalls.map((_, j) => `hist_${i}_${j}`);
      out.push({
        role: "assistant",
        content: m.toolCalls.map((tc, j) => ({ type: "tool_use" as const, id: ids[j], name: tc.name, input: tc.input ?? {} })),
      });
      out.push({
        role: "user",
        content: m.toolCalls.map((tc, j) => ({
          type: "tool_result" as const,
          tool_use_id: ids[j],
          content: JSON.stringify(tc.output ?? null).slice(0, MAX_TOOL_OUTPUT_CHARS),
        })),
      });
      out.push({ role: "assistant", content: m.text || "(no reply)" });
    } else {
      out.push({ role: m.role, content: m.text || "(empty)" });
    }
  });
  return out;
}

export type AgentInput = {
  /** Prior turns. Assistant turns may carry the tool calls made that turn, so the model remembers what it checked. */
  history: HistoryItem[];
  bookings: Booking[];
  conversationId: string;
  channel: Channel;
  store?: BookingStore;
  /** The guest's own phone if known from the channel (e.g. WhatsApp sender). Otherwise taken from the chat. */
  guestPhone?: string;
  now?: Date;
};

export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };

export type ToolCallTrace = { name: string; input: Record<string, unknown>; output: unknown };

export type AgentResult = {
  reply: string;
  bookings: Booking[];
  events: AgentEvent[];
  usage: Usage;
  /** Every tool call the model made this turn, in order (used by evals and debugging). */
  toolCalls: ToolCallTrace[];
};

let client: Anthropic | null = null;
function getClient() {
  if (!client) client = new Anthropic(); // reads ANTHROPIC_API_KEY from the environment
  return client;
}

export async function runAgent(input: AgentInput): Promise<AgentResult> {
  const now = input.now ?? new Date();
  const ctx: ToolContext = {
    bookings: input.bookings.map((b) => ({ ...b })),
    conversationId: input.conversationId,
    channel: input.channel,
    now,
    events: [],
    store: input.store,
    guestPhone: input.guestPhone ?? guestPhoneFromHistory(input.history),
    lastAssistantText: [...input.history].reverse().find((m) => m.role === "assistant")?.text,
  };

  const messages: Anthropic.MessageParam[] = toClaudeMessages(input.history);
  let emptyRetries = 0;
  const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const toolCalls: ToolCallTrace[] = [];

  const system: Anthropic.TextBlockParam[] = [
    { type: "text", text: STATIC_PROMPT, cache_control: { type: "ephemeral" } },
    { type: "text", text: dynamicContext(now) },
  ];

  const call = async (forceText: boolean) => {
    const res = await getClient().messages.create({
      model: LIMITS.model,
      max_tokens: LIMITS.maxOutputTokens,
      system,
      tools: TOOLS,
      ...(forceText ? { tool_choice: { type: "none" as const } } : {}),
      messages,
    });
    usage.input += res.usage.input_tokens ?? 0;
    usage.output += res.usage.output_tokens ?? 0;
    usage.cacheRead += res.usage.cache_read_input_tokens ?? 0;
    usage.cacheWrite += res.usage.cache_creation_input_tokens ?? 0;
    return res;
  };
  const textOf = (res: Anthropic.Message) =>
    res.content
      .filter((c): c is Anthropic.TextBlock => c.type === "text")
      .map((c) => c.text)
      .join("\n")
      .trim();
  const done = (reply: string): AgentResult => ({ reply, bookings: ctx.bookings, events: ctx.events, usage, toolCalls });

  for (let round = 0; round < LIMITS.maxToolRounds; round++) {
    const res = await call(false);
    const toolUses = res.content.filter((c): c is Anthropic.ToolUseBlock => c.type === "tool_use");

    if (res.stop_reason !== "tool_use" || toolUses.length === 0) {
      const text = textOf(res);
      if (text) return done(text);
      if (emptyRetries < 1) {
        emptyRetries++; // the model occasionally returns no text: ask once more
        continue;
      }
      break;
    }

    messages.push({ role: "assistant", content: res.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const tu of toolUses) {
      // Sequential on purpose: a booking made by one tool call must be visible to the next.
      const toolInput = (tu.input ?? {}) as Record<string, unknown>;
      const out = await executeTool(tu.name, toolInput, ctx);
      toolCalls.push({ name: tu.name, input: toolInput, output: out });
      results.push({ type: "tool_result", tool_use_id: tu.id, content: JSON.stringify(out) });
    }
    messages.push({ role: "user", content: results });
  }

  // Out of tool rounds (or still empty): one final call that must answer in text.
  const final = textOf(await call(true));
  return done(final || "Sorry, something went wrong on my side. Could you send that again?");
}

export function costInr(u: Usage): number {
  const p = LIMITS.usdPerMTok;
  const usd = (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite) / 1_000_000;
  return usd * LIMITS.usdToInr;
}
