-- Reception portal (clinicmate.medcortico.com/reception): receptionists add patients to a doctor's queue for
-- today; the doctor's app shows the queue live and starts a prescription from an entry.
--
-- Receptionists have their own accounts (profiles.role = 'reception'). A doctor links one with a single-use
-- join code (create_staff_invite → join_clinic). Receptionists only ever see their doctors' queue for TODAY
-- (India time), never patient records.

-- ---------- Roles on profiles ----------
alter table public.profiles add column if not exists role text not null default 'doctor' check (role in ('doctor', 'reception'));

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (id, email, name, phone, speciality, role)
  values (new.id, new.email,
    left(coalesce(m ->> 'full_name', m ->> 'name'), 200),
    case when (m ->> 'phone') ~ '^\+[0-9]{10,15}$' then m ->> 'phone' end,
    left(m ->> 'speciality', 100),
    case when m ->> 'role' = 'reception' then 'reception' else 'doctor' end)
  on conflict (id) do nothing;
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- A doctor/receptionist may not change their own role.
create or replace function public.profiles_keep_role()
returns trigger language plpgsql set search_path = '' as $$
begin new.role := old.role; return new; end $$;
drop trigger if exists profiles_keep_role on public.profiles;
create trigger profiles_keep_role before update on public.profiles
  for each row execute function public.profiles_keep_role();

-- ---------- Today in India ----------
create or replace function public.today_ist() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

-- ---------- Staff links ----------
create table if not exists public.clinic_staff (
  doctor_id  uuid not null references auth.users (id) on delete cascade,
  staff_id   uuid not null references auth.users (id) on delete cascade,
  name       text,
  email      text,
  created_at timestamptz not null default now(),
  primary key (doctor_id, staff_id)
);
create index if not exists clinic_staff_staff on public.clinic_staff (staff_id);
alter table public.clinic_staff enable row level security;

drop policy if exists "staff: doctor reads" on public.clinic_staff;
create policy "staff: doctor reads" on public.clinic_staff for select to authenticated
  using ((select auth.uid()) = doctor_id or (select auth.uid()) = staff_id);
drop policy if exists "staff: doctor or staff removes" on public.clinic_staff;
create policy "staff: doctor or staff removes" on public.clinic_staff for delete to authenticated
  using ((select auth.uid()) = doctor_id or (select auth.uid()) = staff_id);
grant select, delete on public.clinic_staff to authenticated;

-- In a schema the API doesn't expose: used by the queue policies only.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;
create or replace function private.is_staff_of(d uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.clinic_staff s where s.doctor_id = d and s.staff_id = auth.uid())
$$;
revoke execute on function private.is_staff_of(uuid) from public, anon;
grant execute on function private.is_staff_of(uuid) to authenticated;

-- ---------- Join codes (single use, 48 h) ----------
create table if not exists public.staff_invites (
  code       text primary key,
  doctor_id  uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null default now() + interval '48 hours',
  used_by    uuid references auth.users (id) on delete set null,
  used_at    timestamptz
);
alter table public.staff_invites enable row level security; -- no policies: only the functions below touch it

create or replace function public.create_staff_invite() returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  c text; i int;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if (select role from public.profiles where id = auth.uid()) is distinct from 'doctor' then raise exception 'Only doctors can add receptionists'; end if;
  delete from public.staff_invites where doctor_id = auth.uid() and (used_at is not null or expires_at < now());
  if (select count(*) from public.staff_invites where doctor_id = auth.uid()) >= 10 then raise exception 'Too many open codes – try again later'; end if;
  loop
    c := '';
    for i in 1..8 loop c := c || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1); end loop;
    exit when not exists (select 1 from public.staff_invites where code = c);
  end loop;
  insert into public.staff_invites (code, doctor_id) values (c, auth.uid());
  return c;
end $$;
revoke execute on function public.create_staff_invite() from public, anon;
grant execute on function public.create_staff_invite() to authenticated;

create or replace function public.join_clinic(p_code text) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare inv public.staff_invites; me public.profiles;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into inv from public.staff_invites
    where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')) for update;
  if inv.code is null or inv.used_at is not null or inv.expires_at < now() then raise exception 'This code is wrong or has expired – ask the doctor for a new one'; end if;
  if inv.doctor_id = auth.uid() then raise exception 'This is your own code'; end if;
  select * into me from public.profiles where id = auth.uid();
  insert into public.clinic_staff (doctor_id, staff_id, name, email)
    values (inv.doctor_id, auth.uid(), me.name, coalesce(me.email, (select email from auth.users where id = auth.uid())))
    on conflict (doctor_id, staff_id) do update set name = excluded.name, email = excluded.email;
  update public.staff_invites set used_by = auth.uid(), used_at = now() where code = inv.code;
  return inv.doctor_id;
end $$;
revoke execute on function public.join_clinic(text) from public, anon;
grant execute on function public.join_clinic(text) to authenticated;

-- ---------- What reception may fill (per doctor) ----------
create table if not exists public.reception_config (
  doctor_id  uuid primary key references auth.users (id) on delete cascade,
  fields     text[] not null default array['phone']::text[],
  updated_at timestamptz not null default now()
);
alter table public.reception_config enable row level security;
drop policy if exists "reception_config: doctor" on public.reception_config;
create policy "reception_config: doctor" on public.reception_config for all to authenticated
  using ((select auth.uid()) = doctor_id) with check ((select auth.uid()) = doctor_id);
grant select, insert, update on public.reception_config to authenticated;

-- The receptionist's list of doctors, with each doctor's clinic name and form settings.
create or replace function public.my_clinics()
returns table (doctor_id uuid, doctor_name text, clinic text, temp_unit text, fields text[])
language sql stable security definer set search_path = '' as $$
  select s.doctor_id, p.name,
    (select r.data -> 'v' ->> 'clinic' from public.records r where r.user_id = s.doctor_id and r.store = 'kv' and r.key = 'settings'),
    coalesce((select r.data -> 'v' ->> 'tempUnit' from public.records r where r.user_id = s.doctor_id and r.store = 'kv' and r.key = 'settings'), 'F'),
    coalesce(c.fields, array['phone']::text[])
  from public.clinic_staff s
  join public.profiles p on p.id = s.doctor_id
  left join public.reception_config c on c.doctor_id = s.doctor_id
  where s.staff_id = auth.uid()
  order by p.name
$$;
revoke execute on function public.my_clinics() from public, anon;
grant execute on function public.my_clinics() to authenticated;

-- ---------- The queue ----------
create table if not exists public.queue (
  id          uuid primary key default gen_random_uuid(),
  doctor_id   uuid not null references auth.users (id) on delete cascade,
  created_by  uuid default auth.uid() references auth.users (id) on delete set null,
  visit_date  date not null default public.today_ist(),
  token       int,
  data        jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) < 20000 and length(coalesce(data ->> 'name', '')) between 1 and 200),
  status      text not null default 'waiting' check (status in ('waiting', 'seen', 'cancelled')),
  patient_id  text,
  rx_id       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists queue_doctor_day on public.queue (doctor_id, visit_date, token);
alter table public.queue enable row level security;

drop policy if exists "queue: read" on public.queue;
create policy "queue: read" on public.queue for select to authenticated
  using ((select auth.uid()) = doctor_id or (visit_date = public.today_ist() and private.is_staff_of(doctor_id)));
drop policy if exists "queue: add" on public.queue;
create policy "queue: add" on public.queue for insert to authenticated
  with check (created_by = (select auth.uid()) and status = 'waiting' and visit_date = public.today_ist()
    and ((select auth.uid()) = doctor_id or private.is_staff_of(doctor_id)));
drop policy if exists "queue: update" on public.queue;
create policy "queue: update" on public.queue for update to authenticated
  using ((select auth.uid()) = doctor_id or (visit_date = public.today_ist() and private.is_staff_of(doctor_id)))
  with check ((select auth.uid()) = doctor_id or (visit_date = public.today_ist() and private.is_staff_of(doctor_id)));
drop policy if exists "queue: doctor deletes" on public.queue;
create policy "queue: doctor deletes" on public.queue for delete to authenticated
  using ((select auth.uid()) = doctor_id);
grant select, insert, update, delete on public.queue to authenticated;

-- Token numbers count up per doctor per day; doctor/date/creator can't be changed later.
create or replace function public.queue_stamp()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext(new.doctor_id::text || new.visit_date::text));
    select coalesce(max(token), 0) + 1 into new.token from public.queue where doctor_id = new.doctor_id and visit_date = new.visit_date;
  else
    new.doctor_id := old.doctor_id; new.visit_date := old.visit_date; new.token := old.token;
    new.created_by := old.created_by; new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists queue_stamp on public.queue;
create trigger queue_stamp before insert or update on public.queue
  for each row execute function public.queue_stamp();

-- Live updates to the doctor's app and the reception page (RLS applies).
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'queue') then
    alter publication supabase_realtime add table public.queue;
  end if;
end $$;

revoke all on public.clinic_staff, public.staff_invites, public.reception_config, public.queue from anon;

-- ---------- Admin overview: doctors only, plus reception use ----------
drop view if exists admin.doctors;
create view admin.doctors with (security_invoker = true) as
with r as (
  select user_id,
    count(*) filter (where store = 'patients' and not deleted)                                        as patients,
    count(*) filter (where store = 'rx' and not deleted and coalesce(data ->> 'status', '') <> 'draft') as prescriptions,
    count(*) filter (where store = 'rx' and not deleted and data ->> 'status' = 'draft')               as drafts,
    count(*) filter (where store = 'rx' and not deleted and coalesce(data ->> 'status', '') <> 'draft'
                     and (data -> 'patient' ->> 'date') >= to_char(now() - interval '30 days', 'YYYY-MM-DD')) as rx_last_30_days,
    max(data -> 'patient' ->> 'date') filter (where store = 'rx' and not deleted)                      as last_visit_date,
    max(updated_at)                                                                                     as last_sync,
    count(distinct device)                                                                              as devices,
    max(data -> 'v' ->> 'clinic')  filter (where store = 'kv' and key = 'settings')                    as clinic,
    max(data -> 'v' ->> 'address') filter (where store = 'kv' and key = 'settings')                    as clinic_address,
    max(data -> 'v' ->> 'qual')    filter (where store = 'kv' and key = 'settings')                    as qualifications,
    max(data -> 'v' ->> 'reg')     filter (where store = 'kv' and key = 'settings')                    as reg_no,
    max(data -> 'v' ->> 'mode')    filter (where store = 'kv' and key = 'settings')                    as app_mode
  from public.records
  group by user_id
), q as (
  select doctor_id, count(*) as queue_entries, count(*) filter (where created_at > now() - interval '30 days') as queue_last_30_days
  from public.queue group by doctor_id
), st as (
  select doctor_id, count(*) as receptionists from public.clinic_staff group by doctor_id
)
select
  p.name, p.phone, p.email, p.speciality,
  r.clinic, r.clinic_address, r.qualifications, r.reg_no, r.app_mode,
  coalesce(r.patients, 0)        as patients,
  coalesce(r.prescriptions, 0)   as prescriptions,
  coalesce(r.drafts, 0)          as drafts,
  coalesce(r.rx_last_30_days, 0) as rx_last_30_days,
  r.last_visit_date,
  r.last_sync,
  coalesce(r.devices, 0)         as devices,
  coalesce(st.receptionists, 0)  as receptionists,
  coalesce(q.queue_entries, 0)   as reception_entries,
  coalesce(q.queue_last_30_days, 0) as reception_entries_30_days,
  u.created_at                   as signed_up,
  u.last_sign_in_at              as last_sign_in,
  u.email_confirmed_at is not null as email_confirmed,
  p.id                           as user_id
from public.profiles p
join auth.users u on u.id = p.id
left join r on r.user_id = p.id
left join q on q.doctor_id = p.id
left join st on st.doctor_id = p.id
where p.role = 'doctor'
order by u.created_at desc;
revoke all on admin.doctors from public, anon, authenticated;

create or replace view admin.receptionists with (security_invoker = true) as
select p.name, p.phone, p.email,
  (select string_agg(d.name, ', ') from public.clinic_staff s join public.profiles d on d.id = s.doctor_id where s.staff_id = p.id) as works_for,
  (select count(*) from public.queue q where q.created_by = p.id) as entries_added,
  u.created_at as signed_up, u.last_sign_in_at as last_sign_in, p.id as user_id
from public.profiles p join auth.users u on u.id = p.id
where p.role = 'reception'
order by u.created_at desc;
revoke all on admin.receptionists from public, anon, authenticated;
