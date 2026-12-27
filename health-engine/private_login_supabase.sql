-- Private login (app v6.7)
-- Makes every Starting Strength / PureHim record readable and editable only by you.
--
-- BEFORE running this:
--   1. Supabase dashboard > Authentication > Users > Add user > Create new user.
--      Enter your email and a strong password, and tick "Auto Confirm User".
--   2. In the app: Settings > Private login > sign in, on every device and browser you use.
--   3. Put that same email in the line marked EDIT THIS below, then run the whole script
--      once in the Supabase SQL Editor.
--
-- Safe to run more than once. No records are deleted. If the email has no login, the script
-- stops and changes nothing. It includes custom_routines_supabase.sql, so that one is not needed.
-- It touches only the app's own ss_ tables and exercise images, not Uber Engine's tables.

begin;

-- 1. Who owns the data
create table if not exists public.ss_owner (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.ss_owner enable row level security; -- no policies: the app can't read or change it
revoke all on public.ss_owner from anon, authenticated;

do $$
declare
  owner_email text := 'you@example.com';  -- <<< EDIT THIS
  owner_id uuid;
begin
  select id into owner_id from auth.users where lower(email) = lower(trim(owner_email));
  if owner_id is null then
    raise exception 'No login found for %. Create the user first, then put that email in this script.', owner_email;
  end if;
  delete from public.ss_owner;
  insert into public.ss_owner (user_id) values (owner_id);
end $$;

create or replace function public.ss_is_owner() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.ss_owner where user_id = (select auth.uid())) $$;
revoke all on function public.ss_is_owner() from public, anon;
grant execute on function public.ss_is_owner() to authenticated;

-- 2. Routines and settings table, and sessions from any routine (from custom_routines_supabase.sql)
create table if not exists public.ss_app_config (
  id text primary key default 'default',
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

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

-- 3. Check-ins: one row per day, week and month
create table if not exists public.ss_checkins (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 4. Close every app table to everyone except the owner
do $$
declare
  tbl text;
  pol record;
begin
  foreach tbl in array array['ss_exercises', 'ss_sessions', 'ss_sets', 'ss_settings',
                             'ss_body_measurements', 'ss_app_config', 'ss_checkins'] loop
    if to_regclass('public.' || tbl) is null then continue; end if;
    execute format('alter table public.%I enable row level security', tbl);
    for pol in select policyname from pg_policies where schemaname = 'public' and tablename = tbl loop
      execute format('drop policy %I on public.%I', pol.policyname, tbl);
    end loop;
    execute format('revoke all on public.%I from anon, authenticated', tbl);
    execute format('grant select, insert, update, delete on public.%I to authenticated', tbl);
    execute format(
      'create policy "Owner only" on public.%I for all to authenticated using ((select public.ss_is_owner())) with check ((select public.ss_is_owner()))',
      tbl
    );
  end loop;
end $$;

-- 5. Exercise images: only you can upload. They stay viewable by link so the app can show them.
insert into storage.buckets (id, name, public, file_size_limit)
values ('exercise-media', 'exercise-media', true, 26214400)
on conflict (id) do nothing;

drop policy if exists "Exercise media read" on storage.objects;
create policy "Exercise media read" on storage.objects
  for select to authenticated using (bucket_id = 'exercise-media' and (select public.ss_is_owner()));
drop policy if exists "Exercise media upload" on storage.objects;
create policy "Exercise media upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'exercise-media' and (select public.ss_is_owner()));
-- Uploaded files stay protected: no policy lets the app replace or delete one
drop policy if exists "Exercise media update" on storage.objects;
drop policy if exists "Exercise media delete" on storage.objects;

commit;
