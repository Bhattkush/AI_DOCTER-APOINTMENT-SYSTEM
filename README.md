# MediConnect AI

MediConnect AI is a healthcare SaaS monorepo with a role-based React website, an Expo patient app, and a shared FastAPI backend. The API integrates with Supabase Auth, PostgreSQL, and Razorpay.

## Repository layout

```text
backend/
  app/
    api/              Versioned routers and Pydantic schemas
    core/             Settings and sanitized API error handling
    integrations/     Supabase Auth, PostgreSQL Data API, and Razorpay clients
    main.py           FastAPI app and middleware
  .env.example
  requirements.txt
  tests/              HTTP tests with simulated provider responses
frontend/
  src/                React and TypeScript dashboards, API client, and styles
  .env.example
  package.json
  vite.config.js
mobile/
  App.js              React Native patient starter screen
  index.js            Expo entry point
  app.json           Expo app configuration
  .env.example
  package.json
supabase/
  migrations/         Schema, row-level policies, booking and payment functions
  seed.sql            Synthetic development fixtures
  README.md           SQL Editor setup and database access rules
```

## Architecture

| Component | Responsibility |
| --- | --- |
| React + Vite + Tailwind | Browser workspace for Super Admins, Clinic Admins, and Doctors |
| Expo + React Native | Patient experience on Android and iOS |
| FastAPI | Versioned API, clinic and role authorization, and server-side workflows |
| Supabase Auth + PostgreSQL | User identities, clinic-scoped data, and row-level access policies. Booking and payment activation have separate database entry points. |
| Razorpay | Payment order creation and signed webhook processing through the API |
| AI services | Voice appointment requests and medical document summaries handled through backend integrations |

Clients send Supabase access tokens to FastAPI for authenticated operations. The backend passes the user's session to PostgreSQL through Supabase's Data API, so row-level security governs reads and writes. Keep secret credentials in the backend environment. `VITE_` and `EXPO_PUBLIC_` values are embedded in client bundles. [Supabase API key guidance](https://supabase.com/docs/guides/getting-started/api-keys)

See [database setup](supabase/README.md) for the migration order, SQL Editor instructions, and development fixtures.

## Run locally

Use Python 3.11 or later. For both JavaScript apps, use Node.js 22.13+ on the Node 22 line or Node.js 24.3+ on the Node 24 line. Each JavaScript app manages its own npm dependencies. The commands below use PowerShell and start from the repository root in separate terminals. [Vite requirements](https://vite.dev/guide/) · [Expo SDK 58 release notes](https://expo.dev/changelog/sdk-58)

### FastAPI backend

```powershell
cd backend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Apply any pending [Supabase migrations](supabase/README.md#apply-the-migrations-in-supabase-sql-editor), including the fourth migration for backend workflows and the fifth for scoped portal directories. In `backend/.env`, set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. Add `SUPABASE_SECRET_KEY`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` to test payment endpoints. Use Razorpay Test Mode during development.

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --no-access-log
```

From a separate terminal, check the process is running.

```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/v1/health
```

Open [Swagger UI](http://127.0.0.1:8000/docs). Use `POST /api/v1/auth/login` with a development Supabase Auth account, then enter the returned `access_token` under **Authorize**. A new patient can register through `POST /api/v1/auth/register`, complete any required email confirmation, sign in, and then call `PUT /api/v1/patients/me`. Staff accounts and clinic memberships are provisioned separately by a trusted administrator. The health endpoint can run with blank credentials. Set `CORS_ORIGINS` to a JSON array if your browser origin changes.

List endpoints accept `limit` (default `20`, maximum `100`) and `offset`. They return `items`, `limit`, `offset`, and `has_more`. Use Swagger for resource-specific filters. Errors follow `{"error":{"code":"...","message":"..."}}`. The app sends `Cache-Control: no-store` and suppresses access logs and upstream diagnostics. Keep request-body and credential logging disabled in any reverse proxy or monitoring agent.

**Booking and payments.** Create a checkout with `POST /api/v1/payments/orders`, providing the clinic UUID and a client-generated `checkout_request_id` UUID. Reuse that UUID to retry the same purchase. A pending order does not grant access. The server verifies checkout proof at `/api/v1/payments/verify` or a signed `payment.captured` webhook at `/api/v1/payments/webhook` and independently checks capture through the Razorpay API. Only then can PostgreSQL issue the ₹100, 15-day clinic permission. Book with `POST /api/v1/appointments` using offset-aware times and a schedule UUID. An inactive or missing clinic permission returns `403`, and an overlapping booking returns `409`. An authorized participant or clinic admin can cancel an upcoming appointment. Refund and dispute handling are outside this API workflow. [Razorpay payment verification](https://razorpay.com/docs/api/payments/fetch-with-id/) · [Webhook signing](https://razorpay.com/docs/webhooks/validate-test/)

Run the backend HTTP tests from `backend/`.

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

The tests use simulated provider responses. The [database tests](supabase/README.md#seed-development-data) exercise PostgreSQL policies and workflows with disposable development data.

### React clinic portal

```powershell
cd frontend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm ci
npm run dev
```

Start FastAPI, open `http://localhost:5173`, and sign in with a Supabase staff account that has the appropriate application role and, for clinic staff, an active membership. To set up your first account in a hosted development project, follow the [hosted login instructions](supabase/README.md#create-a-hosted-development-login). The [development seed](supabase/README.md#seed-development-data) uses separate test fixtures. `VITE_API_URL` in `frontend/.env` points to the FastAPI origin. Supabase credentials belong in `backend/.env`.

Super Admins can create clinics in **Clinic settings**, then open **Staff management** to create Doctor, Clinic Staff, or Clinic Admin logins. Supply the staff member's email, mobile number, and initial password. Share the credentials privately from the creation dialog. Clinic Staff can coordinate bookings and see patient directory entries for their assigned clinic. Doctors and staff use the shared web sign-in and can edit their own profile in **Account settings**. The [database and staff email guide](supabase/README.md#staff-email-setup) covers migrations, optional doctor self-registration, and password recovery.

Clinic Admins can manage their clinic settings, doctors, appointments, and availability, and review their patients, payments, and booking permissions. Doctors can view assigned encounters and patients, manage availability, cancel upcoming appointments, and issue prescriptions. Dashboard metrics use the visible API results for the selected clinic and reporting month. Patient checkout and new appointment booking use the patient API workflow.

The header supports **Light**, **Dark**, and **System** preferences. Press **Ctrl+K** or **⌘K** to search the current workspace. Account settings include a password change that verifies the current password first.

The [workspace reporting migration](supabase/migrations/20261122000700_workspace_reporting.sql) adds an aggregate of verified appointment booking fees for Super Admins and an authorized directory for Clinic Admins. Individual payment rows remain clinic-scoped. Subscription management covers platform records. Razorpay-linked plans are read-only in the portal, and subscription revenue needs a billing ledger. Doctors can enter and review medical notes for their assigned encounters.

Run `npm run build` to type-check and build the production bundle.

### Expo patient app

```powershell
cd mobile
Copy-Item .env.example .env
npm ci
npm start
```

Open the app in Expo Go for SDK 58. With a configured Android emulator, press `a` in the Expo terminal. With an iOS simulator on macOS, press `i`. On Windows, use `npm.cmd` if PowerShell blocks `npm.ps1`.

The [patient app guide](mobile/README.md) covers device networking, migration setup, Expo Go, and native Razorpay, voice, and push configuration.
