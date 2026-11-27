-- Run as the SQL Editor owner after seeding a disposable development project.
begin;
set local plpgsql.check_asserts = on;

do $$
declare
    actor record;
begin
    for actor in select * from (values
        ('patient', 'mc-patient-a@example.test'), ('doctor', 'mc-doctor-a@example.test'),
        ('clinic_admin', 'mc-clinic-a-admin@example.test'), ('platform_admin', 'mc-platform-admin@example.test')
    ) as actors(role_name, email)
    loop
        perform set_config('mediconnect_test.' || actor.role_name, (
            select id::text from auth.users where email = actor.email
        ), true);
    end loop;
    assert (
        select count(*) = 15 and bool_and(relrowsecurity)
        from pg_class where relnamespace = 'public'::regnamespace and relname in (
            'users', 'user_roles', 'clinics', 'clinic_staff', 'doctors', 'specializations', 'patients',
            'doctor_schedules', 'appointments', 'payments', 'clinic_permissions', 'prescriptions',
            'medical_records', 'notifications', 'subscriptions'
        )
    ), 'all 15 tables must have RLS';
    assert not has_table_privilege('anon', 'public.clinics', 'SELECT'), 'anonymous table grant';
    assert not has_function_privilege('anon', 'public.book_appointment(uuid,timestamptz,timestamptz)', 'EXECUTE');
    assert not has_function_privilege('anon', 'public.platform_booking_totals(date)', 'EXECUTE');
    assert not has_function_privilege('anon', 'public.clinic_staff_directory(uuid,integer,integer)', 'EXECUTE');
    assert not has_function_privilege('anon', 'public.patient_available_slots(uuid,integer,integer,integer)', 'EXECUTE');
    assert not has_table_privilege('authenticated', 'public.patient_push_devices', 'SELECT');
    assert not has_function_privilege('authenticated',
        'public.activate_clinic_permission(text,text,integer,text)', 'EXECUTE');
    assert not has_column_privilege('service_role', 'public.payments', 'verified_at', 'UPDATE');
end;
$$;

set local role authenticated;
do $$
declare
    clinic_a_schedule constant uuid := '55555555-5555-4555-8555-555555555501';
    clinic_b_schedule constant uuid := '55555555-5555-4555-8555-555555555502';
    clinic_a constant uuid := '11111111-1111-4111-8111-111111111101';
    clinic_b constant uuid := '11111111-1111-4111-8111-111111111102';
    clinic_a_doctor constant uuid := '33333333-3333-4333-8333-333333333301';
    report_month constant date := date_trunc('month', now() at time zone 'Asia/Kolkata')::date;
    staff_directory jsonb;
    slot_start timestamptz;
begin
    perform set_config('request.jwt.claim.sub', current_setting('mediconnect_test.patient'), true);
    perform set_config('request.jwt.claims', json_build_object('sub', auth.uid())::text, true);
    assert (select count(*) from public.patients) = 1, 'patient sees another patient';
    assert (select count(*) from public.medical_records) = 1, 'patient records must be self-scoped';
    assert (select count(*) from public.prescriptions) = 1, 'patient prescriptions must be self-scoped';
    assert (select count(*) from public.notifications) = 2, 'notification recipient scope';
    assert (select count(*) from public.appointments) = 1, 'patient appointment scope';
    assert (select count(*) from public.payments) = 2, 'patient payment scope';
    assert (select count(*) from public.clinic_permissions) = 1, 'pending payment granted permission';
    assert (select count(*) from public.patient_available_slots(clinic_a_doctor, 14, 101, 0)) = 7, 'available slots exclude booked times';
    for attempt in 1..12 loop
        assert public.take_patient_voice_quota(), 'valid voice quota rejected';
    end loop;
    assert not public.take_patient_voice_quota(), 'voice quota exceeded';

    select starts_at + interval '1 hour' into strict slot_start
    from public.doctor_schedules where id = clinic_b_schedule;
    begin
        perform public.book_appointment(clinic_b_schedule, slot_start, slot_start + interval '30 minutes');
        raise exception 'Clinic A permission unlocked Clinic B';
    exception when insufficient_privilege then null;
    end;

    select starts_at into strict slot_start from public.doctor_schedules where id = clinic_a_schedule;
    begin
        perform public.book_appointment(clinic_a_schedule, slot_start, slot_start + interval '30 minutes');
        raise exception 'Overlapping booking was accepted';
    exception when exclusion_violation then null;
    end;
    perform public.book_appointment(clinic_a_schedule, slot_start + interval '30 minutes', slot_start + interval '1 hour');
    assert (select count(*) from public.patient_available_slots(clinic_a_doctor, 14, 101, 0)) = 6, 'slots reflect a new booking';
    assert (select count(*) from public.notifications) = 3, 'booking notice persisted';
    begin
        perform public.book_appointment(clinic_a_schedule, slot_start - interval '30 minutes', slot_start);
        raise exception 'Outside-schedule booking was accepted';
    exception when invalid_parameter_value then null;
    end;

    perform set_config('request.jwt.claim.sub', current_setting('mediconnect_test.doctor'), true);
    perform set_config('request.jwt.claims', json_build_object('sub', auth.uid())::text, true);
    assert (select count(*) from public.patients) = 1, 'doctor patient profile scope';
    assert (select count(*) from public.medical_records) = 1, 'doctor clinical encounter scope';
    assert (select count(*) from public.prescriptions) = 1, 'doctor prescription scope';
    assert (select count(*) from public.payments) = 0, 'doctor has payment access';
    begin
        perform public.clinic_staff_directory(clinic_a, 10, 0);
        raise exception 'Doctor has access to the staff directory';
    exception when insufficient_privilege then null;
    end;

    perform set_config('request.jwt.claim.sub', current_setting('mediconnect_test.clinic_admin'), true);
    perform set_config('request.jwt.claims', json_build_object('sub', auth.uid())::text, true);
    assert (select count(*) from public.clinic_staff) = 2, 'clinic membership scope';
    assert (select count(*) from public.appointments) = 2, 'clinic appointment scope';
    assert (select count(*) from public.payments) = 1, 'clinic payment scope';
    assert (select count(*) from public.subscriptions) = 1, 'clinic subscription scope';
    assert (select count(*) from public.medical_records) = 0, 'clinic admin has clinical access';
    staff_directory := public.clinic_staff_directory(clinic_a, 10, 0);
    assert jsonb_array_length(staff_directory) = 2, 'clinic staff directory scope';
    assert jsonb_array_length(public.clinic_staff_directory(clinic_a, 1, 1)) = 1, 'staff directory pagination';
    assert not (staff_directory -> 0 ? 'email'), 'staff directory exposes login email';
    begin
        perform public.clinic_staff_directory(clinic_b, 10, 0);
        raise exception 'Clinic Admin has access to another clinic staff directory';
    exception when insufficient_privilege then null;
    end;
    begin
        perform public.platform_booking_totals(report_month);
        raise exception 'Clinic Admin has access to platform collections';
    exception when insufficient_privilege then null;
    end;

    perform set_config('request.jwt.claim.sub', current_setting('mediconnect_test.platform_admin'), true);
    perform set_config('request.jwt.claims', json_build_object('sub', auth.uid())::text, true);
    assert (select count(*) from public.subscriptions) = 2, 'platform subscription access';
    assert (select count(*) from public.patients) = 0, 'platform admin has patient access';
    assert (select count(*) from public.appointments) = 0, 'platform admin has encounter access';
    assert (select count(*) from public.payments) = 0, 'platform admin has patient payment access';
    assert (select count(*) from public.medical_records) = 0, 'platform admin has clinical access';
    assert public.platform_booking_totals(report_month) = '{"verified_paise":20000,"verified_count":2}'::jsonb, 'platform totals count only verified payments';
end;
$$;

reset role;
with expired_payment as (
    insert into public.payments (clinic_id, patient_id, razorpay_order_id, razorpay_payment_id, status, verified_at)
    values ('11111111-1111-4111-8111-111111111102', '44444444-4444-4444-8444-444444444401',
        'order_mc_test_expired', 'pay_mc_test_expired', 'verified', now() - interval '384 hours')
    returning id, clinic_id, patient_id, verified_at
)
insert into public.clinic_permissions (payment_id, clinic_id, patient_id, granted_at, expires_at)
select id, clinic_id, patient_id, verified_at, verified_at + interval '360 hours' from expired_payment;

set local role authenticated;
do $$
declare
    clinic_b_schedule constant uuid := '55555555-5555-4555-8555-555555555502';
    slot_start timestamptz;
begin
    perform set_config('request.jwt.claim.sub', current_setting('mediconnect_test.patient'), true);
    perform set_config('request.jwt.claims', json_build_object('sub', auth.uid())::text, true);
    select starts_at + interval '1 hour' into strict slot_start
    from public.doctor_schedules where id = clinic_b_schedule;
    begin
        perform public.book_appointment(clinic_b_schedule, slot_start, slot_start + interval '30 minutes');
        raise exception 'An expired permission unlocked a booking';
    exception when insufficient_privilege then null;
    end;
end;
$$;

set local role service_role;
do $$
declare
    issued_permission uuid;
    repeated_permission uuid;
    cancelled_appointment uuid;
begin
    begin
        perform public.activate_clinic_permission('order_mc_demo_pending', 'pay_mc_test_pending', 9999, 'INR');
        raise exception 'Invalid payment amount activated a permission';
    exception when invalid_parameter_value then null;
    end;
    begin
        perform public.activate_clinic_permission('order_mc_demo_pending', 'pay_mc_demo_a', 10000, 'INR');
        raise exception 'A provider payment ID was reused for a second order';
    exception when unique_violation then null;
    end;
    issued_permission := public.activate_clinic_permission('order_mc_demo_pending', 'pay_mc_test_pending', 10000, 'INR');
    repeated_permission := public.activate_clinic_permission('order_mc_demo_pending', 'pay_mc_test_pending', 10000, 'INR');
    assert issued_permission = repeated_permission, 'payment verification retry changed permission';
    assert (
        select clinic_id = '11111111-1111-4111-8111-111111111102' and expires_at - granted_at = interval '360 hours'
        from public.clinic_permissions where id = issued_permission
    ), 'permission has incorrect clinic or duration';

    select appointment_id into strict cancelled_appointment from public.medical_records
    where id = '66666666-6666-4666-8666-666666666601';
    update public.appointments set status = 'cancelled' where id = cancelled_appointment;
    begin
        update public.appointments set status = 'confirmed' where id = cancelled_appointment;
        raise exception 'A cancelled appointment was reopened';
    exception when invalid_parameter_value then null;
    end;
end;
$$;

set local role authenticated;
do $$
declare
    clinic_a_schedule constant uuid := '55555555-5555-4555-8555-555555555501';
    slot_start timestamptz;
begin
    perform set_config('request.jwt.claim.sub', current_setting('mediconnect_test.doctor'), true);
    perform set_config('request.jwt.claims', json_build_object('sub', auth.uid())::text, true);
    assert (select count(*) from public.medical_records) = 0, 'cancelled encounter grants clinical access';

    perform set_config('request.jwt.claim.sub', current_setting('mediconnect_test.patient'), true);
    perform set_config('request.jwt.claims', json_build_object('sub', auth.uid())::text, true);
    select starts_at into strict slot_start from public.doctor_schedules where id = clinic_a_schedule;
    perform public.book_appointment(clinic_a_schedule, slot_start, slot_start + interval '30 minutes');
end;
$$;

rollback;
