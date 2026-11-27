-- Run after seeding a disposable development database. All changes are rolled back.
begin;
set local plpgsql.check_asserts = on;

do $$
declare
    admin_id uuid := (select id from auth.users where email='mc-platform-admin@example.test');
    clinic_a constant uuid := '11111111-1111-4111-8111-111111111101';
    receptionist uuid;
    applicant uuid;
    request_id uuid;
    membership uuid;
    directory jsonb;
begin
    assert not has_table_privilege('authenticated','public.staff_profiles','SELECT'), 'Private profile table exposed';
    assert not has_table_privilege('authenticated','public.staff_registration_requests','SELECT'), 'Applications exposed';
    assert not has_function_privilege('authenticated','public.admin_archive_staff(uuid,uuid)','EXECUTE'), 'Staff archive is not privileged';
    assert not has_function_privilege('authenticated','public.admin_review_doctor_request(uuid,uuid,text,uuid,uuid)','EXECUTE'), 'Approval is not privileged';
    assert public.doctor_request_eligibility('candidate@example.test')='disabled';

    insert into auth.users(email,email_confirmed_at) values ('coordinator@example.test',now()) returning id into receptionist;
    membership := public.admin_create_staff_profile(admin_id,receptionist,clinic_a,'staff','Clinic Coordinator',null,
        '{"contact_phone":"+919100001234","qualification":"Operations"}');
    directory := public.admin_staff_directory(admin_id,clinic_a,'staff','active','91 (9100001234)',10,0);
    assert jsonb_array_length(directory)=1 and directory->0->>'email'='coordinator@example.test';
    assert jsonb_array_length(public.admin_staff_directory(admin_id,clinic_a,'staff',null,'Coordinator',10,0))=1;
    assert jsonb_array_length(public.admin_staff_directory(admin_id,clinic_a,'staff',null,'coordinator@',10,0))=1;
    perform public.admin_edit_staff_profile(admin_id,membership,'Coordinator Edited',null,'{"contact_phone":"+919100001234"}');
    assert (select display_name from public.users where id=receptionist)='Coordinator Edited';

    update public.staff_registration_settings set enabled=true;
    assert public.doctor_request_eligibility('candidate@example.test')='available';
    insert into auth.users(email) values ('candidate@example.test') returning id into applicant;
    request_id := public.submit_doctor_request(applicant,'candidate@example.test','Doctor Applicant','+919100005678');
    assert public.doctor_request_eligibility('candidate@example.test')='existing';
    assert not exists (select 1 from public.user_roles where user_id=applicant), 'Pending applicant has a role';
    begin
        perform public.admin_review_doctor_request(admin_id,request_id,'approved',clinic_a,null);
        raise exception 'Unconfirmed doctor approved';
    exception when sqlstate 'PT422' then null;
    end;
    update auth.users set email_confirmed_at=now() where id=applicant;
    perform public.admin_review_doctor_request(admin_id,request_id,'approved',clinic_a,null);
    perform public.admin_review_doctor_request(admin_id,request_id,'approved',clinic_a,null);
    assert (select count(*) from public.doctors where user_id=applicant and specialization_id is null)=1;
    assert (select status from public.staff_registration_requests where id=request_id)='approved';

    perform set_config('mediconnect_test.staff_id', receptionist::text, true);
    perform set_config('mediconnect_test.staff_membership', membership::text, true);
    perform set_config('mediconnect_test.staff_admin', admin_id::text, true);
end;
$$;

set local role authenticated;
do $$
declare
    clinic_a constant uuid := '11111111-1111-4111-8111-111111111101';
    clinic_b constant uuid := '11111111-1111-4111-8111-111111111102';
    same_clinic uuid;
begin
    perform set_config('request.jwt.claim.sub',current_setting('mediconnect_test.staff_id'),true);
    assert (select count(*) from public.appointments where clinic_id=clinic_a)=1;
    assert (select count(*) from public.appointments where clinic_id=clinic_b)=0;
    assert (select count(*) from public.patients)=1;
    assert (select count(*) from public.medical_records)=0 and (select count(*) from public.payments)=0;
    assert public.own_staff_profile()->>'display_name'='Coordinator Edited';
    assert public.update_own_staff_profile('Coordinator Updated','{"contact_phone":"+919100001234"}')->>'display_name'='Coordinator Updated';
    select id into strict same_clinic from public.appointments where clinic_id=clinic_a;
    assert public.cancel_appointment(same_clinic)=same_clinic;
end;
$$;

reset role;
do $$
declare
    admin_id uuid := current_setting('mediconnect_test.staff_admin')::uuid;
    membership uuid := current_setting('mediconnect_test.staff_membership')::uuid;
begin
    perform public.admin_set_staff_active(admin_id,membership,false);
    perform public.admin_set_staff_active(admin_id,membership,true);
    perform public.admin_archive_staff(admin_id,membership);
    assert (select not is_active and archived_at is not null from public.clinic_staff where id=membership);
    assert jsonb_array_length(public.admin_staff_directory(admin_id,null,'staff','archived',null,10,0))=1;
    begin
        perform public.admin_set_staff_active(admin_id,membership,true);
        raise exception 'Archived membership was re-enabled';
    exception when no_data_found then null;
    end;
end;
$$;

set local role authenticated;
do $$
begin
    assert (select count(*) from public.appointments)=0, 'Archive did not revoke access';
    begin
        perform public.own_staff_profile();
        raise exception 'Archived staff profile can still be edited';
    exception when insufficient_privilege then null;
    end;
end;
$$;

rollback;
