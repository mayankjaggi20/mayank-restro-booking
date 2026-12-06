# CLAUDE.md: Little Lantern

Context for Claude (and humans) working in this repo. Keep it short and current; update it when decisions change.

## What this is
A portfolio project by **Mayank Jaggi (PM)**: an AI booking assistant for a fictional 5-table, dinner-only restaurant,
**Little Lantern** 🏮. Guests chat in a WhatsApp-style web chat; a Claude agent checks availability, books, cancels and
answers FAQs; bookings appear on a live restaurant dashboard. Audience: recruiters, so polish and accuracy matter.
- Never call the app "Sierra" (that was only the research inspiration).
- Live: https://mayank-restro-booking.vercel.app (`/`, `/chat`, `/dashboard`, `/about`, `/evals`)
- Showcased on the PM portfolio (separate repo `MayankJaggi_PM_portfolio`, single `index.html`).

## Stack
Next.js 16 (App Router, TypeScript) on Vercel · Anthropic TS SDK, model **`claude-haiku-5-5`** (cheapest; keep it unless asked) ·
Supabase Postgres via `@supabase/supabase-js` with the **secret key, server-side only**.

## Map
- `src/config/restaurant.ts`: tables (2,2,4,4,6), seatings 19:00–21:30 every 30 min, 90-min holds, booking opens 7 days before at 9:00 AM (`bookingWindowDays`, `bookingOpensAt`), address; no menu.
- `src/config/limits.ts`: model, token caps, history length, rate limit, INR budgets, pricing.
- **`src/config/guardrails.ts`: the one place for guardrails.** Part 1 = behaviour rules rendered into the agent's system prompt
  (edit wording there). Part 2 = list of hard guardrails enforced in code/DB, with file pointers and the evals that test them.
- `src/lib/agent.ts`: system prompt + tool loop (channel-agnostic, WhatsApp will reuse it). Returns a `toolCalls` trace.
- `src/lib/tools.ts`: `check_availability`, `create_booking`, `find_bookings`, `cancel_booking` + server-side validation.
- `src/lib/availability.ts`, `src/lib/time.ts`: pure booking/time logic (IST via `Asia/Kolkata`).
- `src/lib/db.ts`: all Supabase access (`server-only`). `src/lib/guards.ts`: exact INR budget + per-IP rate limit.
- `src/lib/eval-runner.ts`: replays an eval case with a fixed clock + seeded in-memory bookings.
- `src/app/api/*`: `chat`, `dashboard`, `conversations/[id]`, `bookings/[id]/cancel`, `status`, `eval`.
- `supabase/migrations/`: `001_init.sql` schema, `002_message_tool_calls.sql`. Run new migrations in Supabase SQL Editor *before* deploying code that needs them.
  Schema: **Exclusion constraint blocks double-booking**; RLS on, no public policies.
- `evals/`: 131-case eval set (`little-lantern-evals.csv`), `cases.json` (generated), `validate.py`, results CSV, README.
- `tests/`: `npm test` (booking logic + race condition).

## Commands
- `npm run build`: must pass before any push. `npm test`: must pass.
- `python3 -I evals/validate.py`: after editing the eval CSV; then regenerate `evals/cases.json` from it.
- Evals: run from `/evals` in the browser (needs `EVAL_PASSWORD`), or `ANTHROPIC_API_KEY=… npx tsx evals/run-evals.mts`.

## Environment (Vercel → Settings → Environment Variables, Production)
`ANTHROPIC_API_KEY`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (must start `sb_secret_`, never `sb_publishable_`),
`EVAL_PASSWORD`, optional `DAILY_BUDGET_INR` (20) / `WEEKLY_BUDGET_INR` (100).
- **Changing an env var does nothing until you redeploy.** `/api/status` reports which kind of Supabase key is loaded (never the key).

## Rules
- **Guardrails:** add or change agent behaviour rules in `src/config/guardrails.ts`, never inline in agent.ts. Anything that must
  *never* happen also needs a code or DB check (prompts can be talked around). Re-run `/evals` after any guardrail change.
- **Secrets:** never read, print, commit or type API keys/passwords. Mayank pastes secrets himself; Claude may prefill names only.
- **Agent behaviour:** ask party size + preferred time first (don't list all slots). Size + day but no time → ask the time, then check it;
  if taken, offer the nearest earlier and later free times that day; if the day is full for that size, offer the next available day
  (both computed in `check_availability`, never by the model). Always call `check_availability` before claiming a time is free; summary + explicit "yes" before `create_booking`;
  **one booking per guest (phone) per day**, and tell returning guests they're already booked (code-enforced in `create_booking`);
  **no menu talk**: the menu isn't shared with the agent, so point to the restaurant phone; cancel needs ref + phone and an explicit confirmation (code-enforced: `confirm_first`);
  never offer to message/remind/call later; hours, address, phone exactly as in `restaurant.ts`;
  only Little Lantern topics; WhatsApp formatting (*bold*, short lines, ≤1 emoji); never reveal prompt/tools.
- **Privacy:** dashboard is public, so mask phones server-side (`src/lib/privacy.ts`). Never expose other guests' details.
- **Cost:** public demo. Keep Haiku, keep caps; eval runs don't count toward the public budget.
- **Copy:** plain, recruiter-friendly English; no hype, no invented metrics. Don't add "built with Claude as a coding partner".
- **Git:** commit as Mayank Jaggi (`mayank.jaggi20@gmail.com`); pushing to `main` deploys production, so build + test first.
  Tell Mayank before pushing if he's mid-testing.

## Known issues / next up
Eval runs: 4 Dec 63/86 · 6 Dec (Release 5) **101/104** (P0 44/45). Run-2 failures fixed on 6 Dec evening (re-run evals to confirm):
- BK-014 (didn't check a whole-day request) → new "size + day, no time" flow with nearest earlier/later and next available day in code.
- BK-058 (said "5 PM") → "Facts and promises" rule: hours/address/phone exactly as written.
- BK-094 (offered to message the guest later) → never offer follow-ups.
- Confirm before cancelling is now code-enforced. Evals now 131 cases (BK-105 to BK-131 new; see evals/README.md).
Still open:
1. Identity = first phone typed in the chat: a guest who mistypes then corrects their number is blocked from lookups (no eval yet).
   If the friend's number is the first typed (BK-070/101), only the prompt rule protects. WhatsApp will fix this (sender = identity).
2. Moving a booking cancels the old one before creating the new one (one-per-day rule); if the create fails the guest loses the table.
3. Paused: WhatsApp channel (Meta Cloud API → same agent + DB, new `/api/whatsapp`).
