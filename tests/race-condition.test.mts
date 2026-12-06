// Two guests grab the same table at once: the database rejects the second insert and the agent
// retries the next free table. Run: npm test
import { executeTool, type ToolContext, type BookingStore } from "@/lib/tools";
import type { Booking } from "@/lib/types";
const now = new Date("2026-12-04T07:30:00Z");
// Fake DB: T1 was just taken by someone else (not in our snapshot), so the first insert conflicts.
const saved: Booking[] = [];
let calls = 0;
const store: BookingStore = {
  insert: async (b) => { calls++; if (b.tableId === "T1") return { ok: false, reason: "conflict" }; saved.push(b); return { ok: true, booking: b }; },
  cancel: async (id) => { const b = saved.find(x => x.id === id); if (!b || b.status === "cancelled") return null; b.status = "cancelled"; return b; },
};
const ctx: ToolContext = { bookings: [], conversationId: "c1", channel: "web", now, events: [], store, guestPhone: "9999900002" };
const r: any = await executeTool("create_booking", { name: "Race Guest", phone: "9999900002", party_size: 2, date: "2026-12-05", time: "20:00" }, ctx);
console.log(JSON.stringify(r), "insert calls:", calls);
const ok1 = r.success && r.booking.table.startsWith("Table 2") && calls === 2 && saved.length === 1;
ctx.lastAssistantText = `Booking *${r.booking.ref}*: shall I cancel it?`; // guest was asked to confirm
const c: any = await executeTool("cancel_booking", { ref: r.booking.ref, phone: "9999900002" }, ctx);
const ok2 = c.success && saved[0].status === "cancelled";
console.log(ok1 && ok2 ? "RACE + CANCEL PASSED" : "FAILED");
