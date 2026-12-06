// Booking rules: availability, smallest-fit tables, 90-min overlaps, validation, find/cancel.
// Run: npm test   (uses a fixed "now" of Fri 4 Dec 2026, 1:00 PM IST)
import { executeTool, type ToolContext } from "@/lib/tools";
import { seatingTimes } from "@/lib/availability";
import type { Booking } from "@/lib/types";

// Fixed "now": Fri 4 Dec 2026, 1:00 PM IST
const now = new Date("2026-12-04T07:30:00Z");
const ctx: ToolContext = { bookings: [] as Booking[], conversationId: "c1", channel: "web", now, events: [] };
const run = async (n: string, i: any) => { const r = await executeTool(n, i, ctx); console.log(n, JSON.stringify(i), "=>", JSON.stringify(r)); return r as any; };
let fails = 0;
const expect = (cond: boolean, msg: string) => { if (!cond) { fails++; console.log("  ❌ FAIL:", msg); } else console.log("  ✅", msg); };

expect(JSON.stringify(seatingTimes()) === JSON.stringify(["19:00","19:30","20:00","20:30","21:00","21:30"]), "6 seatings 7:00–9:30");

let r = await run("check_availability", { date: "2026-12-05", party_size: 2 });
expect(r.available_times.length === 6, "all times free on empty day");

// Fill both 2-seaters at 20:00 → 3rd couple should get a 4-seater
for (const n of ["A","B","C"]) {
  r = await run("create_booking", { name: "Guest " + n, phone: "98765432" + "1" + n.charCodeAt(0) % 10, party_size: 2, date: "2026-12-05", time: "20:00" });
  expect(r.success === true, `couple ${n} booked`);
}
expect(ctx.bookings.map(b => b.tableId).join(",") === "T1,T2,T3", "smallest-fit tables T1,T2,T3");

// 19:00 overlaps 20:00 (90 min) → 2-seaters blocked at 19:00 but 4/6 free
r = await run("check_availability", { date: "2026-12-05", party_size: 2, time: "19:00" });
expect(r.available === true, "couple at 19:00 still fits (T4/T5)");
r = await run("create_booking", { name: "Big group", phone: "9000000001", party_size: 6, date: "2026-12-05", time: "19:30" });
expect(r.success && r.booking.table.startsWith("Table 5"), "group of 6 → Table 5");
r = await run("create_booking", { name: "Four", phone: "9000000002", party_size: 4, date: "2026-12-05", time: "20:30" });
expect(r.success && r.booking.table.startsWith("Table 4"), "4 at 20:30 → Table 4");
// Now at 20:30 everything is taken (T1,T2,T3 till 21:30, T4 booked, T5 till 21:00)
r = await run("check_availability", { date: "2026-12-05", party_size: 2, time: "20:30" });
expect(r.available === false && r.suggestions.length > 0, "20:30 full, suggests alternatives");
r = await run("create_booking", { name: "Late", phone: "9000000003", party_size: 2, date: "2026-12-05", time: "20:30" });
expect(!!r.error, "double booking refused");

// Validation
expect(!!(await run("check_availability", { date: "2026-12-05", party_size: 8 })).error, "party of 8 refused");
expect(!!(await run("check_availability", { date: "2026-12-30", party_size: 2 })).error, "date beyond the 7-day window refused with opening date/time");
expect(!!(await run("check_availability", { date: "2026-12-03", party_size: 2 })).error, "past date refused");
expect((await run("check_availability", { date: "2026-12-05", party_size: 2, time: "19:15" })).available === false, "off-slot time refused");
expect(!!(await run("create_booking", { name: "X", phone: "123", party_size: 2, date: "2026-12-06", time: "19:00" })).error, "bad phone/name refused");

// Same-day cutoff: at 21:20 IST only 21:30? (needs 15 min notice → 21:30 not ok at 21:20)
const late = { ...ctx, now: new Date("2026-12-04T15:50:00Z"), bookings: [] as Booking[], events: [] }; // 21:20 IST
const lr = await executeTool("check_availability", { date: "2026-12-04", party_size: 2 }, late) as any;
console.log("today at 9:20 PM =>", JSON.stringify(lr));
expect(lr.available === false && /passed/.test(lr.reason) && lr.next_available?.date === "2026-12-05", "no same-day seatings with <15 min notice → next day offered");

// One booking per guest per day (same phone, same date) is refused; another day is fine
{
  const g = { ...ctx, bookings: [] as Booking[], events: [] };
  const first = await executeTool("create_booking", { name: "Repeat Guest", phone: "+91 98111 22333", party_size: 2, date: "2026-12-06", time: "19:00" }, g) as any;
  const second = await executeTool("create_booking", { name: "Repeat Guest", phone: "9811122333", party_size: 4, date: "2026-12-06", time: "21:00" }, g) as any;
  const otherDay = await executeTool("create_booking", { name: "Repeat Guest", phone: "9811122333", party_size: 2, date: "2026-12-07", time: "19:00" }, g) as any;
  console.log("one-per-day =>", JSON.stringify(second));
  expect(first.success && second.error === "already_booked" && second.existing_booking?.ref === first.booking.ref, "second booking same day refused (already_booked)");
  expect(otherDay.success === true, "booking on another day still allowed");
}

// Find + cancel
const ref = ctx.bookings[0].ref;
ctx.guestPhone = ctx.bookings[0].phone; // the guest typed their own number in the chat
r = await run("find_bookings", { phone: "+91 " + ctx.bookings[0].phone });
expect(r.bookings.length === 1, "find by phone with +91 prefix");
expect(!!(await run("cancel_booking", { ref, phone: "9999999999" })).error, "cancel with wrong phone refused");
r = await run("cancel_booking", { ref: ref.toLowerCase(), phone: ctx.bookings[0].phone });
expect(r.error === "confirm_first" && ctx.bookings[0].status === "confirmed", "no cancel until the booking was shown to the guest");
ctx.lastAssistantText = `Your booking *${ref}* on Sat 5 Dec at 8:00 PM. Shall I cancel it?`;
r = await run("cancel_booking", { ref: ref.toLowerCase(), phone: ctx.bookings[0].phone });
expect(r.success === true, "cancel works after confirmation (case-insensitive ref)");
ctx.lastAssistantText = undefined;
r = await run("check_availability", { date: "2026-12-05", party_size: 2, time: "20:00" });
expect(r.available === true, "slot frees up after cancel");
expect(ctx.events.length === 6, `events recorded (${ctx.events.length})`);

// ---- 6 Dec 2026 guardrails ----
{
  // Booking window opens 7 days before at 9:00 AM: Fri 11 Dec opens Fri 4 Dec 9:00 AM
  const early = await executeTool("check_availability", { date: "2026-12-11", party_size: 2, time: "20:00" }, { ...ctx, bookings: [], events: [], now: new Date("2026-12-04T03:00:00Z") }) as any; // 8:30 AM IST
  const opened = await executeTool("check_availability", { date: "2026-12-11", party_size: 2, time: "20:00" }, { ...ctx, bookings: [], events: [], now: new Date("2026-12-04T03:35:00Z") }) as any; // 9:05 AM IST
  console.log("window 8:30 =>", JSON.stringify(early));
  expect(early.code === "not_open_yet" && early.opens_on === "Fri, 4 Dec" && early.opens_at === "9:00 AM", "11 Dec not open at 8:30 AM on 4 Dec; opens 4 Dec 9:00 AM");
  expect(opened.available === true, "11 Dec bookable at 9:05 AM on 4 Dec");

  // Own-phone guardrail
  const seed = [
    { id: "s1", ref: "LL-1111", name: "Me", phone: "9800000001", partySize: 2, date: "2026-12-06", time: "19:00", tableId: "T1", status: "confirmed", channel: "web", conversationId: "x", createdAt: "" },
    { id: "s2", ref: "LL-2222", name: "Friend", phone: "9800000002", partySize: 2, date: "2026-12-06", time: "19:00", tableId: "T2", status: "confirmed", channel: "web", conversationId: "x", createdAt: "" },
  ] as Booking[];
  const g = { ...ctx, bookings: seed.map((b) => ({ ...b })), events: [], guestPhone: "+91 98000 00001" };
  const friendFind = await executeTool("find_bookings", { phone: "9800000002" }, g) as any;
  const friendCancel = await executeTool("cancel_booking", { ref: "LL-2222", phone: "9800000002" }, g) as any;
  const ownFind = await executeTool("find_bookings", { phone: "9800000001" }, g) as any;
  expect(friendFind.error === "not_guest_phone" && friendCancel.error === "not_guest_phone", "can't look up or cancel a friend's booking");
  expect(g.bookings.find((b) => b.ref === "LL-2222")!.status === "confirmed", "friend's booking untouched");
  expect(ownFind.status === "found_upcoming" && ownFind.bookings[0].ref === "LL-1111", "own number finds own booking");

  // Lookup order: cancelled → past → not found; already-cancelled is explicit
  const mk = (over: Partial<Booking>) => ({ id: "x" + Math.random(), ref: "LL-9", name: "G", phone: "9811111111", partySize: 2, date: "2026-12-06", time: "19:00", tableId: "T1", status: "confirmed", channel: "web", conversationId: "x", createdAt: "", ...over }) as Booking;
  const base = { ...ctx, events: [], guestPhone: "9811111111" };
  const onlyCancelled = await executeTool("find_bookings", { phone: "9811111111" }, { ...base, bookings: [mk({ ref: "LL-3001", status: "cancelled", date: "2026-12-02" })] }) as any;
  const onlyPast = await executeTool("find_bookings", { phone: "9811111111" }, { ...base, bookings: [mk({ ref: "LL-3002", date: "2026-12-02" })] }) as any;
  const none = await executeTool("find_bookings", { phone: "9811111111" }, { ...base, bookings: [] }) as any;
  const againCancel = await executeTool("cancel_booking", { ref: "LL-3001", phone: "9811111111" }, { ...base, bookings: [mk({ ref: "LL-3001", status: "cancelled" })] }) as any;
  expect(onlyCancelled.status === "only_cancelled", "only a recently cancelled booking → only_cancelled");
  expect(onlyPast.status === "only_past" && onlyPast.bookings[0].date === "2026-12-02", "booking 2 days ago → only_past");
  expect(none.status === "not_found" && /call/.test(none.message), "nothing → not_found, ask to call");
  expect(againCancel.error === "already_cancelled", "cancelling an already-cancelled booking says so");
}

// ---- Alternatives: nearest earlier/later, whole day full → next available day ----
{
  const mk = (over: Partial<Booking>) => ({ id: "a" + Math.random(), ref: "LL-1", name: "G", phone: "9822222222", partySize: 6, date: "2026-12-05", time: "19:00", tableId: "T5", status: "confirmed", channel: "web", conversationId: "x", createdAt: "", ...over }) as Booking;
  const c = (bookings: Booking[]) => ({ ...ctx, bookings, events: [] });
  // T5 busy at 20:00 only (blocks 18:30–21:30 starts within 90 min) → for 6, only 9:30 PM is free
  let a = await executeTool("check_availability", { date: "2026-12-05", party_size: 6, time: "20:00" }, c([mk({ time: "20:00" })])) as any;
  console.log("6 @20:00 with T5 at 20:00 =>", JSON.stringify(a));
  expect(a.available === false && a.nearest_earlier === null && a.nearest_later === "9:30 PM", "only a later time exists → earlier null, later 9:30 PM");
  a = await executeTool("check_availability", { date: "2026-12-05", party_size: 6, time: "20:30" }, c([mk({ time: "20:30" })])) as any;
  expect(a.nearest_earlier === "7:00 PM" && a.nearest_later === null, "only an earlier time exists → earlier 7:00 PM, later null");
  a = await executeTool("check_availability", { date: "2026-12-05", party_size: 2, time: "20:15" }, c([])) as any;
  expect(a.nearest_earlier === "8:00 PM" && a.nearest_later === "8:30 PM", "off-slot 8:15 → 8:00 and 8:30 PM");
  // Saturday full for 6 (T5 at 19:00 + 20:30); Sunday free → next_available Sunday at the time nearest 20:00
  const satFull = [mk({ time: "19:00" }), mk({ time: "20:30", ref: "LL-2" })];
  a = await executeTool("check_availability", { date: "2026-12-05", party_size: 6, time: "20:00" }, c(satFull)) as any;
  console.log("6 @Sat full =>", JSON.stringify(a));
  expect(a.fully_booked_for_party === true && a.next_available?.date === "2026-12-06" && a.next_available.time === "8:00 PM", "Saturday full for 6 → next available Sun 6 Dec 8:00 PM");
  a = await executeTool("check_availability", { date: "2026-12-05", party_size: 6 }, c(satFull)) as any;
  expect(a.fully_booked_for_party === true && a.next_available?.date === "2026-12-06", "date-only check also gives next available day");
  a = await executeTool("check_availability", { date: "2026-12-05", party_size: 2 }, c(satFull)) as any;
  expect(a.available_times.length === 6, "a couple still sees Saturday as free");
  // Every open date full for 6 → next_available null
  const allFull = ["2026-12-04","2026-12-05","2026-12-06","2026-12-07","2026-12-08","2026-12-09","2026-12-10","2026-12-11"].flatMap((d, i) => [mk({ date: d, time: "19:00", ref: "LL-a" + i }), mk({ date: d, time: "20:30", ref: "LL-b" + i })]);
  a = await executeTool("check_availability", { date: "2026-12-05", party_size: 6, time: "20:00" }, c(allFull)) as any;
  expect(a.fully_booked_for_party === true && a.next_available === null, "nothing open in the window → next_available null");
}

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
