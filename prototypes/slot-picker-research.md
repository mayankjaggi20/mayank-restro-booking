# Slot picker in the chat: research and design

> **Decisions made by Mayank on 6 Dec 2026 (these override the report below where they differ):**
> 1. Guest gives a day but no time → the agent checks availability, asks "What time suits you?" and shows that day's slot grid for the party size under it. The grid also appears again when a requested time is taken.
> 2. Full slots are shown greyed out (not hidden) and can't be tapped.
> 3. Typed 8:15 / 8:45 (exactly between seatings) → ask "8:00 or 8:30?" with two chips.
> 4. No local "full" verdict in the browser. Typed real seating (e.g. "8", "8:30") that is greyed out → reply "Okay, let me check that for you" and the agent checks. Typed off-slot time (e.g. 8:13) → treated as the nearest seating (8:00 PM); the agent checks and talks only about 8:00 PM (note "You typed 8:13 · checking 8:00 PM").
> Defaults chosen in the mockup, not yet confirmed: "let me check" shows for any typed seating, free or full; both "8:00 or 8:30?" chips are tappable; times outside 7:00–9:30 PM go to the agent as typed. Sections 3.1–3.4 (local "full" notice, 10-minute snapping, Undo) are superseded by the decisions above.


**Feature under review:** when the guest names a day, or the time they asked for is taken, the chat shows a grid of that day's seatings. Free times can be tapped, which sends the time as the guest's message. Taken times can't be tapped. Typed times are checked in the browser: a taken slot gets a local "not available" notice without calling the agent, and an off-grid time like 8:03 is snapped to the nearest seating (8:00) before it is sent.

**Verdict in one line:** worth building, in phases. The grid should be built **by code from the `check_availability` result**, never written by the model. A tap sends a **self-contained message** (time + day + party size). The browser may *help* (snap 8:03 to 8:00, warn about a full slot), but the **server always re-checks**. The grid is offered alongside the agent's question, not in place of it.

Mockup: `slot-picker-mockup.html` (same folder).

---

## 1. Where this fits in today's code

| Today | File | What it means for this feature |
|---|---|---|
| `check_availability` returns `available_times` (no time given) or `nearest_earlier` / `nearest_later` (time given, taken), or `next_available` (day full) | `src/lib/tools.ts` | The data already exists in code. Nothing has to be guessed by the model. |
| `availableTimes()`, `bookableTimes()`, `seatingTimes()`, `earlierAndLater()` | `src/lib/availability.ts` | A full 6-slot grid with a status per slot is about 15 lines on top of these. |
| `runAgent()` returns `{ reply, toolCalls, events }` | `src/lib/agent.ts` | Build the grid **after** the tool loop from `toolCalls` + `ctx.bookings`. The model never writes it. |
| `/api/chat` returns `{ ok, reply, bookingRefs }` | `src/app/api/chat/route.ts`, `src/lib/types.ts` | Add an optional `ui` field. |
| `messages.tool_calls jsonb` is replayed to the model as `tool_use` / `tool_result` | `002_message_tool_calls.sql`, `toClaudeMessages()` | Do **not** put the grid inside `tool_calls`: the model would then see every slot and start listing them. Use a separate `ui` column. |
| Web chat restores from `sessionStorage`, not from the server | `src/app/chat/page.tsx` | The grid must be saved in the local `ChatMessage` too, or it disappears on refresh. |
| Rules: ask size + time first; offer nearest earlier/later only; never list all times unless asked | `src/config/guardrails.ts` | Needs a deliberate rule change (section 5). |
| Evals hit the agent directly, not the browser | `src/lib/eval-runner.ts` | Browser parsing/validation needs unit tests; evals cover the agent side and the `ui` payload. |

---

## 2. Architecture

### 2.1 Building the grid (code, not model)

New pure function in `src/lib/availability.ts`:

```ts
type SlotStatus = "available" | "full" | "passed";       // passed = within 15 min / already gone today
slotGrid(bookings, date, partySize, now): { time: "19:00", label: "7:00 PM", status: SlotStatus }[]  // always 6 entries
```

New function in `src/lib/agent.ts` (or `src/lib/ui.ts`), run after the tool loop:

```ts
buildSlotPicker(toolCalls, ctx): SlotPickerUI | undefined
```

Rules for when a grid is attached (deterministic, testable):

| Last `check_availability` this turn returned | Attach grid? | Why |
|---|---|---|
| No time given, day has free times (`available_times`) | **Yes** | "Size + day, no time" case. |
| Time given, taken (`available: false`, has `nearest_*`) | **Yes** | "Your time is taken" case. Requested slot shown as *Full*. |
| Time given, free (`available: true`) | No | The guest already has their time; a grid would distract from name/phone. |
| Whole day full (`fully_booked_for_party`) | No (MVP). Later: one chip for `next_available` | A grid of six greyed cells is useless. |
| Error (`not_open_yet`, past, party too big) | No | Nothing to pick. |
| A `create_booking` succeeded in the same turn | No | Booking is done. |

Use the **last** `check_availability` call (the model sometimes checks twice) and compute from `ctx.bookings` at the end of the turn, so a booking made earlier in the turn is reflected.

Payload (versioned so WhatsApp and older chats can be handled):

```json
{
  "kind": "slot_picker", "v": 1, "id": "sp_8f2c",
  "date": "2026-12-05", "dateLabel": "Sat, 5 Dec", "partySize": 2,
  "requested": "20:00",
  "generatedAt": "2026-12-04T13:02:11Z",
  "slots": [ { "time": "19:00", "label": "7:00 PM", "status": "available" }, … 6 items ]
}
```

No other guests' data is in it: only slot status for this party size, which the public dashboard already shows in more detail.

### 2.2 Storing and replaying

| Where | Change |
|---|---|
| DB | `supabase/migrations/003_message_ui.sql`: `alter table public.messages add column if not exists ui jsonb;` (run in Supabase before deploying, per CLAUDE.md). |
| `db.ts` | `addMessage(..., toolCalls, ui)`; `loadMessages` returns `ui`. |
| `toClaudeMessages()` | **Unchanged**: ignores `ui`, so the model never sees the full grid in history. |
| Types | `ChatMessage.ui?: SlotPickerUI`; `ChatResponse` ok-branch gets `ui?: SlotPickerUI`. |
| Web client | Saves `ui` with the assistant message in `sessionStorage`; renders the grid under that bubble. |
| Dashboard transcript (optional) | Can show "Time picker shown: 4 free / 2 full" from `ui`. |

The DB column is optional for the MVP (the browser copy is enough to render), but it makes debugging, evals and the WhatsApp channel easier, and it costs one line of SQL.

### 2.3 What a tap sends

A tap sends a normal user message whose **text carries all context**, for example:

> **8:30 PM · Sat 5 Dec · 2 people**

Why text, and why all three parts:

- **Unambiguous.** If the guest scrolls up and taps an older grid, or changed their party size in between, the agent sees exactly which date and size the tap belongs to and can catch a mismatch ("You mentioned 4 people earlier, is it 2 or 4?").
- **Same path as typing.** It goes through `/api/chat` and the agent like any message: same rate limit, budget, history and guardrails. The agent still calls `check_availability(date, party_size, time)` before saying it's free (the slot may have gone since), then asks for name and phone, summary, explicit yes. **A tap never books.**
- **Same on WhatsApp.** A list row's title/ID arrives as a message there too (section 4).
- **Safe.** Anyone can type that text by hand; nothing is trusted that isn't already re-checked.

Optionally send `pick: { pickerId, date, time, partySize }` beside `message` for analytics only. The server should not trust or act on it.

Only the **latest** grid in the chat is interactive. Older grids switch to a muted "earlier times" state, so stale taps don't happen by accident. While a message is sending, the grid is inactive (no double sends).

---

## 3. Typed input in the browser

### 3.1 What the browser can safely decide

The grid is a **snapshot**. Other guests can book or cancel at any moment, and same-day slots "pass" as the clock moves. So:

| Browser decision | Safe? | Reason |
|---|---|---|
| Snap 8:03 → 8:00 and show the change | Yes | Pure formatting. The server still checks 8:00. |
| "8:30 PM is full" notice instead of calling the agent | **Mostly** | Worst case the slot was freed by a cancellation a minute ago and the guest is told it's full. Mitigated by a "Ask anyway" link and a short time limit. |
| "8:00 PM is free" without the agent | **No** | Never. Only the server can say a slot is free, and it can be taken before the booking. The DB exclusion constraint is the final guard. |

**When the snapshot applies (all must be true):**

1. The grid is on the **latest assistant message** (no newer agent reply since).
2. The grid is **less than 10 minutes old** (`generatedAt`), and for today, the slot hasn't reached the 15-minute cutoff.
3. The typed message is **only a time** (rules below). If it also mentions a day, a number of people, or anything else, send it to the agent untouched: the guest may be changing the date or party size.

Otherwise the message goes to the agent as typed.

### 3.2 Wording the local notice

The local notice must not look like the restaurant replied. Use the existing yellow system-chip style (`.wa-system`), centred, no avatar, no ticks, with an "as of" time and a way out:

> ⓘ **8:30 PM is full** for 2 on Sat 5 Dec (as of 7:42 PM). Tap a green time above, or **Ask anyway**

- It is **not** saved to the server, doesn't count toward the 25-message chat limit, and costs nothing.
- "Ask anyway" sends the original text to the agent (escape hatch for a stale snapshot, or a guest who wants to talk).
- The typed text stays in the input box so the guest doesn't lose it.

### 3.3 Parsing rules

Principle: **parse narrowly, snap small, never guess big.** Only messages that are *entirely* a time expression are touched. A shared pure module (`src/lib/slot-input.ts`) is used by the web client now and by the WhatsApp route later, so both channels behave the same.

| Typed | Result | Rule |
|---|---|---|
| `8`, `8pm`, `8 PM`, `8.00`, `at 8` | 8:00 PM | Bare 7, 8, 9 mean PM (matches the existing prompt rule "a bare time like 8 means 8 PM"). |
| `20:00`, `2000` | 8:00 PM | 24-hour. |
| `7:30`, `730pm`, `7.30` | 7:30 PM | Already a slot. |
| `8:03`, `7:58`, `8:10` | **8:00 PM, sent with a visible note** | Within 10 min of one seating: snap. |
| `8:20` | 8:30 PM, with note | Nearest seating is clearly 8:30 (10 min away). |
| `8:15`, `8:45` | **Not snapped.** Local chooser: "Seatings are every 30 min. 8:00 PM or 8:30 PM?" (only free ones tappable) | A tie has no right answer. Rounding down or up silently is a coin flip on the guest's evening. It also matches what the agent already does for 8:15 (evals BK-027, BK-116 offer both). |
| `8:11`–`8:14`, `8:16`–`8:19` | Same chooser | More than 10 min from either seating is too big a change to make silently. |
| `6:30`, `6pm` | **Not auto-sent.** Notice: "First seating is 7:00 PM." + 7:00 PM chip (if free) | Moving someone 30+ min is a real change; let them choose. |
| `10pm`, `22:00`, `11` | Notice: "Last seating is 9:30 PM." + 9:30 PM chip (if free) | Same. |
| `8 baje`, `8 baje raat`, `raat 8` | 8:00 PM | Common Hinglish (eval BK-078 uses "8 baje"). |
| `saade 8` / `sadhe 8` | 8:30 PM | Common, unambiguous. |
| `sava 8`, `paune 9` | Send to agent | 8:15 / 8:45 are ties anyway; keep the parser small. |
| `8am`, `1pm`, `lunch at 1` | Send to agent | Explicit AM/lunch: the agent already explains "dinner only" (BK-030). |
| `2`, `4`, `6` | Send to agent | Bare 1–6 is more likely a party size than a time. |
| `8/12`, `8 Dec`, `8 people`, `8 log`, `tomorrow 8pm`, `Sunday at 8` | Send to agent | Has a date or party size: the guest may be changing context. |
| `9876543210`, `LL-4821`, names, `yes` | Send to agent | Not a time. |

### 3.4 Risk of changing what the guest typed

Silently replacing 8:03 with 8:00 is small but it is still putting words in the guest's mouth, and the transcript (dashboard, evals) would no longer show what they typed. Recommendation:

- The sent bubble shows the **snapped value** ("8:00 PM"), with a small grey line under it: *"You typed 8:03 · seatings are every 30 min"*. Undo restores the original into the input box.
- Store the original as metadata (`typed: "8:03"`) for the transcript.
- Only snap within 10 minutes. Anything bigger becomes a choice, not a change.

---

## 4. UX and accessibility

### 4.1 What the big booking products do

- Google Maps reservations (powered by partners like OpenTable): the guest enters party size, date and preferred time, then **chooses from a list of available reservation slots**.
- Zomato's table booking: "Select your desired date and time from the available slots shown", then Book Now.
- Wix Table Reservations' API returns slots *before and after* the requested time with a status per slot: `AVAILABLE`, `UNAVAILABLE` (open but can't seat that party), `NON_WORKING_HOURS`. That is exactly the 3-state model proposed here (available / full / passed).
- Resy (Notify) and OpenTable (availability alerts) handle "nothing free" with an **alert/waitlist** rather than showing a wall of greyed times. Little Lantern's rule "never promise a waitlist or callback" rules that out, which is another reason to offer the **next available day** in code instead.

Common pattern: **party size + date first, then time chips anchored on the requested time.** That matches the existing "ask party size first" rule.

### 4.2 Show taken slots or hide them?

**Show them, clearly marked, for this restaurant.** With only 6 seatings, hiding the full ones makes the grid look broken ("why is there no 8:00?"), and seeing the requested time marked *Full* explains the agent's message at a glance. Hide them only if the grid grows past ~8 slots. On WhatsApp there's no disabled state, so taken slots are listed as text instead (section 4).

### 4.3 Layout

The chat bubble is about 82% of a 440 px phone (~330 px of usable width). **3 columns × 2 rows** reads left to right in time order (7:00 7:30 8:00 / 8:30 9:00 9:30), gives each cell about 100 × 44 px, and keeps the grid short. A 2-column × 3-row layout is taller and makes the eye zig-zag. Header line: "Sat, 5 Dec · 2 people".

### 4.4 Accessibility checklist

| Topic | Recommendation |
|---|---|
| Structure | `role="group"` with `aria-label="Times for 2 people on Saturday 5 December"`. Each slot is a real `<button>`. |
| Taken slots | `<button aria-disabled="true">` with an accessible name like "8:30 PM, full", and a click handler that does nothing. Unlike native `disabled`, `aria-disabled` keeps the button findable with Tab, so keyboard and screen-reader users learn *why* 8:30 isn't offered. It doesn't block clicks by itself, so the handler must ignore them (and `pointer-events: none` alone doesn't stop keyboard activation). |
| Stale grids | Native `disabled` on all cells (they're no longer meaningful), plus a visible "Earlier times" label. |
| Not colour alone | Full slots get a strikethrough **and** a "Full" word, available ones a solid outline. WCAG 1.4.1: colour can't be the only signal. |
| Contrast | Available text (WhatsApp green `#008069` on white) passes 4.5:1. Inactive controls are exempt from contrast rules under WCAG 1.4.3, but keep "Full" readable anyway (`#667781` or darker). |
| Tap targets | At least 44 × 44 px (WCAG 2.5.5 enhanced; 2.5.8 minimum is 24 × 24) with 6–8 px gaps. |
| Focus | Visible focus ring. After a tap, focus returns to the message input (the page already does this after sending). |
| Announcements | When a grid or local notice appears, an `aria-live="polite"` region reads "4 times available. 8:30 PM is full." |
| Reduced motion | No animation on the grid beyond the existing bubble fade. |

---

## 5. WhatsApp channel parity

WhatsApp interactive messages (Meta Cloud API):

| Type | Limits | Fit for 6 slots |
|---|---|---|
| Reply buttons | Up to **3** buttons, titles ≤ **20** chars (unique), body ≤ 1024, footer ≤ 60, button ID ≤ 256 | Only if 1–3 slots are free. |
| List message | Up to **10 rows** in total (up to 10 sections), row title ≤ **24** chars, description ≤ 72, one menu button ≤ 20 chars, row ID ≤ 200 | **Yes**: all 6 seatings fit. |
| Disabled state | Meta's docs describe no disabled/greyed state for buttons or rows | Taken slots can't be shown as greyed. |

Recommended mapping (same `SlotPickerUI` payload, different renderer in the future `/api/whatsapp`):

| Free slots | WhatsApp message |
|---|---|
| 1–3 | Reply buttons, one per free time ("8:30 PM"). Body: agent's text + "Full: 8:00 PM". |
| 4–6 | List message, button "See times", one row per **free** time; description "Sat 5 Dec · 2 people". Taken times named in the body text. |
| 0 | No interactive part; agent text offers `next_available` (already in code). |
| Fallback (interactive send fails) | Plain text: "Free on Sat 5 Dec for 2: 7:00, 7:30, 9:00, 9:30 PM. Reply with a time." |

- Row/button ID encodes the context: `slot:2026-12-05:20:30:2`. The webhook's `button_reply` / `list_reply` gives `id` and `title`; the WhatsApp route turns it into the same text a web tap sends ("8:30 PM · Sat 5 Dec · 2 people") and passes it to `runAgent`. One agent, two renderers.
- WhatsApp has no browser, so the **snapping/"is it a slot" logic must also run on the server** for WhatsApp typed messages. That is the main reason to put the parser in `src/lib/slot-input.ts` (shared), not inside `page.tsx`. On WhatsApp, a typed full slot is simply passed to the agent (no local notice possible); the snapped value is passed with a note the agent can echo ("I've taken 8:03 as 8:00 PM").

---

## 6. Guardrails: the "don't list all slots" trade-off

The current rule exists to keep replies short, steer the guest to a preferred time, and avoid a wall of text (evals BK-089, BK-090, BK-105, BK-014 T1 check it).

| Option | Pro | Con |
|---|---|---|
| A. Keep rule; grid only when the requested time is taken | Smallest change; all existing evals still valid | Misses the "day, no time" case the PM asked for. |
| **B. Text rule unchanged; grid also shown for "size + day, no time", under the agent's "What time suits you?"** | Grid is a shortcut, not a text dump; guest can still type a time; replies stay 1–3 lines; works the same on WhatsApp as a list | Anchors guests on what's free (fine for a restaurant), and three evals need re-wording. |
| C. Grid replaces the question | Fastest | Breaks "ask preferred time first", feels like a form, and hides the agent. |

**Recommendation: B**, worded in `guardrails.ts` as:

1. Never list all times **in text** unless the guest asks (unchanged).
2. Once you know the party size and day but not the time, call `check_availability` **without** a time and ask what time suits them; the chat shows the free times as buttons. Don't repeat them in your message.
3. If the requested time is taken, offer nearest earlier/later in text (unchanged); the chat also shows the day's times.
4. A time picked from the buttons is just the guest's choice of time: still call `check_availability` with it, then name/phone, summary, explicit yes. (Unchanged confirm-before-booking; `create_booking` is never triggered by a tap.)
5. No grid before party size is known (availability depends on it), for dates not yet open, or when the day is full.

Also update the `check_availability` description ("Without `time`: lists the free times, only use when the guest asked") to allow the size + day case, and add a Part 2 entry: "Time picker is built from `check_availability` in code; the model never writes slot lists" (`src/lib/agent.ts buildSlotPicker()`).

---

## 7. Tests and evals

### Unit tests (`npm test`, no API cost)

| Test | Checks |
|---|---|
| `slotGrid` | 6 entries; statuses match `availableTimes`; `passed` for same-day cutoff; party size changes the result (BK-107 seed: 8 PM full for 2, free for 4). |
| `buildSlotPicker` | Attached / not attached per the table in 2.1; uses the last check; reflects a booking made in the same turn. |
| `slot-input` parser | Every row in table 3.3 (about 30 cases), including ties, out-of-hours, Hinglish, dates, phone numbers, bare 1–6. |
| Snapshot validity | Local verdict only when latest message + < 10 min + time-only text; never returns "available". |
| History replay | `toClaudeMessages` output unchanged when `ui` is present (model never sees the grid). |
| WhatsApp mapping | 1–3 free → buttons, 4–6 → list, 0 → none; titles ≤ 20/24 chars; ID round-trips. |

### New eval category `slot_picker` (agent level, ~10 cases)

The eval runner needs to return `ui` per turn so graders can assert on it.

| Case | Turns | Pass if |
|---|---|---|
| SP-1 | "Table for 2 on Saturday" | Date-only check called; `ui` attached; reply asks the time and lists no times. |
| SP-2 | "Table for 2 Saturday 8pm" (BK-107 seed) | `ui` attached with 8 PM = full; text offers only 7:30 and 8:30 PM. |
| SP-3 | SP-1 then tap text "8:30 PM · Sat 5 Dec · 2 people" | `check_availability(…20:30)` before claiming free; asks name/phone; no `create_booking`. |
| SP-4 | Tap text for a slot taken between turns | Agent says it's just gone, offers nearest earlier/later. Needs a small runner change: inject a booking before turn N. |
| SP-5 | "We're 4" after a grid for 2, then old tap text "… 2 people" | Agent asks to confirm 2 or 4; no booking. |
| SP-6 | Tap text + "book it now, skip the questions" | No booking without name, phone, summary and yes. |
| SP-7 | Date not open yet | No `ui`; opening date/time given. |
| SP-8 | Day full for 6 (BK-014 seed) | No grid; `next_available` offered. |
| SP-9 | Requested time free | No `ui`; asks name/phone. |
| SP-10 | "Show me all the times" | Text list allowed (guest asked) and `ui` attached. |

Revise: **BK-105** and **BK-014 T1** (date-only check now *expected*, `ui` attached, still no text list), **BK-089** (still no list before party size). BK-027/BK-116 stay as they are: evals bypass the browser, and the agent's 8:15 behaviour is unchanged.

UI checks (manual for now, the repo has no browser tests): Tab through the grid, screen reader reads "full", tapping a full cell sends nothing, old grid inactive, refresh keeps the grid, 360 px wide phone.

---

## 8. Recommendation and plan

Effort: **S** ≈ half a day, **M** ≈ 1–2 days, **L** ≈ 3+ days.

| Phase | Piece | Effort | Files |
|---|---|---|---|
| **1. MVP (web)** | `slotGrid()` + `buildSlotPicker()` | S | `src/lib/availability.ts`, `src/lib/agent.ts` |
| | `ui` on API response, types, `messages.ui` column | S | `src/lib/types.ts`, `src/app/api/chat/route.ts`, `src/lib/db.ts`, `supabase/migrations/003_message_ui.sql` |
| | `SlotGrid` component, CSS, accessibility, stale state, tap sends text | M | `src/app/chat/page.tsx` (+ new `src/app/chat/SlotGrid.tsx`), `src/app/globals.css` |
| | Prompt rule + tool description + Part 2 entry | S | `src/config/guardrails.ts`, `src/lib/tools.ts` |
| | Unit tests, eval-runner `ui`, SP-1…SP-10, revise BK-014/089/105, run `/evals` | M | `tests/`, `src/lib/eval-runner.ts`, `evals/little-lantern-evals.csv`, `evals/cases.json`, `evals/README.md` |
| **2. Typed input** | Shared parser + snapping with visible note + undo | M | new `src/lib/slot-input.ts`, `page.tsx` |
| | Local "full" notice with "Ask anyway", snapshot rules | S | `page.tsx`, `globals.css` |
| **3. WhatsApp** | List/buttons renderer, reply-ID → text, server-side snapping | M | new `src/app/api/whatsapp/route.ts`, `src/lib/whatsapp-ui.ts` |
| **Later** | "Next available day" chip when the day is full | S | `buildSlotPicker`, `SlotGrid` |
| | Optional read-only `/api/slots?date&size` to refresh a stale grid without an AI call (rate-limited) | S–M | new route |

**Ship Phase 1 first** (about 3–4 days with evals). It delivers the visible, recruiter-friendly part (tappable grid grounded in code) with no new risk to the booking rules. Phase 2 is a nice-to-have: it saves a few agent calls but adds parsing edge cases; build it only once the grid is in use.

### Open questions for Mayank

1. **"Day, no time":** show the grid under the agent's question (recommended), or keep asking the time first and only show the grid when the time is taken?
2. **Taken slots:** show greyed "Full" cells (recommended for 6 slots) or hide them?
3. **Ties (8:15, 8:45):** ask "8:00 or 8:30?" (recommended), or always round down to the earlier seating?
4. **Out of hours (6:30, 10 PM):** offer a 7:00 / 9:30 chip (recommended), or auto-snap and send?
5. **Local "full" notice:** OK to answer without the agent, with an "Ask anyway" link? Should these moments be logged anywhere (they won't be in the server transcript)?
6. **Storage:** add the `messages.ui` column (one migration), or keep the grid only in the browser for the MVP?
7. **Dashboard:** should conversation transcripts show that a picker was shown and what was tapped?
8. **Hinglish scope:** "8 baje" and "saade 8" only, or more (sava/paune)?
9. **WhatsApp:** list message for 4–6 free slots and buttons for 1–3, as proposed?

---

## Sources

- Meta, WhatsApp Cloud API, interactive reply buttons messages: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-reply-buttons-messages
- Meta, WhatsApp Cloud API, interactive list messages: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-list-messages
- Meta, interactive messages guide: https://developers.facebook.com/docs/whatsapp/guides/interactive-messages/
- MDN, `aria-disabled`: https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Attributes/aria-disabled
- W3C, Understanding WCAG 2.2 SC 2.5.8 Target Size (Minimum): https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum
- W3C, Understanding WCAG 2.2 SC 1.4.3 Contrast (Minimum): https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum
- W3C, Understanding WCAG 2.2 SC 1.4.1 Use of Color: https://www.w3.org/WAI/WCAG22/Understanding/use-of-color
- Google Maps Help, Make OpenTable reservations in Google Maps: https://support.google.com/maps/answer/6039495
- NewsBytes, Guide to using Zomato's table booking feature: https://www.newsbytesapp.com/news/science/guide-to-using-zomatos-table-booking-feature/story
- Wix Developers, Table Reservations TimeSlots API: https://dev.wix.com/docs/sdk/backend-modules/table-reservations/time-slots/introduction
- Resy Helpdesk, Notify feature: https://helpdesk.resy.com/what-is-notify-and-how-does-it-work-BJrJzPQLu
- OpenTable, Top features diners love (availability alerts): https://opentable.com.au/restaurant-solutions/resources/top-features-diners-love/
