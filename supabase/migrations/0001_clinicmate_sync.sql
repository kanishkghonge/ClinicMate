-- ClinicMate cloud sync: one profile per doctor (Google sign-in + mobile number) and one generic
-- record table that mirrors the app's IndexedDB stores (patients, rx, terms, meddef, kv).
-- Every row is private to its owner (RLS on auth.uid()).

-- ---------- Profiles ----------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text,
  name        text,
  phone       text check (phone is null or phone ~ '^\+[0-9]{10,15}$'),
  speciality  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles: own row" on public.profiles;
create policy "profiles: own row" on public.profiles
  for all to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- A profile row is created at sign-up from what the sign-up form sent (name, mobile, speciality).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (id, email, name, phone, speciality)
  values (new.id, new.email,
    left(coalesce(m ->> 'full_name', m ->> 'name'), 200),
    case when (m ->> 'phone') ~ '^\+[0-9]{10,15}$' then m ->> 'phone' end,
    left(m ->> 'speciality', 100))
  on conflict (id) do nothing;
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Synced records ----------
-- store: patients | rx | terms | meddef | kv ; key: the record's IndexedDB key.
-- seq: server-assigned, strictly increasing on every write; devices pull "seq > last seen".
-- client_ts: when the device made the change (ms since epoch); an older write never replaces a newer one.
create sequence if not exists public.records_seq;

create table if not exists public.records (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  store      text not null check (store in ('patients', 'rx', 'terms', 'meddef', 'kv')),
  key        text not null check (length(key) between 1 and 300),
  data       jsonb,
  deleted    boolean not null default false,
  client_ts  bigint not null default 0,
  device     text,
  seq        bigint not null default nextval('public.records_seq'),
  updated_at timestamptz not null default now(),
  primary key (user_id, store, key)
);

create index if not exists records_user_seq on public.records (user_id, seq);

alter table public.records enable row level security;

drop policy if exists "records: own rows" on public.records;
create policy "records: own rows" on public.records
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Last write wins by the device's clock; every accepted write gets a new seq.
create or replace function public.records_stamp()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.client_ts < old.client_ts then
    return null; -- keep the newer row
  end if;
  new.seq := nextval('public.records_seq');
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists records_stamp on public.records;
create trigger records_stamp before insert or update on public.records
  for each row execute function public.records_stamp();

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

grant usage on sequence public.records_seq to authenticated;
-- New projects don't grant table access to API roles by default: signed-in doctors only, never anon.
grant select, insert, update, delete on public.records to authenticated;
grant select, insert, update on public.profiles to authenticated;
revoke all on public.records, public.profiles from anon;
