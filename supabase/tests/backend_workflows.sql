-- Run after the migrations and seed in a disposable development database.
begin;
set local plpgsql.check_asserts = on;

do $$
declare
    actor record;
begin
    for actor in select * from (values
        ('patient_a', 'mc-patient-a@example.test'), ('patient_b', 'mc-patient-b@example.test'),
        ('doctor_a', 'mc-doctor-a@example.test'), ('doctor_b', 'mc-doctor-b@example.test'),
        ('clinic_admin', 'mc-clinic-a-admin@example.test'),
        ('platform_admin', 'mc-platform-admin@example.test')
    ) as actors(role_name, email)
    loop
        perform set_config('mediconnect_test.' || actor.role_name, (
            select id::text from auth.users where email = actor.email
        ), true);
    end loop;
    assert not has_function_privilege('anon', 'public.cancel_appointment(uuid)', 'EXECUTE');
    assert not has_function_privilege('anon', 'public.upsert_patient_profile(text)', 'EXECUTE');
    assert not has_column_privilege('authenticated', 'public.appointments', 'status', 'UPDATE');
    assert not has_column_privilege('authenticated', 'public.payments', 'checkout_request_id', 'INSERT');
end;
$$;

insert into public.clinic_staff (clinic_id, user_id, role) values
    ('11111111-1111-4111-8111-111111111101', current_setting('mediconnect_test.doctor_b')::uuid, 'doctor');

set local role authenticated;
do $$
declare
    clinic_a constant uuid := '11111111-1111-4111-8111-111111111101';
    clinic_b constant uuid := '11111111-1111-4111-8111-111111111102';
    notification_a constant uuid := '88888888-8888-4888-8888-888888888801';
    notification_b constant uuid := '88888888-8888-4888-8888-888888888802';
    schedule_a constant uuid := '55555555-5555-4555-8555-555555555501';
    appointment_a public.appointments%rowtype;
    profile_id uuid;
begin
    perform set_config('request.jwt.claim.sub', current_setting('mediconnect_test.patient_a'), true);
    perform set_config('request.jwt.claims', json_build_object('sub', auth.uid())::text, true);
    profile_id := public.upsert_patient_profile('Updated test patient');
    assert (select display_name from public.patients where id = profile_id) = 'Updated test patient';
    select * into strict appointment_a from public.appointments where schedule_id = schedule_a;

    begin
        insert into public.clinics (name, slug, timezone) values ('Blocked', 'blocked-clinic', 'Asia/Kolkata');
        raise exception 'A patient created a clinic';
    exception when insufficient_privilege then null;
    end;
    begin
        insert into public.prescriptions (appointment_id, clinic_id, doctor_id, patient_id, instructions)
        values (appointment_a.id, clinic_a, appointment_a.doctor_id, profile_id, 'Synthetic note');
        raise exception 'A patient issued a prescription';
    exception when insufficient_privilege then null;
    end;
    update public.notifications set read_at = now() where id = notification_a;
    assert found, 'A recipient could not mark their notification read';
    update public.notifications set read_at = now() where id = notification_b;
    assert not found, 'A patient modified a different recipient notification';

    perform set_config('request.jwt.claim.sub', current_setting('mediconnect_test.patient_b'), true);
    perform set_config('request.jwt.claims', json_build_object('sub', auth.uid())::text, true);
    begin
        perform public.cancel_appointment(appointment_a.id);
        raise exception 'A patient cancelled another patient appointment';
    exception when no_data_found then null;
    end;

    perform set_config('request.jwt.claim.sub', current_setting('mediconnect_test.doctor_a'), true);
    perform set_config('request.jwt.claims', json_build_object('sub', auth.uid())::text, true);
    begin
        perform public.upsert_patient_profile('Unexpected patient role');
        raise exception 'A clinician self-assigned a role';
    exception when insufficient_privilege then null;
    end;
    insert into public.medical_records (appointment_id, clinic_id, doctor_id, patient_id, title, notes)
    values (appointment_a.id, clinic_a, appointment_a.doctor_id, profile_id, 'Synthetic update', 'Test note');
    update public.doctor_schedules set is_open = false where id = schedule_a;
    assert found, 'A doctor could not close their availability';

    perform set_config('request.jwt.claim.sub', current_setting('mediconnect_test.clinic_admin'), true);
    perform set_config('request.jwt.claims', json_build_object('sub', auth.uid())::text, true);
    update public.clinics set name = 'Updated clinic' where id = clinic_a;
    assert found, 'A clinic admin could not update their clinic';
    update public.clinics set name = 'Cross-clinic update' where id = clinic_b;
    assert not found, 'A clinic admin modified a different clinic';
    insert into public.doctors (clinic_id, user_id, specialization_id, display_name) values (
        clinic_a, current_setting('mediconnect_test.doctor_b')::uuid,
        '22222222-2222-4222-8222-222222222201', 'Synthetic visiting doctor');
    update public.doctors set display_name = 'Cross-clinic doctor update' where clinic_id = clinic_b;
    assert not found, 'A clinic admin modified another clinic doctor';
    assert public.cancel_appointment(appointment_a.id) = appointment_a.id;
    assert public.cancel_appointment(appointment_a.id) = appointment_a.id, 'Cancellation was not idempotent';
    assert (select status from public.appointments where id = appointment_a.id) = 'cancelled';

    perform set_config('request.jwt.claim.sub', current_setting('mediconnect_test.platform_admin'), true);
    perform set_config('request.jwt.claims', json_build_object('sub', auth.uid())::text, true);
    insert into public.clinics (name, slug, timezone) values ('Synthetic clinic', 'test-platform-clinic', 'Asia/Kolkata');
    insert into public.specializations (name) values ('Synthetic specialization');
    assert (select count(*) from public.medical_records) = 0, 'The platform admin has clinical data access';
end;
$$;

set local role service_role;
insert into public.payments (clinic_id, patient_id, razorpay_order_id, checkout_request_id)
values ('11111111-1111-4111-8111-111111111101', '44444444-4444-4444-8444-444444444401',
    'order_test_backend', '99999999-9999-4999-8999-999999999999')
on conflict (patient_id, checkout_request_id) do nothing;
insert into public.payments (clinic_id, patient_id, razorpay_order_id, checkout_request_id)
values ('11111111-1111-4111-8111-111111111101', '44444444-4444-4444-8444-444444444401',
    'order_test_backend', '99999999-9999-4999-8999-999999999999')
on conflict (patient_id, checkout_request_id) do nothing;
do $$
begin
    assert (select status from public.payments where razorpay_order_id = 'order_test_backend') = 'pending';
    assert not exists (
        select 1 from public.clinic_permissions cp join public.payments p on p.id = cp.payment_id
        where p.razorpay_order_id = 'order_test_backend'
    ), 'Pending checkout activated a permission';
end;
$$;

rollback;
