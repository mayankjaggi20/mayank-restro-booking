# 🏮 Little Lantern: AI table booking demo

A WhatsApp-style AI booking assistant for a 5-table, dinner-only restaurant.
Guests chat; the assistant (Claude Haiku 5.5 with tool use) checks live availability, takes the booking,
and it shows up instantly on the restaurant dashboard.

| Page | What it is |
|---|---|
| `/` | Landing page |
| `/chat` | Guest chat, styled like WhatsApp |
| `/dashboard` | Restaurant side: floor plan by time, bookings list, conversation transcripts |
| `/api/chat` | The agent endpoint (server-side; your API key never reaches the browser) |

## How it works

```
Guest chat ──► /api/chat ──► Claude Haiku 5.5
                  │  ▲            │ tool calls: check_availability, create_booking,
                  │  └────────────┘             find_bookings, cancel_booking
                  ▼
        bookings + chats (Phase 1: browser localStorage → Phase 2: Supabase)
                  ▼
          Restaurant dashboard (updates live)
```

- Claude never guesses availability: it must call `check_availability`, and `create_booking` re-validates on the server.
- Tables are assigned smallest-fit (a couple gets a 2-seater before a 4-seater).
- `src/lib/agent.ts` is channel-agnostic, so WhatsApp (Phase 3) reuses the same brain.

**Phase 1 limitation:** data lives in the browser, so the chat and dashboard must be open in the **same browser**
(different tabs are fine). Phase 2 moves storage to Supabase.

## Deploy (no local setup needed)

1. Put this code in a GitHub repo named `mayank-restro-booking`.
2. In Vercel: **Add New → Project → Import** the repo. Framework is detected as Next.js; keep the defaults.
3. Before clicking Deploy, open **Environment Variables** and add:

   | Name | Value | Required |
   |---|---|---|
   | `ANTHROPIC_API_KEY` | your `sk-ant-...` key | ✅ |
   | `DAILY_BUDGET_INR` | `20` | optional (default 20) |
   | `WEEKLY_BUDGET_INR` | `100` | optional (default 100) |
   | `DEMO_ACCESS_CODE` | any word, e.g. `lantern2026` | optional: if set, visitors need it to chat |

   Do **not** prefix the key with `NEXT_PUBLIC_`; that would expose it to browsers.
4. Deploy. Every push to `main` redeploys automatically. If you change an env var later, redeploy
   (Deployments → ⋯ → Redeploy) for it to take effect.

## Keeping API costs down

| Guard | Where | Default |
|---|---|---|
| Hard monthly cap | Anthropic Console → Settings → Limits | set this yourself (e.g. $5) |
| Daily / weekly budget (INR) | env vars above | ₹20 / ₹100 |
| Model | `src/config/limits.ts` | `claude-haiku-5-5` (cheapest Claude model) |
| Max reply length | `src/config/limits.ts` | 400 tokens |
| History sent to Claude | `src/config/limits.ts` | last 20 messages |
| Messages per chat / chars per message | `src/config/limits.ts` | 25 / 500 |
| Per-visitor rate limit | `src/config/limits.ts` | 20 messages / 10 min |
| Off-topic requests | system prompt | politely refused |

A typical booking conversation costs roughly ₹0.2–0.5 on Haiku 5.5.
In Phase 1 the daily/weekly counters live in server memory (best effort: a cold start resets them),
so the Console monthly cap is the real backstop. Phase 2 makes them exact using the database.

## Changing the restaurant

Everything is in `src/config/restaurant.ts`: name, tables and seats, first/last seating, slot length,
booking duration (90 min), booking window (14 days), address, menu highlights and policies.

## Roadmap

- [x] **Phase 1:** web chat + agent + dashboard (browser storage)
- [ ] **Phase 2:** Supabase (shared bookings across devices, exact budgets, restaurant login)
- [ ] **Phase 3:** WhatsApp Cloud API webhook using the same agent
- [ ] **Phase 4:** real WhatsApp business number

## Tech

Next.js 16 (App Router, TypeScript) · Anthropic TypeScript SDK · Vercel
