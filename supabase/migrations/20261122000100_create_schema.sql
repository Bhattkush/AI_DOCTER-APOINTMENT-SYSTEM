begin;

create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;
create schema mediconnect_private;
revoke all on schema mediconnect_private from public;
set local search_path = pg_catalog, public, extensions;

create type public.app_role as enum ('super_admin', 'clinic_admin', 'doctor', 'patient');
create type public.appointment_status as enum ('confirmed', 'completed', 'cancelled', 'no_show');
create type public.payment_status as enum ('pending', 'verified');
create type public.subscription_status as enum ('trialing', 'active', 'past_due', 'cancelled', 'expired');

create table public.users (
    id uuid primary key references auth.users (id),
    display_name text not null check (length(btrim(display_name)) > 0),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table public.user_roles (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.users (id),
    role public.app_role not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (user_id, role)
);

create table public.clinics (
    id uuid primary key default gen_random_uuid(),
    slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    name text not null check (length(btrim(name)) > 0),
    timezone text not null default 'Asia/Kolkata',
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table public.specializations (
    id uuid primary key default gen_random_uuid(),
    name text not null unique check (length(btrim(name)) > 0),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table public.clinic_staff (
    id uuid primary key default gen_random_uuid(),
    clinic_id uuid not null references public.clinics (id),
    user_id uuid not null,
    role public.app_role not null check (role in ('clinic_admin', 'doctor')),
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (clinic_id, user_id, role),
    foreign key (user_id, role) references public.user_roles (user_id, role)
);

create table public.doctors (
    id uuid primary key default gen_random_uuid(),
    clinic_id uuid not null,
    user_id uuid not null,
    staff_role public.app_role generated always as ('doctor'::public.app_role) stored,
    specialization_id uuid not null references public.specializations (id),
    display_name text not null check (length(btrim(display_name)) > 0),
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (clinic_id, user_id),
    unique (id, clinic_id),
    unique (id, clinic_id, user_id),
    foreign key (clinic_id, user_id, staff_role)
        references public.clinic_staff (clinic_id, user_id, role)
);

create table public.patients (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null unique,
    profile_role public.app_role generated always as ('patient'::public.app_role) stored,
    display_name text not null check (length(btrim(display_name)) > 0),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    foreign key (user_id, profile_role) references public.user_roles (user_id, role)
);

create table public.doctor_schedules (
    id uuid primary key default gen_random_uuid(),
    clinic_id uuid not null,
    doctor_id uuid not null,
    starts_at timestamptz not null,
    ends_at timestamptz not null,
    is_open boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check (isfinite(starts_at) and isfinite(ends_at) and starts_at < ends_at),
    unique (id, clinic_id, doctor_id),
    foreign key (doctor_id, clinic_id) references public.doctors (id, clinic_id)
);

create table public.payments (
    id uuid primary key default gen_random_uuid(),
    clinic_id uuid not null references public.clinics (id),
    patient_id uuid not null references public.patients (id),
    razorpay_order_id text not null unique check (length(btrim(razorpay_order_id)) > 0),
    razorpay_payment_id text unique check (length(btrim(razorpay_payment_id)) > 0),
    amount_paise integer not null default 10000 check (amount_paise = 10000),
    currency text not null default 'INR' check (currency = 'INR'),
    status public.payment_status not null default 'pending',
    verified_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check ((status = 'pending' and verified_at is null and razorpay_payment_id is null)
        or (status = 'verified' and verified_at is not null and razorpay_payment_id is not null)),
    unique (id, clinic_id, patient_id, verified_at)
);

create table public.clinic_permissions (
    id uuid primary key default gen_random_uuid(),
    clinic_id uuid not null,
    patient_id uuid not null,
    payment_id uuid not null unique,
    granted_at timestamptz not null,
    expires_at timestamptz not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check (isfinite(granted_at) and expires_at = granted_at + interval '360 hours'),
    unique (id, clinic_id, patient_id),
    foreign key (payment_id, clinic_id, patient_id, granted_at)
        references public.payments (id, clinic_id, patient_id, verified_at)
);

create table public.appointments (
    id uuid primary key default gen_random_uuid(),
    clinic_id uuid not null,
    doctor_id uuid not null,
    doctor_user_id uuid not null,
    patient_id uuid not null,
    schedule_id uuid not null,
    clinic_permission_id uuid not null,
    starts_at timestamptz not null,
    ends_at timestamptz not null,
    status public.appointment_status not null default 'confirmed',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check (isfinite(starts_at) and isfinite(ends_at) and starts_at < ends_at),
    unique (id, clinic_id, doctor_id, patient_id),
    foreign key (doctor_id, clinic_id, doctor_user_id)
        references public.doctors (id, clinic_id, user_id),
    foreign key (schedule_id, clinic_id, doctor_id)
        references public.doctor_schedules (id, clinic_id, doctor_id),
    foreign key (clinic_permission_id, clinic_id, patient_id)
        references public.clinic_permissions (id, clinic_id, patient_id),
    constraint no_doctor_booking_overlap exclude using gist
        (doctor_user_id with =, tstzrange(starts_at, ends_at, '[)') with &&)
        where (status <> 'cancelled'),
    constraint no_patient_booking_overlap exclude using gist
        (patient_id with =, tstzrange(starts_at, ends_at, '[)') with &&)
        where (status <> 'cancelled')
);

create table public.prescriptions (
    id uuid primary key default gen_random_uuid(),
    appointment_id uuid not null,
    clinic_id uuid not null,
    doctor_id uuid not null,
    patient_id uuid not null,
    instructions text not null check (length(btrim(instructions)) > 0),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    foreign key (appointment_id, clinic_id, doctor_id, patient_id)
        references public.appointments (id, clinic_id, doctor_id, patient_id)
);

create table public.medical_records (
    id uuid primary key default gen_random_uuid(),
    appointment_id uuid not null,
    clinic_id uuid not null,
    doctor_id uuid not null,
    patient_id uuid not null,
    title text not null check (length(btrim(title)) > 0),
    notes text,
    storage_object_path text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check (nullif(btrim(notes), '') is not null or nullif(btrim(storage_object_path), '') is not null),
    foreign key (appointment_id, clinic_id, doctor_id, patient_id)
        references public.appointments (id, clinic_id, doctor_id, patient_id)
);

create table public.notifications (
    id uuid primary key default gen_random_uuid(),
    clinic_id uuid not null references public.clinics (id),
    user_id uuid not null references public.users (id),
    message text not null check (length(btrim(message)) > 0),
    read_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table public.subscriptions (
    id uuid primary key default gen_random_uuid(),
    clinic_id uuid not null references public.clinics (id),
    plan_code text not null check (length(btrim(plan_code)) > 0),
    status public.subscription_status not null,
    razorpay_subscription_id text unique,
    period_start timestamptz not null,
    period_end timestamptz not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check (isfinite(period_start) and isfinite(period_end) and period_start < period_end)
);

create index clinic_staff_user_idx on public.clinic_staff (user_id, role);
create index doctors_specialization_idx on public.doctors (specialization_id);
create index doctor_schedules_doctor_time_idx on public.doctor_schedules (doctor_id, clinic_id, starts_at);
create index payments_clinic_created_idx on public.payments (clinic_id, created_at desc);
create index payments_patient_created_idx on public.payments (patient_id, created_at desc);
create index clinic_permissions_patient_lookup_idx on public.clinic_permissions (patient_id, clinic_id, expires_at desc);
create index appointments_clinic_time_idx on public.appointments (clinic_id, starts_at);
create index appointments_doctor_time_idx on public.appointments (doctor_id, clinic_id, starts_at);
create index appointments_patient_time_idx on public.appointments (patient_id, starts_at);
create index appointments_schedule_idx on public.appointments (schedule_id);
create index appointments_permission_idx on public.appointments (clinic_permission_id);
create index prescriptions_patient_idx on public.prescriptions (patient_id, created_at desc);
create index prescriptions_encounter_idx on public.prescriptions (appointment_id);
create index medical_records_patient_idx on public.medical_records (patient_id, created_at desc);
create index medical_records_encounter_idx on public.medical_records (appointment_id);
create index notifications_recipient_idx on public.notifications (user_id, created_at desc);
create index notifications_clinic_idx on public.notifications (clinic_id);
create index subscriptions_clinic_period_idx on public.subscriptions (clinic_id, period_end desc);

create function mediconnect_private.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
    new.updated_at := clock_timestamp();
    return new;
end;
$$;

do $$
declare
    table_name text;
begin
    foreach table_name in array array[
        'users', 'user_roles', 'clinics', 'clinic_staff', 'doctors', 'specializations',
        'patients', 'doctor_schedules', 'appointments', 'payments', 'clinic_permissions',
        'prescriptions', 'medical_records', 'notifications', 'subscriptions'
    ] loop
        execute format('alter table public.%I enable row level security', table_name);
        execute format('revoke all on public.%I from public, anon, authenticated, service_role', table_name);
        execute format('create trigger set_updated_at before update on public.%I '
            'for each row execute function mediconnect_private.set_updated_at()', table_name);
    end loop;
end;
$$;

revoke all on function mediconnect_private.set_updated_at() from public, anon, authenticated, service_role;

commit;
