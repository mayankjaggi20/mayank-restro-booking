-- Little Lantern: Phase 2 schema
-- Run once in Supabase → SQL Editor. Safe to re-run (drops nothing, creates if missing).

create extension if not exists btree_gist;

-- Chats (web now, WhatsApp in Phase 3)
create table if not exists public.conversations (
  id uuid primary key,
  channel text not null default 'web' check (channel in ('web', 'whatsapp')),
  customer_phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);
create index if not exists messages_conversation_idx on public.messages (conversation_id, created_at);

-- Bookings. The exclusion constraint makes double-booking a table impossible at the database
-- level, even if two guests confirm the same slot at the same moment.
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  guest_name text not null,
  phone text not null,
  party_size int not null check (party_size between 1 and 20),
  booking_date date not null,
  start_time time not null,
  table_id text not null,
  notes text,
  status text not null default 'confirmed' check (status in ('confirmed', 'cancelled')),
  channel text not null default 'web' check (channel in ('web', 'whatsapp')),
  conversation_id uuid references public.conversations(id) on delete set null,
  created_at timestamptz not null default now(),
  -- Each booking holds the table for 90 minutes (keep in sync with bookingDurationMinutes in src/config/restaurant.ts)
  slot tsrange generated always as (
    tsrange(booking_date + start_time, booking_date + start_time + interval '90 minutes')
  ) stored,
  constraint no_double_booking exclude using gist (table_id with =, slot with &&) where (status = 'confirmed')
);
create index if not exists bookings_date_idx on public.bookings (booking_date);

-- Claude API spend, for exact daily/weekly budget caps
create table if not exists public.usage_log (
  id bigint generated always as identity primary key,
  conversation_id uuid,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cache_read_tokens int not null default 0,
  cache_write_tokens int not null default 0,
  cost_inr numeric(10, 4) not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists usage_log_created_idx on public.usage_log (created_at);

create or replace function public.spend_since(since timestamptz)
returns numeric
language sql
stable
set search_path = public
as $$
  select coalesce(sum(cost_inr), 0) from public.usage_log where created_at >= since
$$;

-- Lock everything down: only the server (secret key) can read or write.
-- RLS is on with no policies, so the public/anon key gets nothing.
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.bookings enable row level security;
alter table public.usage_log enable row level security;

revoke all on public.conversations, public.messages, public.bookings, public.usage_log from anon, authenticated;
revoke execute on function public.spend_since(timestamptz) from public, anon, authenticated;

grant select, insert, update, delete on public.conversations, public.messages, public.bookings, public.usage_log to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on function public.spend_since(timestamptz) to service_role;
