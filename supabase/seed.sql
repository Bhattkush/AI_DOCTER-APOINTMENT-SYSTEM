-- Development only. Create the seven Auth users listed in supabase/README.md first.
begin;

do $$
declare
    clinic_a constant uuid := '11111111-1111-4111-8111-111111111101';
    clinic_b constant uuid := '11111111-1111-4111-8111-111111111102';
    general_medicine constant uuid := '22222222-2222-4222-8222-222222222201';
    doctor_a constant uuid := '33333333-3333-4333-8333-333333333301';
    doctor_b constant uuid := '33333333-3333-4333-8333-333333333302';
    patient_a constant uuid := '44444444-4444-4444-8444-444444444401';
    patient_b constant uuid := '44444444-4444-4444-8444-444444444402';
    schedule_a constant uuid := '55555555-5555-4555-8555-555555555501';
    schedule_b constant uuid := '55555555-5555-4555-8555-555555555502';
    clinic_a_user uuid;
    clinic_b_user uuid;
    doctor_a_user uuid;
    doctor_b_user uuid;
    patient_a_user uuid;
    patient_b_user uuid;
    appointment_a uuid;
    appointment_b uuid;
    fixture record;
    fixture_user_id uuid;
    open_at timestamptz := date_trunc('hour', now()) + interval '24 hours';
    slot_start timestamptz;
begin
    for fixture in select * from (values
        ('mc-platform-admin@example.test', 'Demo Platform Admin', 'super_admin'),
        ('mc-clinic-a-admin@example.test', 'Demo Clinic A Admin', 'clinic_admin'),
        ('mc-clinic-b-admin@example.test', 'Demo Clinic B Admin', 'clinic_admin'),
        ('mc-doctor-a@example.test', 'Demo Doctor A', 'doctor'),
        ('mc-doctor-b@example.test', 'Demo Doctor B', 'doctor'),
        ('mc-patient-a@example.test', 'Demo Patient A', 'patient'),
        ('mc-patient-b@example.test', 'Demo Patient B', 'patient')
    ) as fixtures(email, display_name, role)
    loop
        select u.id into fixture_user_id from auth.users u where lower(u.email) = fixture.email;
        if not found then
            raise exception 'Create the development Auth account % before running the seed', fixture.email;
        end if;
        insert into public.users (id, display_name) values (fixture_user_id, fixture.display_name)
        on conflict (id) do nothing;
        insert into public.user_roles (user_id, role) values (fixture_user_id, fixture.role::public.app_role)
        on conflict (user_id, role) do nothing;
    end loop;

    select id into strict clinic_a_user from auth.users where lower(email) = 'mc-clinic-a-admin@example.test';
    select id into strict clinic_b_user from auth.users where lower(email) = 'mc-clinic-b-admin@example.test';
    select id into strict doctor_a_user from auth.users where lower(email) = 'mc-doctor-a@example.test';
    select id into strict doctor_b_user from auth.users where lower(email) = 'mc-doctor-b@example.test';
    select id into strict patient_a_user from auth.users where lower(email) = 'mc-patient-a@example.test';
    select id into strict patient_b_user from auth.users where lower(email) = 'mc-patient-b@example.test';

    insert into public.clinics (id, slug, name) values
        (clinic_a, 'mc-demo-clinic-a', 'Demo Clinic A'), (clinic_b, 'mc-demo-clinic-b', 'Demo Clinic B')
    on conflict (id) do nothing;
    insert into public.clinic_staff (clinic_id, user_id, role) values
        (clinic_a, clinic_a_user, 'clinic_admin'), (clinic_b, clinic_b_user, 'clinic_admin'),
        (clinic_a, doctor_a_user, 'doctor'), (clinic_b, doctor_b_user, 'doctor')
    on conflict (clinic_id, user_id, role) do nothing;
    insert into public.specializations (id, name) values (general_medicine, 'Demo General Medicine')
    on conflict (id) do nothing;
    insert into public.doctors (id, clinic_id, user_id, specialization_id, display_name) values
        (doctor_a, clinic_a, doctor_a_user, general_medicine, 'Demo Doctor A'),
        (doctor_b, clinic_b, doctor_b_user, general_medicine, 'Demo Doctor B')
    on conflict (id) do nothing;
    insert into public.patients (id, user_id, display_name) values
        (patient_a, patient_a_user, 'Demo Patient A'), (patient_b, patient_b_user, 'Demo Patient B')
    on conflict (id) do nothing;
    insert into public.doctor_schedules (id, clinic_id, doctor_id, starts_at, ends_at) values
        (schedule_a, clinic_a, doctor_a, open_at, open_at + interval '4 hours'),
        (schedule_b, clinic_b, doctor_b, open_at, open_at + interval '4 hours')
    on conflict (id) do nothing;

    insert into public.payments (clinic_id, patient_id, razorpay_order_id) values
        (clinic_a, patient_a, 'order_mc_demo_a'), (clinic_b, patient_b, 'order_mc_demo_b'),
        (clinic_b, patient_a, 'order_mc_demo_pending')
    on conflict (razorpay_order_id) do nothing;
    perform public.activate_clinic_permission('order_mc_demo_a', 'pay_mc_demo_a', 10000, 'INR');
    perform public.activate_clinic_permission('order_mc_demo_b', 'pay_mc_demo_b', 10000, 'INR');

    select appointment_id into appointment_a from public.medical_records
        where id = '66666666-6666-4666-8666-666666666601';
    select appointment_id into appointment_b from public.medical_records
        where id = '66666666-6666-4666-8666-666666666602';
    if appointment_a is null then
        perform set_config('request.jwt.claim.sub', patient_a_user::text, true);
        perform set_config('request.jwt.claims', json_build_object('sub', patient_a_user)::text, true);
        select starts_at into strict slot_start from public.doctor_schedules where id = schedule_a;
        appointment_a := public.book_appointment(schedule_a, slot_start, slot_start + interval '30 minutes');
    end if;
    if appointment_b is null then
        perform set_config('request.jwt.claim.sub', patient_b_user::text, true);
        perform set_config('request.jwt.claims', json_build_object('sub', patient_b_user)::text, true);
        select starts_at into strict slot_start from public.doctor_schedules where id = schedule_b;
        appointment_b := public.book_appointment(schedule_b, slot_start, slot_start + interval '30 minutes');
    end if;

    insert into public.medical_records (id, appointment_id, clinic_id, doctor_id, patient_id, title, notes) values
        ('66666666-6666-4666-8666-666666666601', appointment_a, clinic_a, doctor_a, patient_a,
            'Demo record A', 'Synthetic fixture for access checks.'),
        ('66666666-6666-4666-8666-666666666602', appointment_b, clinic_b, doctor_b, patient_b,
            'Demo record B', 'Synthetic fixture for access checks.')
    on conflict (id) do nothing;
    insert into public.prescriptions (id, appointment_id, clinic_id, doctor_id, patient_id, instructions) values
        ('77777777-7777-4777-8777-777777777701', appointment_a, clinic_a, doctor_a, patient_a, 'Demo placeholder A.'),
        ('77777777-7777-4777-8777-777777777702', appointment_b, clinic_b, doctor_b, patient_b, 'Demo placeholder B.')
    on conflict (id) do nothing;
    insert into public.notifications (id, clinic_id, user_id, message) values
        ('88888888-8888-4888-8888-888888888801', clinic_a, patient_a_user, 'Demo appointment confirmed.'),
        ('88888888-8888-4888-8888-888888888802', clinic_b, patient_b_user, 'Demo appointment confirmed.')
    on conflict (id) do nothing;
    insert into public.subscriptions (id, clinic_id, plan_code, status, period_start, period_end) values
        ('99999999-9999-4999-8999-999999999901', clinic_a, 'demo-basic', 'active', now(), now() + interval '30 days'),
        ('99999999-9999-4999-8999-999999999902', clinic_b, 'demo-basic', 'trialing', now(), now() + interval '14 days')
    on conflict (id) do nothing;
end;
$$;

commit;
