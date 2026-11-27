begin;

create function mediconnect_private.activate_clinic_permission(
    order_id text, payment_id text, captured_amount_paise integer, captured_currency text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
    pending_payment public.payments%rowtype;
    completed_at timestamptz;
    permission_id uuid;
begin
    if payment_id is null or btrim(payment_id) = '' then
        raise exception using errcode = '22023', message = 'A captured Razorpay payment ID is required';
    end if;

    select p.* into pending_payment from public.payments p
    where p.razorpay_order_id = order_id for update;
    if not found then
        raise exception using errcode = '22023', message = 'Unrecognized Razorpay order';
    end if;

    if captured_amount_paise is distinct from pending_payment.amount_paise
        or captured_currency is distinct from pending_payment.currency then
        raise exception using errcode = '22023', message = 'Captured amount or currency does not match the order';
    end if;

    if pending_payment.status = 'verified' then
        if pending_payment.razorpay_payment_id <> payment_id then
            raise exception using errcode = '22023', message = 'Order was verified with a different payment';
        end if;
        select cp.id into strict permission_id from public.clinic_permissions cp
        where cp.payment_id = pending_payment.id;
        return permission_id;
    end if;

    completed_at := clock_timestamp();
    update public.payments p
    set status = 'verified', verified_at = completed_at, razorpay_payment_id = payment_id
    where p.id = pending_payment.id;

    insert into public.clinic_permissions (clinic_id, patient_id, payment_id, granted_at, expires_at)
    values (pending_payment.clinic_id, pending_payment.patient_id, pending_payment.id,
        completed_at, completed_at + interval '360 hours')
    returning id into permission_id;

    return permission_id;
end;
$$;

create function public.activate_clinic_permission(
    order_id text, payment_id text, captured_amount_paise integer, captured_currency text
) returns uuid
language sql security invoker set search_path = '' as $$
    select mediconnect_private.activate_clinic_permission($1, $2, $3, $4);
$$;

create function mediconnect_private.book_appointment(
    target_schedule_id uuid, requested_start timestamptz, requested_end timestamptz
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
    caller_id uuid := auth.uid();
    booking_patient_id uuid;
    schedule record;
    booking_permission_id uuid;
    booking_time timestamptz;
    appointment_id uuid;
begin
    select p.id into booking_patient_id from public.patients p where p.user_id = caller_id;
    if not found then
        raise exception using errcode = '42501', message = 'A patient profile is required';
    end if;

    if requested_start is null or requested_end is null
        or not isfinite(requested_start) or not isfinite(requested_end)
        or requested_start >= requested_end then
        raise exception using errcode = '22023', message = 'A valid appointment time range is required';
    end if;

    -- Lock availability and membership against concurrent edits while booking.
    select s.clinic_id, s.doctor_id, d.user_id as doctor_user_id into schedule
    from public.doctor_schedules s
    join public.doctors d on (d.id, d.clinic_id) = (s.doctor_id, s.clinic_id)
    join public.clinic_staff cs
      on (cs.clinic_id, cs.user_id, cs.role) = (d.clinic_id, d.user_id, d.staff_role)
    join public.clinics c on c.id = s.clinic_id
    where s.id = target_schedule_id and s.is_open and d.is_active and cs.is_active and c.is_active
      and requested_start >= s.starts_at and requested_end <= s.ends_at
    for share of s, d, cs, c;
    if not found then
        raise exception using errcode = '22023', message = 'Requested time is outside open availability';
    end if;

    booking_time := clock_timestamp();
    if requested_start <= booking_time then
        raise exception using errcode = '22023', message = 'Appointment must start in the future';
    end if;

    select cp.id into booking_permission_id from public.clinic_permissions cp
    where cp.clinic_id = schedule.clinic_id and cp.patient_id = booking_patient_id
      and cp.granted_at <= booking_time and booking_time < cp.expires_at
    order by cp.expires_at desc, cp.id
    limit 1;
    if not found then
        raise exception using errcode = '42501', message = 'An active booking permission for this clinic is required';
    end if;

    insert into public.appointments (clinic_id, doctor_id, doctor_user_id, patient_id,
        schedule_id, clinic_permission_id, starts_at, ends_at)
    values (schedule.clinic_id, schedule.doctor_id, schedule.doctor_user_id, booking_patient_id,
        target_schedule_id, booking_permission_id, requested_start, requested_end)
    returning id into appointment_id;

    return appointment_id;
exception
    when exclusion_violation then
        raise exception using errcode = '23P01', message = 'Requested time overlaps an existing booking';
end;
$$;

create function public.book_appointment(
    target_schedule_id uuid, requested_start timestamptz, requested_end timestamptz
) returns uuid
language sql security invoker set search_path = '' as $$
    select mediconnect_private.book_appointment($1, $2, $3);
$$;

create function mediconnect_private.check_appointment_status_transition() returns trigger
language plpgsql set search_path = '' as $$
begin
    if old.status <> 'confirmed' and new.status <> old.status then
        raise exception using errcode = '22023', message = 'A closed appointment cannot change status';
    end if;
    return new;
end;
$$;

create trigger check_appointment_status_transition before update of status on public.appointments
    for each row execute function mediconnect_private.check_appointment_status_transition();

revoke all on function public.activate_clinic_permission(text, text, integer, text),
    mediconnect_private.activate_clinic_permission(text, text, integer, text),
    public.book_appointment(uuid, timestamptz, timestamptz),
    mediconnect_private.book_appointment(uuid, timestamptz, timestamptz),
    mediconnect_private.check_appointment_status_transition()
from public, anon, authenticated, service_role;

grant usage on schema mediconnect_private to authenticated, service_role;
grant execute on function public.activate_clinic_permission(text, text, integer, text),
    mediconnect_private.activate_clinic_permission(text, text, integer, text) to service_role;
grant execute on function public.book_appointment(uuid, timestamptz, timestamptz),
    mediconnect_private.book_appointment(uuid, timestamptz, timestamptz) to authenticated;

commit;
