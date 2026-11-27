# MediConnect AI database

## Apply the migrations in Supabase SQL Editor

1. Open a disposable development Supabase project in the Dashboard and confirm the project name. Use a database with no conflicting MediConnect tables.
2. Open **SQL Editor → New query**. Copy the complete contents of [20261122000100_create_schema.sql](migrations/20261122000100_create_schema.sql) into the editor and select **Run**. This creates the schema, constraints, indexes, and tables with RLS enabled.
3. Repeat in a new query for [20261122000200_access_policies.sql](migrations/20261122000200_access_policies.sql), [20261122000300_booking_and_payment.sql](migrations/20261122000300_booking_and_payment.sql), [20261122000400_backend_workflows.sql](migrations/20261122000400_backend_workflows.sql), and [20261122000500_portal_scope.sql](migrations/20261122000500_portal_scope.sql), in that order. Each file runs in a transaction. Apply each migration once per database. If migrations are already applied, start with the first pending one.
4. Apply [20261122000600_staff_accounts.sql](migrations/20261122000600_staff_accounts.sql) for the Super Admin staff roster, account creation, and clinic access controls.
5. Apply [20261122000700_workspace_reporting.sql](migrations/20261122000700_workspace_reporting.sql) for the clinic staff directory and guarded platform booking totals.
6. Apply [20261122000800_patient_mobile.sql](migrations/20261122000800_patient_mobile.sql) for filtered appointment availability, voice quotas, push-device registration, and patient appointment notices.
7. Run [20261123000850_clinic_staff_role.sql](migrations/20261123000850_clinic_staff_role.sql) in its own query and let it commit. Then run [20261123000900_staff_management.sql](migrations/20261123000900_staff_management.sql) for staff profiles, clinic-scoped coordination, archived memberships, and doctor registration review. Existing staff, patients, and appointments keep their existing relationships.
8. Use **Table Editor** or **Database → Policies** to inspect the schema and policies. Queries run as the SQL Editor owner can see privileged data. Verify client access separately with signed-in test accounts.

## Staff email setup

Set `STAFF_PORTAL_URL` in `backend/.env` to the portal URL, including its trailing slash. Add that exact URL to the Supabase Auth redirect allow list. Use HTTPS for a hosted portal. Enable **Confirm email** and configure email delivery before enabling doctor self-registration in Staff Management. Supabase sends the existing signup confirmation email. The verified doctor gains access when a Super Admin reviews the application and assigns a clinic. [Supabase password authentication](https://supabase.com/docs/guides/auth/passwords)

In **Authentication → Email Templates → Reset password**, point the email button to the portal with the one-time recovery proof in the URL fragment.

```html
<a href="{{ .RedirectTo }}#reset-password?token_hash={{ .TokenHash }}">Reset your password</a>
```

The web portal keeps the proof in memory and the API exchanges it through Supabase Auth. Send a test recovery email after configuring SMTP and the template. [Supabase Auth email templates](https://supabase.com/docs/guides/auth/auth-email-templates)

The optional staff photo field stores an HTTPS URL. View, edit, and archive actions are limited to Super Admins. A staff member can edit their own contact/profile fields from **Account settings**.

Keep a record of the applied migration versions. SQL Editor execution bypasses the CLI migration history, so reconcile that history before adopting a linked CLI or Git-based workflow. [Supabase Database](https://supabase.com/docs/guides/database/overview) · [Migration history and schema drift](https://supabase.com/kb/troubleshooting/branch-in-migrations-failed-status)

## Create a hosted development login

In the same Supabase project used by `backend/.env`, open **Authentication → Users → Add user → Create new user**. Use a real email address you control, choose a password privately, and select **Auto Confirm User** if offered. Otherwise, complete email confirmation. Supabase Auth can reject example and test domains such as `example.test`. [Supabase Auth error codes](https://supabase.com/docs/guides/auth/debugging/error-codes)

To give your own confirmed account the **Super Admin** role in a disposable development project, copy its **User UID** from Authentication and run this in the SQL Editor. Replace `REPLACE_WITH_YOUR_USER_UID` with your own UID.

```sql
do $$
declare
    staff_id uuid := 'REPLACE_WITH_YOUR_USER_UID';
begin
    if not exists (
        select 1 from auth.users where id = staff_id and email_confirmed_at is not null
    ) then
        raise exception 'Use the UID of a confirmed Auth user in this project';
    end if;

    insert into public.users (id, display_name) values (staff_id, 'Development Admin')
    on conflict (id) do nothing;

    insert into public.user_roles (user_id, role) values (staff_id, 'super_admin')
    on conflict (user_id, role) do nothing;
end;
$$;
```

Sign in to the portal with the email and password from Authentication. This single-account setup is sufficient to open the Super Admin dashboard.

## Seed development data

The seed below expects these synthetic Auth accounts in a disposable test database. It looks up Auth IDs by email, then creates app profiles and roles. For hosted development, where Supabase may reject `example.test`, use the hosted login instructions above. To load fixtures with hosted accounts, replace the fixture emails in the seed and both SQL test scripts consistently with real test addresses you control.

| Test email | Role |
| --- | --- |
| `mc-platform-admin@example.test` | Super Admin |
| `mc-clinic-a-admin@example.test` | Clinic A admin |
| `mc-clinic-b-admin@example.test` | Clinic B admin |
| `mc-doctor-a@example.test` | Clinic A doctor |
| `mc-doctor-b@example.test` | Clinic B doctor |
| `mc-patient-a@example.test` | Patient A |
| `mc-patient-b@example.test` | Patient B |

In **SQL Editor → New query**, run the complete [seed.sql](seed.sql) as the project database owner. The seed adds synthetic encounters, records, and notifications in two clinics, clinic subscriptions, and simulated verified orders for both patients. Patient A also has a pending Clinic B order for testing. The script aborts if an expected Auth user is missing. Use it only in development because it assigns elevated app roles and simulates verified payments. It can be rerun against an intact fixture set. Existing fixture timestamps stay fixed.

Run [tests/smoke.sql](tests/smoke.sql) and [tests/backend_workflows.sql](tests/backend_workflows.sql) separately in the SQL Editor immediately after seeding a clean development project. They check role access, booking and cancellation, payment activation, and scoped writes. Each script rolls back its changes.

## Access model

| Actor | Access |
| --- | --- |
| Anonymous | No application table or booking RPC access |
| Signed-in users | Active clinic and doctor directory, specializations, and open availability. Users see their own identity, roles, applicable memberships, and notifications. |
| Patient | Own patient profile, appointments, payments, clinic permissions, prescriptions, and medical records |
| Doctor | Own appointments while active in the clinic. Patient profiles and clinical records require an assigned, confirmed or completed encounter. Clinical access is limited to records attached to that encounter. |
| Clinic Admin | Staff, doctor schedules, appointment operations, relevant patient profile rows, payments, booking permissions, and subscriptions in actively managed clinics |
| Super Admin | Platform-wide clinic and subscription reads. Clinical rows, appointments, patient profiles, and individual payments require a separate applicable role or relationship. |

The application uses `public.users.id = auth.users.id`. Signed-in patients can create their own application profile through `upsert_patient_profile`. Trusted staff onboarding assigns staff roles and clinic memberships. Scoped catalog, scheduling, clinical, and notification writes use the caller's session and RLS. Payment registration and activation use the backend-only `service_role`, which bypasses RLS. Clinical document paths in this schema are metadata. Set up private Storage and separately authorized download access when adding uploads. [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)

## Booking and payment contract

1. FastAPI authenticates the patient, validates the target clinic, creates a Razorpay order for `10000` paise in `INR`, and registers it in `public.payments`. The database creates a pending payment with the fixed price and currency. A client-generated `checkout_request_id` lets the backend return the existing order on retry.
2. FastAPI validates the Razorpay webhook signature on the raw payload, or verifies a checkout callback server-side and fetches the payment from Razorpay. It checks the payment is captured and that Razorpay's order ID, amount, and currency match the stored order. Only then does it call `activate_clinic_permission(order_id, payment_id, captured_amount_paise, captured_currency)` with backend credentials. A client-supplied payment result alone cannot activate access. [Razorpay webhook verification](https://razorpay.com/docs/webhooks/validate-test/) · [Razorpay fetch payment API](https://razorpay.com/docs/api/payments/fetch-with-id/)
3. The activation RPC locks the order and atomically records verification and creates its clinic permission. It returns the existing permission on retry with the same captured payment. One provider payment ID cannot unlock multiple orders. Access begins at database verification and lasts exactly 360 hours, with the expiration instant excluded. Each verified purchase creates its own 15-day window.
4. Call `book_appointment(target_schedule_id, requested_start, requested_end)` using the patient's Supabase session. The database derives the patient and clinic, checks the current permission and open schedule, and returns the appointment UUID. The 15-day window controls when the patient can make a booking. An appointment may take place later if an open schedule allows it.

Appointment ranges use `[start, end)`, so adjacent bookings are allowed. GiST exclusion constraints prevent overlapping non-cancelled appointments for the same doctor or patient, including across clinics. Cancelling an appointment releases its slot, and the closed appointment cannot be reopened. The booking RPC returns SQLSTATE `23P01` on a slot conflict. A backend API can map that to HTTP `409`. [PostgreSQL range exclusions](https://www.postgresql.org/docs/17/rangetypes.html#RANGETYPES-CONSTRAINT)
