-- Admin overview of every doctor using ClinicMate, for the MedCortico team.
-- Lives in its own "admin" schema, which the public API does not expose: readable only from the Supabase
-- dashboard (Table editor → schema "admin", or SQL editor), never by the app or by doctors.
create schema if not exists admin;
revoke all on schema admin from public, anon, authenticated;

create or replace view admin.doctors with (security_invoker = true) as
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
  u.created_at                   as signed_up,
  u.last_sign_in_at              as last_sign_in,
  u.email_confirmed_at is not null as email_confirmed,
  p.id                           as user_id
from public.profiles p
join auth.users u on u.id = p.id
left join r on r.user_id = p.id
order by u.created_at desc;

revoke all on admin.doctors from public, anon, authenticated;
