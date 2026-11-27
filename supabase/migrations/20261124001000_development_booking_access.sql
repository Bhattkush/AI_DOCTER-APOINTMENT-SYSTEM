begin;

alter table public.clinic_permissions
    add column development_test boolean not null default false,
    alter column payment_id drop not null,
    drop constraint clinic_permissions_check,
    add constraint clinic_permissions_grant_check check (
        isfinite(granted_at) and isfinite(expires_at) and (
            (not development_test and payment_id is not null and expires_at = granted_at + interval '360 hours')
            or (development_test and payment_id is null and expires_at > granted_at
                and expires_at <= granted_at + interval '24 hours')
        )
    ),
    add foreign key (clinic_id) references public.clinics(id),
    add foreign key (patient_id) references public.patients(id);

-- Test access is provisioned directly by the database owner in development.
-- The existing payment function continues to insert only payment-backed grants.
revoke insert, update, delete on public.clinic_permissions
    from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
