begin;

create function mediconnect_private.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from public.user_roles
        where user_id = (select auth.uid()) and role = 'super_admin'
    );
$$;

create function mediconnect_private.administers_clinic(target_clinic uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from public.clinic_staff
        where clinic_id = target_clinic and user_id = (select auth.uid())
          and role = 'clinic_admin' and is_active
    );
$$;

create function mediconnect_private.is_assigned_doctor(target_clinic uuid, target_doctor uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from public.doctors d
        join public.clinic_staff s
          on (s.clinic_id, s.user_id, s.role) = (d.clinic_id, d.user_id, d.staff_role)
        where d.clinic_id = target_clinic and d.id = target_doctor
          and d.user_id = (select auth.uid()) and d.is_active and s.is_active
    );
$$;

create function mediconnect_private.is_listed_doctor(target_clinic uuid, target_doctor uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from public.doctors d
        join public.clinics c on c.id = d.clinic_id
        join public.clinic_staff s
          on (s.clinic_id, s.user_id, s.role) = (d.clinic_id, d.user_id, d.staff_role)
        where d.clinic_id = target_clinic and d.id = target_doctor
          and c.is_active and d.is_active and s.is_active
    );
$$;

create function mediconnect_private.owns_patient(target_patient uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from public.patients
        where id = target_patient and user_id = (select auth.uid())
    );
$$;

create function mediconnect_private.can_read_patient_profile(target_patient uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from public.appointments a
        where a.patient_id = target_patient and (
            mediconnect_private.administers_clinic(a.clinic_id)
            or (a.status in ('confirmed', 'completed')
                and mediconnect_private.is_assigned_doctor(a.clinic_id, a.doctor_id))
        )
    );
$$;

create function mediconnect_private.can_read_clinical_encounter(target_appointment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from public.appointments a
        where a.id = target_appointment and a.status in ('confirmed', 'completed')
          and mediconnect_private.is_assigned_doctor(a.clinic_id, a.doctor_id)
    );
$$;

revoke all on all functions in schema mediconnect_private from public, anon, authenticated, service_role;
grant execute on function mediconnect_private.is_platform_admin(),
    mediconnect_private.administers_clinic(uuid),
    mediconnect_private.is_assigned_doctor(uuid, uuid),
    mediconnect_private.is_listed_doctor(uuid, uuid),
    mediconnect_private.owns_patient(uuid),
    mediconnect_private.can_read_patient_profile(uuid),
    mediconnect_private.can_read_clinical_encounter(uuid)
to authenticated;

grant usage on schema public to authenticated, service_role;
grant select on public.users, public.user_roles, public.clinics, public.clinic_staff,
    public.doctors, public.specializations, public.patients, public.doctor_schedules,
    public.appointments, public.payments, public.clinic_permissions, public.prescriptions,
    public.medical_records, public.notifications, public.subscriptions
to authenticated, service_role;

-- Privileged backend workflows manage administrative data. Booking and payment
-- activation have their own entry points. Authenticated clients write via RPCs.
grant insert, update on public.users, public.user_roles, public.clinics, public.clinic_staff,
    public.doctors, public.specializations, public.patients, public.doctor_schedules,
    public.prescriptions, public.medical_records, public.notifications, public.subscriptions
to service_role;
grant insert (clinic_id, patient_id, razorpay_order_id) on public.payments to service_role;
grant update (status) on public.appointments to service_role;

create policy users_read_own on public.users for select to authenticated
    using (id = (select auth.uid()));
create policy user_roles_read_own on public.user_roles for select to authenticated
    using (user_id = (select auth.uid()));

create policy clinics_read_directory_or_admin on public.clinics for select to authenticated
    using (is_active or mediconnect_private.administers_clinic(id)
        or (select mediconnect_private.is_platform_admin()));
create policy specializations_read_directory on public.specializations for select to authenticated
    using (true);
create policy clinic_staff_read_own_or_managed on public.clinic_staff for select to authenticated
    using (user_id = (select auth.uid()) or mediconnect_private.administers_clinic(clinic_id));
create policy doctors_read_directory_or_managed on public.doctors for select to authenticated
    using (mediconnect_private.is_listed_doctor(clinic_id, id)
        or mediconnect_private.is_assigned_doctor(clinic_id, id)
        or mediconnect_private.administers_clinic(clinic_id));
create policy schedules_read_directory_or_managed on public.doctor_schedules for select to authenticated
    using ((is_open and ends_at > statement_timestamp()
            and mediconnect_private.is_listed_doctor(clinic_id, doctor_id))
        or mediconnect_private.is_assigned_doctor(clinic_id, doctor_id)
        or mediconnect_private.administers_clinic(clinic_id));

create policy patients_read_own_or_care_context on public.patients for select to authenticated
    using (user_id = (select auth.uid()) or mediconnect_private.can_read_patient_profile(id));
create policy appointments_read_participants on public.appointments for select to authenticated
    using (mediconnect_private.owns_patient(patient_id)
        or mediconnect_private.is_assigned_doctor(clinic_id, doctor_id)
        or mediconnect_private.administers_clinic(clinic_id));
create policy payments_read_owner_or_clinic_admin on public.payments for select to authenticated
    using (mediconnect_private.owns_patient(patient_id)
        or mediconnect_private.administers_clinic(clinic_id));
create policy permissions_read_owner_or_clinic_admin on public.clinic_permissions for select to authenticated
    using (mediconnect_private.owns_patient(patient_id)
        or mediconnect_private.administers_clinic(clinic_id));
create policy prescriptions_read_patient_or_doctor on public.prescriptions for select to authenticated
    using (mediconnect_private.owns_patient(patient_id)
        or mediconnect_private.can_read_clinical_encounter(appointment_id));
create policy records_read_patient_or_doctor on public.medical_records for select to authenticated
    using (mediconnect_private.owns_patient(patient_id)
        or mediconnect_private.can_read_clinical_encounter(appointment_id));
create policy notifications_read_recipient on public.notifications for select to authenticated
    using (user_id = (select auth.uid()));
create policy subscriptions_read_clinic_or_platform_admin on public.subscriptions for select to authenticated
    using (mediconnect_private.administers_clinic(clinic_id)
        or (select mediconnect_private.is_platform_admin()));

commit;
