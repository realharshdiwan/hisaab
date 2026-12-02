-- Hisaab storage schema.
--
-- Apply this once in the Supabase SQL editor (or with `supabase db push`).
-- The app server uses the service-role key and is the only client that reads or
-- writes these tables. RLS is enabled with no public policies on purpose.

create table if not exists public.hisaab_rooms (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.hisaab_room_secrets (
  room_id text primary key references public.hisaab_rooms(id) on delete cascade,
  invite_key text not null unique,
  pin_hashes jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.hisaab_sessions (
  token text primary key,
  room_id text not null references public.hisaab_rooms(id) on delete cascade,
  member_id text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists public.hisaab_pin_attempts (
  key text primary key,
  attempts integer not null default 0,
  window_started_at timestamptz not null default now(),
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists hisaab_sessions_room_member_idx
  on public.hisaab_sessions (room_id, member_id);

create index if not exists hisaab_sessions_expires_idx
  on public.hisaab_sessions (expires_at);

alter table public.hisaab_rooms enable row level security;
alter table public.hisaab_room_secrets enable row level security;
alter table public.hisaab_sessions enable row level security;
alter table public.hisaab_pin_attempts enable row level security;

-- No policies are defined. Only the service-role key (server-side) can access
-- these tables, so the invite keys and PIN hashes never reach the browser.
