begin;

-- PostgREST can filter visible patients by visible appointments through this relationship.
alter table public.appointments add constraint appointments_patient_id_fkey
    foreign key (patient_id) references public.patients (id);

create policy clinics_read_assigned_staff on public.clinics for select to authenticated
    using (exists (
        select 1 from public.clinic_staff s
        where s.clinic_id = clinics.id and s.user_id = (select auth.uid()) and s.is_active
    ));

notify pgrst, 'reload schema';
commit;
