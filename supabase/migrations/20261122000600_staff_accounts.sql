begin;

create function mediconnect_private.require_staff_admin(actor_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
    perform 1 from public.user_roles where user_id = actor_id and role = 'super_admin' for share;
    if not found then
        raise exception using errcode = '42501', message = 'Super Admin access is required';
    end if;
end;
$$;

create function mediconnect_private.staff_login_email(staff_user_id uuid) returns text
language sql stable security definer set search_path = '' as $$
    select email from auth.users where id = staff_user_id;
$$;

create function public.admin_list_staff(
    actor_id uuid, clinic_filter uuid, role_filter public.app_role, page_size integer, page_offset integer
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare staff jsonb;
begin
    perform mediconnect_private.require_staff_admin(actor_id);
    select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.created_at desc, row_data.id), '[]'::jsonb)
    into staff from (
        select s.id, s.user_id, s.clinic_id, c.name as clinic_name, s.role, s.is_active,
            u.display_name, mediconnect_private.staff_login_email(s.user_id) as email,
            s.created_at, s.updated_at
        from public.clinic_staff s join public.users u on u.id = s.user_id
        join public.clinics c on c.id = s.clinic_id
        where (clinic_filter is null or s.clinic_id = clinic_filter)
          and (role_filter is null or s.role = role_filter)
        order by s.created_at desc, s.id
        limit least(greatest(page_size, 1), 101) offset greatest(page_offset, 0)
    ) row_data;
    return staff;
end;
$$;

create function public.admin_provision_staff(
    actor_id uuid, staff_user_id uuid, target_clinic_id uuid, staff_role public.app_role,
    staff_name text, target_specialization_id uuid
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare created_membership_id uuid;
begin
    perform mediconnect_private.require_staff_admin(actor_id);
    if staff_role is null or staff_role not in ('clinic_admin', 'doctor')
       or staff_name is null or length(btrim(staff_name)) not between 1 and 150
       or (staff_role = 'doctor') <> (target_specialization_id is not null) then
        raise exception using errcode = '22023', message = 'Invalid clinic staff profile';
    end if;
    perform 1 from public.clinics where id = target_clinic_id and is_active for share;
    if not found then
        raise exception using errcode = 'P0002', message = 'Active clinic not found';
    end if;
    insert into public.users (id, display_name) values (staff_user_id, btrim(staff_name));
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

create function public.admin_set_staff_active(actor_id uuid, membership_id uuid, active boolean) returns uuid
language plpgsql security invoker set search_path = '' as $$
begin
    perform mediconnect_private.require_staff_admin(actor_id);
    update public.clinic_staff set is_active = active where id = membership_id;
    if not found then
        raise exception using errcode = 'P0002', message = 'Staff membership not found';
    end if;
    return membership_id;
end;
$$;

revoke all on function mediconnect_private.require_staff_admin(uuid), mediconnect_private.staff_login_email(uuid),
    public.admin_list_staff(uuid, uuid, public.app_role, integer, integer),
    public.admin_provision_staff(uuid, uuid, uuid, public.app_role, text, uuid),
    public.admin_set_staff_active(uuid, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function mediconnect_private.require_staff_admin(uuid), mediconnect_private.staff_login_email(uuid),
    public.admin_list_staff(uuid, uuid, public.app_role, integer, integer),
    public.admin_provision_staff(uuid, uuid, uuid, public.app_role, text, uuid),
    public.admin_set_staff_active(uuid, uuid, boolean) to service_role;

notify pgrst, 'reload schema';
commit;
