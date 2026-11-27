begin;

alter table public.doctors alter column specialization_id drop not null;
alter table public.clinic_staff drop constraint clinic_staff_role_check,
    add constraint clinic_staff_role_check check (role in ('clinic_admin','doctor','staff'));
alter table public.clinic_staff add column archived_at timestamptz,
    add constraint archived_staff_inactive check (archived_at is null or not is_active);

create function mediconnect_private.coordinates_clinic(target_clinic uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.clinic_staff s join public.clinics c on c.id=s.clinic_id
        where s.clinic_id=target_clinic and s.user_id=auth.uid() and s.role='staff' and s.is_active and c.is_active);
$$;
revoke all on function mediconnect_private.coordinates_clinic(uuid) from public, anon, authenticated, service_role;
grant execute on function mediconnect_private.coordinates_clinic(uuid) to authenticated;

alter policy appointments_read_participants on public.appointments using (
    mediconnect_private.owns_patient(patient_id)
    or mediconnect_private.is_assigned_doctor(clinic_id,doctor_id)
    or mediconnect_private.administers_clinic(clinic_id)
    or mediconnect_private.coordinates_clinic(clinic_id)
);

create or replace function mediconnect_private.can_read_patient_profile(target_patient uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.appointments a
        where a.patient_id=target_patient and (
            mediconnect_private.administers_clinic(a.clinic_id)
            or mediconnect_private.coordinates_clinic(a.clinic_id)
            or (a.status in ('confirmed','completed') and mediconnect_private.is_assigned_doctor(a.clinic_id,a.doctor_id))
        ));
$$;

create or replace function mediconnect_private.cancel_appointment(target_appointment_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare appointment public.appointments%rowtype;
begin
    select a.* into appointment from public.appointments a where a.id=target_appointment_id and (
        mediconnect_private.owns_patient(a.patient_id)
        or mediconnect_private.is_assigned_doctor(a.clinic_id,a.doctor_id)
        or mediconnect_private.administers_clinic(a.clinic_id)
        or mediconnect_private.coordinates_clinic(a.clinic_id)
    ) for update;
    if not found then raise exception using errcode='P0002', message='Appointment not found'; end if;
    if appointment.status='cancelled' then return appointment.id; end if;
    if appointment.status<>'confirmed' or appointment.starts_at<=clock_timestamp() then
        raise exception using errcode='PT409', message='Only upcoming confirmed appointments can be cancelled';
    end if;
    update public.appointments set status='cancelled' where id=appointment.id;
    return appointment.id;
end;
$$;

create table public.staff_profiles (
    user_id uuid primary key references public.users(id),
    contact_phone text check (contact_phone ~ '^\+?[0-9]{7,15}$'),
    photo_url text check (length(photo_url) <= 2048 and photo_url ~ '^https://[^/@[:space:]]+(/[^[:space:]]*)?$'),
    qualification text check (length(btrim(qualification)) between 1 and 150),
    experience_years integer check (experience_years between 0 and 80),
    department text check (length(btrim(department)) between 1 and 150),
    address text check (length(btrim(address)) between 1 and 500),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create table public.staff_registration_settings (
    singleton boolean primary key default true check (singleton),
    enabled boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
insert into public.staff_registration_settings default values;

create table public.staff_registration_requests (
    id uuid primary key default gen_random_uuid(),
    auth_user_id uuid not null unique references auth.users(id),
    email text not null unique check (email = lower(email) and length(email) <= 254),
    display_name text not null check (length(btrim(display_name)) between 1 and 150),
    contact_phone text not null check (contact_phone ~ '^\+?[0-9]{7,15}$'),
    status text not null default 'pending' check (status in ('pending','approved','rejected')),
    reviewed_by uuid references public.users(id),
    reviewed_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index staff_registration_status_idx on public.staff_registration_requests(status, created_at desc, id);

alter table public.staff_profiles enable row level security;
alter table public.staff_registration_settings enable row level security;
alter table public.staff_registration_requests enable row level security;
revoke all on public.staff_profiles, public.staff_registration_settings, public.staff_registration_requests
    from public, anon, authenticated, service_role;
grant select on public.staff_registration_settings, public.staff_registration_requests to service_role;
grant update (enabled) on public.staff_registration_settings to service_role;
create trigger set_updated_at before update on public.staff_profiles for each row execute function mediconnect_private.set_updated_at();
create trigger set_updated_at before update on public.staff_registration_settings for each row execute function mediconnect_private.set_updated_at();
create trigger set_updated_at before update on public.staff_registration_requests for each row execute function mediconnect_private.set_updated_at();

create or replace function public.admin_provision_staff(
    actor_id uuid, staff_user_id uuid, target_clinic_id uuid, staff_role public.app_role,
    staff_name text, target_specialization_id uuid
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare created_membership_id uuid;
begin
    perform mediconnect_private.require_staff_admin(actor_id);
    if staff_role is null or staff_role not in ('clinic_admin', 'doctor', 'staff')
       or staff_name is null or length(btrim(staff_name)) not between 1 and 150
       or (staff_role <> 'doctor' and target_specialization_id is not null) then
        raise exception using errcode = '22023', message = 'Invalid clinic staff profile';
    end if;
    perform 1 from public.clinics where id = target_clinic_id and is_active for share;
    if not found then raise exception using errcode = 'P0002', message = 'Active clinic not found'; end if;
    insert into public.users (id, display_name) values (staff_user_id, btrim(staff_name))
    on conflict (id) do update set display_name=excluded.display_name;
    insert into public.user_roles (user_id, role) values (staff_user_id, staff_role);
    insert into public.clinic_staff (clinic_id, user_id, role)
    values (target_clinic_id, staff_user_id, staff_role) returning id into created_membership_id;
    if staff_role = 'doctor' then
        insert into public.doctors (clinic_id, user_id, specialization_id, display_name)
        values (target_clinic_id, staff_user_id, target_specialization_id, btrim(staff_name));
    end if;
    return created_membership_id;
end;
$$;

create function mediconnect_private.save_staff_profile(staff_user_id uuid, details jsonb) returns void
language sql set search_path = '' as $$
    insert into public.staff_profiles(user_id, contact_phone, photo_url, qualification, experience_years, department, address)
    values (staff_user_id, details->>'contact_phone', details->>'photo_url', details->>'qualification',
        (details->>'experience_years')::integer, details->>'department', details->>'address')
    on conflict (user_id) do update set contact_phone=excluded.contact_phone, photo_url=excluded.photo_url,
        qualification=excluded.qualification, experience_years=excluded.experience_years,
        department=excluded.department, address=excluded.address;
$$;

create function mediconnect_private.staff_profile_details(staff_user_id uuid) returns jsonb
language sql stable set search_path = '' as $$
    select jsonb_build_object('display_name', u.display_name,
        'contact_phone', case when p.user_id is not null then p.contact_phone
            when au.raw_user_meta_data->>'contact_phone' ~ '^\+?[0-9]{7,15}$' then au.raw_user_meta_data->>'contact_phone' end,
        'photo_url', p.photo_url, 'qualification', p.qualification,
        'experience_years', p.experience_years, 'department', p.department, 'address', p.address)
    from public.users u join auth.users au on au.id=u.id
    left join public.staff_profiles p on p.user_id=u.id where u.id=staff_user_id;
$$;

create function public.admin_create_staff_profile(actor_id uuid, staff_user_id uuid, target_clinic_id uuid,
    staff_role public.app_role, staff_name text, target_specialization_id uuid, details jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare membership_id uuid;
begin
    membership_id := public.admin_provision_staff(actor_id, staff_user_id, target_clinic_id, staff_role, staff_name, target_specialization_id);
    perform mediconnect_private.save_staff_profile(staff_user_id, details);
    return membership_id;
end;
$$;

create function public.admin_staff_directory(actor_id uuid, clinic_filter uuid, role_filter public.app_role,
    status_filter text, search_text text, page_size integer, page_offset integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
    perform mediconnect_private.require_staff_admin(actor_id);
    return (
        select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc, r.id), '[]'::jsonb)
        from (
            select s.id,s.user_id,s.clinic_id,c.name as clinic_name,s.role,s.is_active,s.archived_at,
                u.display_name,au.email,s.created_at,s.updated_at,d.specialization_id,
                case when p.user_id is not null then p.contact_phone
                    when au.raw_user_meta_data->>'contact_phone' ~ '^\+?[0-9]{7,15}$' then au.raw_user_meta_data->>'contact_phone' end as contact_phone,
                p.photo_url,p.qualification,p.experience_years,p.department,p.address
            from public.clinic_staff s join public.users u on u.id=s.user_id
            join public.clinics c on c.id=s.clinic_id join auth.users au on au.id=s.user_id
            left join public.staff_profiles p on p.user_id=s.user_id
            left join public.doctors d on d.clinic_id=s.clinic_id and d.user_id=s.user_id and s.role='doctor'
            where (clinic_filter is null or s.clinic_id=clinic_filter)
              and (role_filter is null or s.role=role_filter)
              and (case status_filter when 'archived' then s.archived_at is not null
                    when 'active' then s.archived_at is null and s.is_active
                    when 'inactive' then s.archived_at is null and not s.is_active
                    else s.archived_at is null end)
              and (search_text is null or strpos(lower(u.display_name),lower(search_text))>0
                    or strpos(lower(au.email),lower(search_text))>0
                    or (regexp_replace(search_text,'[^0-9]','','g') <> ''
                        and search_text ~ '^[+0-9 ()-]+$'
                        and strpos(regexp_replace(coalesce(p.contact_phone,au.raw_user_meta_data->>'contact_phone',''),'[^0-9]','','g'),
                            regexp_replace(search_text,'[^0-9]','','g'))>0))
            order by s.created_at desc,s.id limit least(greatest(page_size,1),101) offset greatest(page_offset,0)
        ) r
    );
end;
$$;

create function public.admin_edit_staff_profile(actor_id uuid, membership_id uuid, staff_name text,
    target_specialization_id uuid, details jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare member public.clinic_staff%rowtype;
begin
    perform mediconnect_private.require_staff_admin(actor_id);
    select * into member from public.clinic_staff where id=membership_id and archived_at is null for update;
    if not found then raise exception using errcode='P0002', message='Staff membership not found'; end if;
    if member.role <> 'doctor' and target_specialization_id is not null then
        raise exception using errcode='22023', message='Only doctors have a specialization';
    end if;
    update public.users set display_name=staff_name where id=member.user_id;
    update public.doctors set display_name=staff_name where user_id=member.user_id;
    if member.role='doctor' then
        update public.doctors set specialization_id=target_specialization_id
        where user_id=member.user_id and clinic_id=member.clinic_id;
    end if;
    perform mediconnect_private.save_staff_profile(member.user_id, details);
    return membership_id;
end;
$$;

create or replace function public.admin_set_staff_active(actor_id uuid, membership_id uuid, active boolean) returns uuid
language plpgsql security invoker set search_path = '' as $$
begin
    perform mediconnect_private.require_staff_admin(actor_id);
    update public.clinic_staff set is_active=active where id=membership_id and archived_at is null;
    if not found then raise exception using errcode='P0002', message='Staff membership not found'; end if;
    return membership_id;
end;
$$;

create function public.admin_archive_staff(actor_id uuid, membership_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
    perform mediconnect_private.require_staff_admin(actor_id);
    update public.clinic_staff set is_active=false,archived_at=coalesce(archived_at,now()) where id=membership_id;
    if not found then raise exception using errcode='P0002', message='Staff membership not found'; end if;
    return membership_id;
end;
$$;

create function mediconnect_private.own_staff_profile() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
    if not exists (select 1 from public.clinic_staff where user_id=auth.uid() and is_active) then
        raise exception using errcode='42501', message='Active clinic staff membership is required';
    end if;
    return mediconnect_private.staff_profile_details(auth.uid());
end;
$$;
create function public.own_staff_profile() returns jsonb language sql stable security invoker set search_path = '' as $$
    select mediconnect_private.own_staff_profile();
$$;

create function mediconnect_private.update_own_staff_profile(staff_name text, details jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare caller uuid := auth.uid();
begin
    perform 1 from public.clinic_staff where user_id=caller and is_active for share;
    if not found then raise exception using errcode='42501', message='Active clinic staff membership is required'; end if;
    if staff_name is null or length(btrim(staff_name)) not between 1 and 150 then
        raise exception using errcode='22023', message='Enter a valid staff name';
    end if;
    update public.users set display_name=btrim(staff_name) where id=caller;
    update public.doctors set display_name=btrim(staff_name) where user_id=caller;
    perform mediconnect_private.save_staff_profile(caller, details);
    return mediconnect_private.staff_profile_details(caller);
end;
$$;
create function public.update_own_staff_profile(staff_name text, details jsonb) returns jsonb
language sql security invoker set search_path = '' as $$
    select mediconnect_private.update_own_staff_profile(staff_name,details);
$$;

create function public.doctor_request_eligibility(request_email text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare existing_id uuid;
begin
    if not (select enabled from public.staff_registration_settings where singleton) then return 'disabled'; end if;
    select id into existing_id from auth.users where lower(email)=request_email limit 1;
    if existing_id is null then return 'available'; end if;
    if exists (select 1 from public.users where id=existing_id)
       or exists (select 1 from public.staff_registration_requests where auth_user_id=existing_id) then
        return 'existing';
    end if;
    return 'needs_authentication';
end;
$$;

create function public.submit_doctor_request(target_user uuid, request_email text, requested_name text, requested_phone text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare request_id uuid;
begin
    perform 1 from public.staff_registration_settings where singleton and enabled for share;
    if not found then raise exception using errcode='42501', message='Doctor registration is closed'; end if;
    if not exists (select 1 from auth.users where id=target_user and lower(email)=request_email)
       or exists (select 1 from public.users where id=target_user) then
        raise exception using errcode='22023', message='Auth account is unavailable for doctor registration';
    end if;
    insert into public.staff_registration_requests(auth_user_id,email,display_name,contact_phone)
    values (target_user,request_email,requested_name,requested_phone) returning id into request_id;
    return request_id;
end;
$$;

create function public.admin_review_doctor_request(actor_id uuid, request_id uuid, decision text, target_clinic_id uuid,
    target_specialization_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare application public.staff_registration_requests%rowtype;
begin
    perform mediconnect_private.require_staff_admin(actor_id);
    select * into application from public.staff_registration_requests where id=request_id for update;
    if not found then raise exception using errcode='P0002', message='Doctor request not found'; end if;
    if application.status=decision then return request_id; end if;
    if application.status<>'pending' then raise exception using errcode='23505', message='Request already reviewed'; end if;
    if decision='approved' then
        perform 1 from auth.users where id=application.auth_user_id
            and lower(email)=application.email and email_confirmed_at is not null for share;
        if not found then raise exception using errcode='PT422', message='Doctor email must be confirmed first'; end if;
        perform public.admin_create_staff_profile(actor_id,application.auth_user_id,target_clinic_id,
            'doctor',application.display_name,target_specialization_id,jsonb_build_object('contact_phone',application.contact_phone));
    elsif decision<>'rejected' or decision is null then
        raise exception using errcode='22023', message='Invalid doctor request decision';
    end if;
    update public.staff_registration_requests set status=decision,reviewed_by=actor_id,reviewed_at=now() where id=request_id;
    return request_id;
end;
$$;

revoke all on function mediconnect_private.save_staff_profile(uuid,jsonb), mediconnect_private.staff_profile_details(uuid),
    public.admin_create_staff_profile(uuid,uuid,uuid,public.app_role,text,uuid,jsonb),
    public.admin_staff_directory(uuid,uuid,public.app_role,text,text,integer,integer),
    public.admin_edit_staff_profile(uuid,uuid,text,uuid,jsonb), public.admin_archive_staff(uuid,uuid),
    public.doctor_request_eligibility(text), public.submit_doctor_request(uuid,text,text,text),
    public.admin_review_doctor_request(uuid,uuid,text,uuid,uuid),
    public.own_staff_profile(), mediconnect_private.own_staff_profile(),
    public.update_own_staff_profile(text,jsonb), mediconnect_private.update_own_staff_profile(text,jsonb)
from public, anon, authenticated, service_role;
grant execute on function public.admin_create_staff_profile(uuid,uuid,uuid,public.app_role,text,uuid,jsonb),
    public.admin_staff_directory(uuid,uuid,public.app_role,text,text,integer,integer),
    public.admin_edit_staff_profile(uuid,uuid,text,uuid,jsonb), public.admin_archive_staff(uuid,uuid),
    public.doctor_request_eligibility(text), public.submit_doctor_request(uuid,text,text,text),
    public.admin_review_doctor_request(uuid,uuid,text,uuid,uuid) to service_role;
grant execute on function public.own_staff_profile(), mediconnect_private.own_staff_profile(),
    public.update_own_staff_profile(text,jsonb), mediconnect_private.update_own_staff_profile(text,jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
