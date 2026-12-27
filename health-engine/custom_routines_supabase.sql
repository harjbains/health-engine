-- Custom routines, exercise GIFs and text size (app v4.0)
-- Run once in the Supabase SQL Editor for project doaokmhdfwdwtkwxxksx.
-- Safe to run more than once. Nothing existing is deleted.

-- STOP: once private_login_supabase.sql has been run, do not run this script. It would open the
-- data to everyone again, so it refuses to.
do $$ begin
  if to_regclass('public.ss_owner') is not null then
    raise exception 'The private login is set up. This older script is no longer needed.';
  end if;
end $$;

-- 1. Allow sessions from any routine, not only Workout A / B
do $$
declare
  c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.ss_sessions'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%workout_type%'
  loop
    execute format('alter table public.ss_sessions drop constraint %I', c.conname);
  end loop;
end $$;

-- 2. One JSON row with routines, exercise GIF links/notes and display settings
create table if not exists public.ss_app_config (
  id text primary key default 'default',
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.ss_app_config enable row level security;
drop policy if exists "Starting Strength app access" on public.ss_app_config;
create policy "Starting Strength app access" on public.ss_app_config
  for all to anon, authenticated using (true) with check (true);

-- 3. Public bucket for uploaded exercise GIFs / short videos (max 25 MB each)
insert into storage.buckets (id, name, public, file_size_limit)
values ('exercise-media', 'exercise-media', true, 26214400)
on conflict (id) do update set public = true, file_size_limit = 26214400;

drop policy if exists "Exercise media read" on storage.objects;
create policy "Exercise media read" on storage.objects
  for select to anon, authenticated using (bucket_id = 'exercise-media');

drop policy if exists "Exercise media upload" on storage.objects;
create policy "Exercise media upload" on storage.objects
  for insert to anon, authenticated with check (bucket_id = 'exercise-media');

-- Uploaded files are protected: the app can add and show them, but there is no policy that
-- lets it replace or delete one. Only you can, from the Supabase dashboard.
drop policy if exists "Exercise media update" on storage.objects;
drop policy if exists "Exercise media delete" on storage.objects;
