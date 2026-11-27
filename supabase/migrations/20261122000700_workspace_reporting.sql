begin;

create index payments_verified_at_idx on public.payments (verified_at) include (amount_paise)
where status = 'verified';

create function mediconnect_private.platform_booking_totals(report_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
    if not mediconnect_private.is_platform_admin() then
        raise exception using errcode = '42501', message = 'Super Admin access is required';
    end if;
    if report_month is null or extract(day from report_month) <> 1 then
        raise exception using errcode = '22023', message = 'Select the first date of a calendar month';
    end if;
    return (
        select jsonb_build_object('verified_paise', coalesce(sum(amount_paise), 0), 'verified_count', count(*))
        from public.payments where status = 'verified'
          and verified_at >= (report_month::timestamp at time zone 'Asia/Kolkata')
          and verified_at < ((report_month + interval '1 month') at time zone 'Asia/Kolkata')
    );
end;
$$;

create function public.platform_booking_totals(report_month date) returns jsonb
language sql stable security invoker set search_path = '' as $$
    select mediconnect_private.platform_booking_totals(report_month);
$$;

create function mediconnect_private.clinic_staff_directory(target_clinic uuid, page_size integer, page_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
    if not mediconnect_private.administers_clinic(target_clinic) then
        raise exception using errcode = '42501', message = 'Clinic Admin access is required';
    end if;
    return (
        select coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.display_name, row_data.id), '[]'::jsonb)
        from (
            select s.id, s.role, s.is_active, u.display_name, d.id as doctor_id,
                   coalesce(d.is_active, false) as doctor_active
            from public.clinic_staff s join public.users u on u.id = s.user_id
            left join public.doctors d on d.user_id = s.user_id and d.clinic_id = s.clinic_id and s.role = 'doctor'
            where s.clinic_id = target_clinic
            order by u.display_name, s.id
            limit least(greatest(page_size,1),101) offset greatest(page_offset,0)
        ) row_data
    );
end;
$$;

create function public.clinic_staff_directory(target_clinic uuid, page_size integer, page_offset integer) returns jsonb
language sql stable security invoker set search_path = '' as $$
    select mediconnect_private.clinic_staff_directory(target_clinic, page_size, page_offset);
$$;

revoke all on function mediconnect_private.platform_booking_totals(date), public.platform_booking_totals(date),
    mediconnect_private.clinic_staff_directory(uuid,integer,integer), public.clinic_staff_directory(uuid,integer,integer)
from public, anon, authenticated, service_role;
grant execute on function mediconnect_private.platform_booking_totals(date), public.platform_booking_totals(date),
    mediconnect_private.clinic_staff_directory(uuid,integer,integer), public.clinic_staff_directory(uuid,integer,integer)
to authenticated;

notify pgrst, 'reload schema';
commit;
