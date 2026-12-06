// The agent must remember its earlier tool calls: stored history is replayed as tool_use → tool_result → text.
// Checks the replayed messages are valid for the Claude API (roles alternate, every tool_result matches a tool_use).
import { toClaudeMessages, type HistoryItem } from "@/lib/agent";

const history: HistoryItem[] = [
  { role: "user", text: "Table for 2 tomorrow at 8?" },
  {
    role: "assistant",
    text: "Good news, 8:00 PM is free. Name and phone?",
    toolCalls: [{ name: "check_availability", input: { date: "2026-12-05", party_size: 2, time: "20:00" }, output: { available: true } }],
  },
  { role: "user", text: "Ananya, 9876512345" },
  { role: "assistant", text: "Shall I confirm?" }, // a turn with no tools
  { role: "user", text: "yes" },
];

const msgs = toClaudeMessages(history);
let fails = 0;
const expect = (ok: boolean, msg: string) => { console.log(ok ? "  ✅" : "  ❌", msg); if (!ok) fails++; };

expect(msgs.length === 7, `7 messages after replay (got ${msgs.length})`);
expect(msgs.every((m, i) => i === 0 || m.role !== msgs[i - 1].role), "roles strictly alternate");
expect(msgs[0].role === "user" && msgs[msgs.length - 1].role === "user", "starts and ends with the guest");
const use = msgs[1].content as { type: string; id: string; name: string }[];
const res = msgs[2].content as { type: string; tool_use_id: string; content: string }[];
expect(use[0].type === "tool_use" && use[0].name === "check_availability", "turn 1 tool call replayed as tool_use");
expect(res[0].type === "tool_result" && res[0].tool_use_id === use[0].id && res[0].content.includes('"available":true'), "tool_result matches and carries the output");
expect(msgs[3].role === "assistant" && msgs[3].content === "Good news, 8:00 PM is free. Name and phone?", "original reply follows the tool result");

console.log(fails ? `\n${fails} FAILED` : "\nHISTORY REPLAY PASSED");
process.exit(fails ? 1 : 0);
