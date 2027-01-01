-- Starting Strength Tracker — Supabase Schema
-- Connects to the same Supabase project as Uber Engine (doaokmhdfwdwtkwxxksx.supabase.co).
-- Uses dedicated ss_* tables so existing uber_* and health_* tables are untouched.
-- Run this once in the Supabase SQL Editor.

-- STOP: once private_login_supabase.sql has been run, do not run this script. It would open the
-- data to everyone again, so it refuses to.
do $$ begin
  if to_regclass('public.ss_owner') is not null then
    raise exception 'The private login is set up. This older script is no longer needed.';
  end if;
end $$;

-- 1. Exercise definitions & current progression state
create table if not exists public.ss_exercises (
  id text primary key,
  name text not null,
  starting_weight numeric(7, 2) not null default 20,
  current_weight numeric(7, 2) not null default 20,
  increment numeric(5, 2) not null default 2.5,
  default_sets integer not null default 3,
  default_reps integer not null default 5,
  consecutive_failures integer not null default 0,
  updated_at timestamptz not null default now()
);

-- 2. Completed workout sessions
create table if not exists public.ss_sessions (
  id text primary key,
  workout_type text not null check (workout_type in ('A', 'B')),
  session_date timestamptz not null,
  total_volume numeric(10, 2) not null default 0,
  exercises jsonb not null default '[]'::jsonb,
  notes text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ss_sessions_date_idx
  on public.ss_sessions (session_date desc);

-- 3. Individual sets (relational table for easy querying / reporting)
create table if not exists public.ss_sets (
  id text primary key,
  session_id text not null references public.ss_sessions(id) on delete cascade,
  exercise_id text not null,
  exercise_name text not null,
  exercise_order integer not null,
  set_number integer not null,
  target_reps integer not null,
  actual_reps integer not null,
  weight_kg numeric(7, 2) not null,
  completed boolean not null default true,
  is_warmup boolean not null default false,
  session_date timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists ss_sets_session_idx
  on public.ss_sets (session_id, exercise_order, set_number);

create index if not exists ss_sets_exercise_date_idx
  on public.ss_sets (exercise_id, session_date desc);

-- 4. App settings
create table if not exists public.ss_settings (
  id text primary key default 'default',
  extra_large_text boolean not null default false,
  rest_timer_seconds integer not null default 180,
  deload_percentage numeric(5, 2) not null default 10,
  max_failures_before_deload integer not null default 3,
  sound_enabled boolean not null default true,
  vibrate_enabled boolean not null default true,
  units text not null default 'kg',
  updated_at timestamptz not null default now()
);

-- 5. Body weight, body fat, and circumference measurements (stored in metric)
create table if not exists public.ss_body_measurements (
  id text primary key,
  entry_date date not null,
  weight_kg numeric(6, 2),
  body_fat_pct numeric(5, 2),
  chest_cm numeric(6, 2),
  waist_cm numeric(6, 2),
  hips_cm numeric(6, 2),
  updated_at timestamptz not null default now()
);

create index if not exists ss_body_measurements_date_idx
  on public.ss_body_measurements (entry_date desc);

-- 6. Row Level Security (matches Uber Engine direct browser access pattern)
do $$
declare
  tbl text;
  tbls text[] := array['ss_exercises', 'ss_sessions', 'ss_sets', 'ss_settings', 'ss_body_measurements'];
begin
  foreach tbl in array tbls loop
    execute format('alter table public.%I enable row level security', tbl);
    execute format('drop policy if exists "Starting Strength app access" on public.%I', tbl);
    execute format(
      'create policy "Starting Strength app access" on public.%I for all to anon, authenticated using (true) with check (true)',
      tbl
    );
  end loop;
end $$;
