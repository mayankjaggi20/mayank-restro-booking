# 🏮 Little Lantern: AI table booking demo

A WhatsApp-style AI booking assistant for a 5-table, dinner-only restaurant.
Guests chat; the assistant (Claude Haiku 5.5 with tool use) checks live availability, takes the booking,
and it shows up instantly on the restaurant dashboard.

| Page | What it is |
|---|---|
| `/` | Landing page |
| `/chat` | Guest chat, styled like WhatsApp |
| `/dashboard` | Restaurant side: floor plan by time, bookings list, conversation transcripts |
| `/about` | About this project: what it does, how it works, product decisions |
| `/api/chat` | The agent endpoint (server-side; your API key never reaches the browser) |
| `/api/dashboard` | Bookings + conversations for the dashboard (phone numbers masked) |

## How it works

```
Guest chat ──► /api/chat ──► Claude Haiku 5.5
                  │  ▲            │ tool calls: check_availability, create_booking,
                  │  └────────────┘             find_bookings, cancel_booking
                  ▼
        Supabase Postgres: bookings · conversations · messages · usage_log
                  ▼
          Restaurant dashboard (refreshes every 4 s)
```

- Claude never guesses availability: it must call `check_availability`, and `create_booking` re-validates on the server.
- Tables are assigned smallest-fit (a couple gets a 2-seater before a 4-seater).
- **Double-booking is impossible at the database level**: a Postgres exclusion constraint on
  `(table_id, time range)` rejects overlapping confirmed bookings, even if two guests confirm at the same instant.
  The agent then retries the next free table automatically.
- `src/lib/agent.ts` is channel-agnostic, so WhatsApp (Phase 3) reuses the same brain.
- The server keeps the conversation history; the browser only sends the newest message.
- Row-level security is on for every table with no public policies, so only the server (secret key) can read or write.

## Deploy (no local setup needed)

0. Create a Supabase project and run `supabase/migrations/001_init.sql` in its SQL Editor.
1. Put this code in a GitHub repo named `mayank-restro-booking`.
2. In Vercel: **Add New → Project → Import** the repo. Framework is detected as Next.js; keep the defaults.
3. Before clicking Deploy, open **Environment Variables** and add:

   | Name | Value | Required |
   |---|---|---|
   | `ANTHROPIC_API_KEY` | your `sk-ant-...` key | ✅ |
   | `SUPABASE_URL` | `https://<project-ref>.supabase.co` | ✅ |
   | `SUPABASE_SECRET_KEY` | Supabase → Project Settings → API Keys → secret key (`sb_secret_...`) | ✅ |
   | `DAILY_BUDGET_INR` | `20` | optional (default 20) |
   | `WEEKLY_BUDGET_INR` | `100` | optional (default 100) |

   Do **not** prefix the key with `NEXT_PUBLIC_`; that would expose it to browsers.
4. Deploy. Every push to `main` redeploys automatically. If you change an env var later, redeploy
   (Deployments → ⋯ → Redeploy) for it to take effect.

## Keeping API costs down

| Guard | Where | Default |
|---|---|---|
| Hard monthly cap | Anthropic Console → Settings → Limits | set this yourself (e.g. $5) |
| Daily / weekly budget (INR, exact) | env vars above | ₹20 / ₹100 |
| Model | `src/config/limits.ts` | `claude-haiku-5-5` (cheapest Claude model) |
| Max reply length | `src/config/limits.ts` | 400 tokens |
| History sent to Claude | `src/config/limits.ts` | last 20 messages |
| Messages per chat / chars per message | `src/config/limits.ts` | 25 / 500 |
| Per-visitor rate limit | `src/config/limits.ts` | 20 messages / 10 min |
| Off-topic requests | system prompt | politely refused |

A typical booking conversation costs roughly ₹0.2–0.5 on Haiku 5.5. Every Claude call is logged to
`usage_log` with its cost in INR, and the chat stops answering once the day's or week's total reaches the budget.

## Changing the restaurant

Everything is in `src/config/restaurant.ts`: name, tables and seats, first/last seating, slot length,
booking duration (90 min), booking window (opens 7 days before at 9:00 AM), address and policies.

## Roadmap

- [x] **Phase 1:** web chat + agent + dashboard
- [x] **Phase 2:** Supabase (shared bookings across devices, exact budgets, DB-level double-booking protection)
- [ ] **Phase 3:** WhatsApp Cloud API webhook using the same agent
- [ ] **Phase 4:** real WhatsApp business number

## Tech

Next.js 16 (App Router, TypeScript) · Anthropic TypeScript SDK · Supabase (Postgres) · Vercel
