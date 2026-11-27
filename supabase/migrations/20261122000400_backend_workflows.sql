begin;

alter table public.payments add column checkout_request_id uuid;
alter table public.payments add constraint payments_patient_checkout_key unique (patient_id, checkout_request_id);
grant insert (checkout_request_id) on public.payments to service_role;

grant insert (name, slug, timezone), update (name, slug, timezone, is_active)
on public.clinics to authenticated;
create policy clinics_create_platform on public.clinics for insert to authenticated
    with check ((select mediconnect_private.is_platform_admin()));
create policy clinics_update_managed on public.clinics for update to authenticated
    using (mediconnect_private.administers_clinic(id) or (select mediconnect_private.is_platform_admin()))
    with check (mediconnect_private.administers_clinic(id) or (select mediconnect_private.is_platform_admin()));

grant insert (name), update (name) on public.specializations to authenticated;
create policy specializations_create_platform on public.specializations for insert to authenticated
    with check ((select mediconnect_private.is_platform_admin()));
create policy specializations_update_platform on public.specializations for update to authenticated
    using ((select mediconnect_private.is_platform_admin()))
    with check ((select mediconnect_private.is_platform_admin()));

grant insert (clinic_id, user_id, specialization_id, display_name),
    update (specialization_id, display_name, is_active) on public.doctors to authenticated;
create policy doctors_create_managed on public.doctors for insert to authenticated
    with check (mediconnect_private.administers_clinic(clinic_id) and exists (
        select 1 from public.clinic_staff s where s.clinic_id = doctors.clinic_id
          and s.user_id = doctors.user_id and s.role = 'doctor' and s.is_active
    ));
create policy doctors_update_managed on public.doctors for update to authenticated
    using (mediconnect_private.administers_clinic(clinic_id))
    with check (mediconnect_private.administers_clinic(clinic_id));

grant insert (clinic_id, doctor_id, starts_at, ends_at), update (is_open)
on public.doctor_schedules to authenticated;
create policy schedules_create_managed on public.doctor_schedules for insert to authenticated
    with check (mediconnect_private.administers_clinic(clinic_id)
        or mediconnect_private.is_assigned_doctor(clinic_id, doctor_id));
create policy schedules_update_managed on public.doctor_schedules for update to authenticated
    using (mediconnect_private.administers_clinic(clinic_id)
        or mediconnect_private.is_assigned_doctor(clinic_id, doctor_id))
    with check (mediconnect_private.administers_clinic(clinic_id)
        or mediconnect_private.is_assigned_doctor(clinic_id, doctor_id));

grant insert (appointment_id, clinic_id, doctor_id, patient_id, instructions)
on public.prescriptions to authenticated;
grant insert (appointment_id, clinic_id, doctor_id, patient_id, title, notes)
on public.medical_records to authenticated;
create policy prescriptions_create_assigned on public.prescriptions for insert to authenticated
    with check (mediconnect_private.can_read_clinical_encounter(appointment_id));
create policy records_create_assigned on public.medical_records for insert to authenticated
    with check (mediconnect_private.can_read_clinical_encounter(appointment_id));

grant update (read_at) on public.notifications to authenticated;
create policy notifications_mark_read on public.notifications for update to authenticated
    using (user_id = (select auth.uid()) and read_at is null)
    with check (user_id = (select auth.uid()) and read_at is not null);

create function mediconnect_private.upsert_patient_profile(patient_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
    caller_id uuid := auth.uid();
    patient_id uuid;
begin
    if caller_id is null then
        raise exception using errcode = '42501', message = 'A signed-in user is required';
    end if;
    if patient_name is null or char_length(btrim(patient_name)) not between 1 and 150 then
        raise exception using errcode = '22023', message = 'A valid display name is required';
    end if;

    insert into public.users (id, display_name) values (caller_id, btrim(patient_name))
    on conflict (id) do nothing;
    perform 1 from public.users where id = caller_id for update;

    if exists (select 1 from public.user_roles where user_id = caller_id and role <> 'patient')
        and not exists (select 1 from public.user_roles where user_id = caller_id and role = 'patient') then
        raise exception using errcode = '42501', message = 'Staff profiles require administrator provisioning';
    end if;

    insert into public.user_roles (user_id, role) values (caller_id, 'patient')
    on conflict (user_id, role) do nothing;
    insert into public.patients (user_id, display_name) values (caller_id, btrim(patient_name))
    on conflict (user_id) do update set display_name = excluded.display_name
    returning id into patient_id;
    update public.users set display_name = btrim(patient_name) where id = caller_id;
    return patient_id;
end;
$$;

create function public.upsert_patient_profile(patient_name text) returns uuid
language sql security invoker set search_path = '' as $$
    select mediconnect_private.upsert_patient_profile($1);
$$;

create function mediconnect_private.cancel_appointment(target_appointment_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
    appointment public.appointments%rowtype;
begin
    select a.* into appointment from public.appointments a
    where a.id = target_appointment_id and (
        mediconnect_private.owns_patient(a.patient_id)
        or mediconnect_private.is_assigned_doctor(a.clinic_id, a.doctor_id)
        or mediconnect_private.administers_clinic(a.clinic_id)
    ) for update;
    if not found then
        raise exception using errcode = 'P0002', message = 'Appointment not found';
    end if;
    if appointment.status = 'cancelled' then
        return appointment.id;
    end if;
    if appointment.status <> 'confirmed' or appointment.starts_at <= clock_timestamp() then
        raise exception using errcode = 'PT409', message = 'Only upcoming confirmed appointments can be cancelled';
    end if;
    update public.appointments set status = 'cancelled' where id = appointment.id;
    return appointment.id;
end;
$$;

create function public.cancel_appointment(target_appointment_id uuid) returns uuid
language sql security invoker set search_path = '' as $$
    select mediconnect_private.cancel_appointment($1);
$$;

revoke all on function mediconnect_private.upsert_patient_profile(text), public.upsert_patient_profile(text),
    mediconnect_private.cancel_appointment(uuid), public.cancel_appointment(uuid)
from public, anon, authenticated, service_role;
grant execute on function mediconnect_private.upsert_patient_profile(text), public.upsert_patient_profile(text),
    mediconnect_private.cancel_appointment(uuid), public.cancel_appointment(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
