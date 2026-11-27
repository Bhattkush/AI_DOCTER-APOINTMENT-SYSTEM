begin;

create function mediconnect_private.patient_available_slots(target_doctor uuid, horizon_days integer, page_size integer, page_offset integer)
returns table (schedule_id uuid, starts_at timestamptz, ends_at timestamptz)
language sql stable security definer set search_path = '' as $$
    select s.id, slot.start_time, slot.start_time + interval '30 minutes'
    from public.patients p
    join public.doctors d on d.id = target_doctor
    join public.doctor_schedules s on (s.doctor_id, s.clinic_id) = (d.id, d.clinic_id)
    cross join lateral generate_series(
        greatest(s.starts_at, s.starts_at + (floor(extract(epoch from (statement_timestamp() - s.starts_at)) / 1800) + 1) * interval '30 minutes'),
        least(s.ends_at, statement_timestamp() + make_interval(days => least(greatest(horizon_days, 1), 31))) - interval '30 minutes',
        interval '30 minutes'
    ) as slot(start_time)
    where p.user_id = (select auth.uid()) and mediconnect_private.is_listed_doctor(s.clinic_id, s.doctor_id)
      and s.is_open and s.ends_at > statement_timestamp()
      and not exists (
        select 1 from public.appointments a
        where a.status = 'confirmed'
          and (a.doctor_user_id = d.user_id or a.patient_id = p.id)
          and tstzrange(a.starts_at, a.ends_at, '[)') && tstzrange(slot.start_time, slot.start_time + interval '30 minutes', '[)')
    )
    order by slot.start_time, s.id
    limit least(greatest(page_size, 1), 101) offset least(greatest(page_offset, 0), 10000);
$$;

create function public.patient_available_slots(target_doctor uuid, horizon_days integer, page_size integer, page_offset integer)
returns table (schedule_id uuid, starts_at timestamptz, ends_at timestamptz)
language sql stable security invoker set search_path = '' as $$
    select * from mediconnect_private.patient_available_slots(target_doctor, horizon_days, page_size, page_offset);
$$;

revoke all on function public.patient_available_slots(uuid,integer,integer,integer),
    mediconnect_private.patient_available_slots(uuid,integer,integer,integer) from public, anon, authenticated, service_role;
grant execute on function public.patient_available_slots(uuid,integer,integer,integer),
    mediconnect_private.patient_available_slots(uuid,integer,integer,integer) to authenticated;

create table public.patient_push_devices (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.users(id) on delete cascade,
    expo_token text not null unique check (length(expo_token) between 16 and 200),
    created_at timestamptz not null default now()
);
create index patient_push_devices_user_idx on public.patient_push_devices(user_id);
alter table public.patient_push_devices enable row level security;
revoke all on public.patient_push_devices from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.patient_push_devices to service_role;

create table mediconnect_private.patient_voice_quota (
    user_id uuid primary key references public.users(id) on delete cascade,
    hour_start timestamptz not null,
    request_count integer not null check (request_count between 1 and 12)
);

create function mediconnect_private.take_patient_voice_quota() returns boolean
language plpgsql security definer set search_path = '' as $$
declare
    caller uuid := auth.uid();
    window_start timestamptz := date_trunc('hour', statement_timestamp());
begin
    if not exists (select 1 from public.patients p where p.user_id = caller) then return false; end if;
    insert into mediconnect_private.patient_voice_quota as quota (user_id, hour_start, request_count)
    values (caller, window_start, 1)
    on conflict (user_id) do update
        set request_count = case when quota.hour_start = excluded.hour_start then quota.request_count + 1 else 1 end,
            hour_start = excluded.hour_start
        where quota.hour_start < excluded.hour_start or (quota.hour_start = excluded.hour_start and quota.request_count < 12);
    return found;
end;
$$;

create function public.take_patient_voice_quota() returns boolean
language sql security invoker set search_path = '' as $$
    select mediconnect_private.take_patient_voice_quota();
$$;

revoke all on function public.take_patient_voice_quota(), mediconnect_private.take_patient_voice_quota()
    from public, anon, authenticated, service_role;
grant execute on function public.take_patient_voice_quota(), mediconnect_private.take_patient_voice_quota()
    to authenticated;

create function mediconnect_private.notify_patient_appointment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
    notice text;
begin
    if tg_op = 'INSERT' then
        if new.status = 'confirmed' then notice := 'Your appointment was confirmed.'; end if;
    elsif old.status <> new.status and new.status = 'cancelled' then
        notice := 'Your appointment was cancelled.';
    end if;
    if notice is not null then
        insert into public.notifications(clinic_id, user_id, message)
        select new.clinic_id, p.user_id, notice from public.patients p where p.id = new.patient_id;
    end if;
    return new;
end;
$$;

revoke all on function mediconnect_private.notify_patient_appointment()
    from public, anon, authenticated, service_role;
create trigger notify_patient_appointment after insert or update of status on public.appointments
    for each row execute function mediconnect_private.notify_patient_appointment();

notify pgrst, 'reload schema';
commit;
