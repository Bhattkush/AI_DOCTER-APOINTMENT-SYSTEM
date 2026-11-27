import asyncio
import hmac
import json
import unittest

import httpx

from app.core.config import Settings
from app.main import create_app

BASE = "/api/v1"
USER = "10000000-0000-4000-8000-000000000001"
CLINIC = "10000000-0000-4000-8000-000000000002"
DOCTOR = "10000000-0000-4000-8000-000000000003"
PATIENT = "10000000-0000-4000-8000-000000000004"
SCHEDULE = "10000000-0000-4000-8000-000000000005"
APPOINTMENT = "10000000-0000-4000-8000-000000000006"
PAYMENT = "10000000-0000-4000-8000-000000000007"
PERMISSION = "10000000-0000-4000-8000-000000000008"
REQUEST_ID = "10000000-0000-4000-8000-000000000009"
ORDER = "order_Demo123"
PAYMENT_ID = "pay_Demo123"
START = "2027-12-01T09:00:00+00:00"
END = "2027-12-01T09:30:00+00:00"
TOKEN = {"Authorization": "Bearer user-session"}
CHECKOUT_SECRET = "local-checkout-test"
WEBHOOK_SECRET = "local-webhook-test"


def make_row(row_id, **values):
    return {"id": row_id, "created_at": START, "updated_at": START, **values}


class ApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        asyncio.get_running_loop().set_debug(False)
        self.settings = Settings(
            _env_file=None, supabase_url="https://supabase.example.test",
            supabase_publishable_key="sb_publishable_local_test", supabase_secret_key="sb_secret_local_test",
            razorpay_key_id="rzp_test_local", razorpay_key_secret=CHECKOUT_SECRET,
            razorpay_webhook_secret=WEBHOOK_SECRET,
        )
        self.requests = []
        self.handlers = {}
        app = create_app(self.settings, transport=httpx.MockTransport(self.upstream))
        await self.enterAsyncContext(app.router.lifespan_context(app))
        self.client = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver",
        ))

    def upstream(self, request):
        self.requests.append(request)
        result = self.handlers.get((request.method, request.url.path))
        if request.url.path == "/auth/v1/user" and result is None:
            if request.headers.get("Authorization") != TOKEN["Authorization"]:
                return httpx.Response(401, json={"message": "provider diagnostic"})
            return httpx.Response(200, json={"id": USER, "email": "patient@example.test"})
        if callable(result):
            return result(request)
        if result is not None:
            status, data = result
            return httpx.Response(status, json=data)
        self.fail(f"Unexpected upstream call to {request.method} {request.url.path}")

    def given(self, method, path, status, data):
        self.handlers[method, path] = (status, data)

    def signature(self, data, secret=CHECKOUT_SECRET):
        return hmac.digest(secret.encode(), data, "sha256").hex()

    def appointment(self, status="confirmed"):
        return make_row(
            APPOINTMENT, clinic_id=CLINIC, doctor_id=DOCTOR, patient_id=PATIENT, schedule_id=SCHEDULE,
            clinic_permission_id=PERMISSION, starts_at=START, ends_at=END, status=status,
        )

    def payment(self, status="pending"):
        return make_row(
            PAYMENT, clinic_id=CLINIC, patient_id=PATIENT, razorpay_order_id=ORDER,
            razorpay_payment_id=PAYMENT_ID if status == "verified" else None, amount_paise=10000,
            currency="INR", status=status, verified_at=START if status == "verified" else None,
        )

    def permission(self):
        return make_row(
            PERMISSION, clinic_id=CLINIC, patient_id=PATIENT, payment_id=PAYMENT, granted_at=START,
            expires_at="2027-12-16T09:00:00+00:00",
        )

    async def test_development_booking_access_has_no_payment(self):
        permission = {**self.permission(), "payment_id": None, "development_test": True}
        self.given("GET", "/rest/v1/clinic_permissions", 200, [permission])
        response = await self.client.get(f"{BASE}/clinic-permissions?active_only=true", headers=TOKEN)
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.json()["items"][0]["payment_id"])

    def given_order(self):
        self.given("GET", "/rest/v1/patients", 200, [{"id": PATIENT}])
        self.given("GET", "/rest/v1/payments", 200, [self.payment()])

    def checkout_proof(self):
        return {
            "razorpay_order_id": ORDER, "razorpay_payment_id": PAYMENT_ID,
            "razorpay_signature": self.signature(f"{ORDER}|{PAYMENT_ID}".encode()),
        }

    def provider_payment(self, **fields):
        return {
            "id": PAYMENT_ID, "order_id": ORDER, "amount": 10000, "currency": "INR",
            "status": "captured", "captured": True, "amount_refunded": 0, **fields,
        }

    async def test_health_and_swagger_expose_all_resource_groups(self):
        self.assertEqual((await self.client.get(f"{BASE}/health")).json(), {"status": "ok"})
        schema = (await self.client.get("/openapi.json")).json()
        for path in (
            "auth/login", "clinics", "doctors", "specializations", "patients", "doctor-schedules",
            "appointments", "payments", "clinic-permissions", "prescriptions", "medical-records", "notifications",
        ):
            self.assertIn(f"{BASE}/{path}", schema["paths"])
        self.assertEqual(schema["components"]["securitySchemes"]["HTTPBearer"]["scheme"], "bearer")

    async def test_login_passes_credentials_to_supabase_and_returns_only_session(self):
        session = {"access_token": "session", "refresh_token": "refresh", "expires_in": 3600, "token_type": "bearer"}
        self.given("POST", "/auth/v1/token", 200, {**session, "user": {"email": "private@example.test"}})
        response = await self.client.post(f"{BASE}/auth/login", json={"email": "test@example.test", "password": "example"})
        self.assertEqual(response.json(), session)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(self.requests[0].url.params["grant_type"], "password")
        self.assertEqual(json.loads(self.requests[0].content)["password"], "example")

    async def test_protected_endpoints_require_valid_user_session(self):
        for headers in ({}, {"Authorization": "Bearer invalid"}):
            with self.subTest(headers=headers):
                response = await self.client.get(f"{BASE}/medical-records", headers=headers)
                self.assertEqual(response.status_code, 401)
                self.assertEqual(response.json()["error"]["code"], "authentication_required")
                self.assertEqual(response.headers["WWW-Authenticate"], "Bearer")
        self.assertTrue(all(req.url.path == "/auth/v1/user" for req in self.requests))

    async def test_mobile_slots_use_patient_session_and_page_with_lookahead(self):
        self.given("GET", "/rest/v1/patients", 200, [{"id": PATIENT}])
        slot = {"schedule_id": SCHEDULE, "starts_at": START, "ends_at": END}
        self.given("POST", "/rest/v1/rpc/patient_available_slots", 200, [slot, slot])
        response = await self.client.get(f"{BASE}/patient-mobile/doctors/{DOCTOR}/slots?limit=1&days=7", headers=TOKEN)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["has_more"])
        self.assertEqual(response.json()["items"][0]["schedule_id"], SCHEDULE)
        self.assertEqual(self.requests[-1].headers["Authorization"], TOKEN["Authorization"])
        self.assertEqual(json.loads(self.requests[-1].content),
            {"target_doctor": DOCTOR, "horizon_days": 7, "page_size": 2, "page_offset": 0})

    async def test_mobile_slots_require_patient_profile(self):
        self.given("GET", "/rest/v1/patients", 200, [])
        response = await self.client.get(f"{BASE}/patient-mobile/doctors/{DOCTOR}/slots", headers=TOKEN)
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "patient_profile_required")

    async def test_mobile_push_registration_and_revocation_are_scoped_to_actor(self):
        self.settings.expo_push_enabled = True
        self.given("GET", "/rest/v1/patients", 200, [{"id": PATIENT}])
        self.given("POST", "/rest/v1/patient_push_devices", 204, None)
        self.given("DELETE", "/rest/v1/patient_push_devices", 204, None)
        body = {"expo_token": "ExponentPushToken[test_device_token]"}
        response = await self.client.put(f"{BASE}/patient-mobile/push-device", json=body, headers=TOKEN)
        self.assertEqual(response.status_code, 204)
        self.assertEqual(json.loads(self.requests[-1].content), {"user_id": USER, **body})
        response = await self.client.request("DELETE", f"{BASE}/patient-mobile/push-device", json=body, headers=TOKEN)
        self.assertEqual(response.status_code, 204)
        self.assertEqual(self.requests[-1].url.params["user_id"], f"eq.{USER}")

    async def test_mobile_voice_requires_quota_and_valid_audio(self):
        self.settings.ai_voice_api_key = Settings(_env_file=None, ai_voice_api_key="test-speech").ai_voice_api_key
        self.given("GET", "/rest/v1/patients", 200, [{"id": PATIENT}])
        self.given("POST", "/rest/v1/rpc/take_patient_voice_quota", 200, False)
        headers = {**TOKEN, "Content-Type": "audio/mp4"}
        endpoint = f"{BASE}/patient-mobile/voice-search"
        invalid = await self.client.post(endpoint, headers=headers, content=b"invalid")
        self.assertEqual(invalid.status_code, 422)
        denied = await self.client.post(endpoint, headers=headers, content=b"\0\0\0\x0cftypM4A ")
        self.assertEqual(denied.status_code, 429)
        self.given("POST", "/rest/v1/rpc/take_patient_voice_quota", 200, True)
        self.given("POST", "/v1/audio/transcriptions", 200, {"text": "  Find a clinic  "})
        done = await self.client.post(endpoint, headers=headers, content=b"\0\0\0\x0cftypM4A ")
        self.assertEqual(done.json(), {"text": "Find a clinic"})

    async def test_directory_search_preserves_scope_and_escapes_like_wildcards(self):
        self.given("GET", "/rest/v1/doctors", 200, [])
        result = await self.client.get(f"{BASE}/doctors", headers=TOKEN, params={
            "q": "Dr. A_%", "clinic_id": CLINIC, "is_active": "true",
        })
        self.assertEqual(result.status_code, 200)
        filters = self.requests[-1].url.params
        self.assertEqual(filters["display_name"], "ilike.*Dr*A*")
        self.assertEqual(filters["clinic_id"], f"eq.{CLINIC}")
        self.assertEqual(filters["is_active"], "eq.true")

    async def test_patient_profile_uses_authenticated_identity(self):
        self.given("POST", "/rest/v1/rpc/upsert_patient_profile", 200, PATIENT)
        self.given("GET", "/rest/v1/patients", 200, [make_row(PATIENT, display_name="Example Patient")])
        response = await self.client.put(f"{BASE}/patients/me", headers=TOKEN, json={"display_name": " Example Patient "})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["id"], PATIENT)
        self.assertEqual(json.loads(self.requests[-2].content), {"patient_name": "Example Patient"})

    def allow_staff_administration(self):
        self.given("GET", "/rest/v1/user_roles", 200, [{"role": "super_admin"}])
        self.given("GET", "/rest/v1/clinics", 200, [{"id": CLINIC}])

    def staff_body(self):
        return {"role": "clinic_admin", "clinic_id": CLINIC, "display_name": "Clinic Staff", "email": "staff@example.test",
            "contact_phone": "+919000000001", "initial_password": "FixturePass9!", "confirm_password": "FixturePass9!"}

    async def test_platform_revenue_requires_admin_and_is_aggregate_only(self):
        self.given("GET", "/rest/v1/user_roles", 200, [])
        blocked = await self.client.get(f"{BASE}/reports/platform-bookings?month=2027-12-01", headers=TOKEN)
        self.assertEqual(blocked.status_code, 403)
        self.allow_staff_administration()
        self.given("POST", "/rest/v1/rpc/platform_booking_totals", 200, {"verified_paise": 10000, "verified_count": 1})
        response = await self.client.get(f"{BASE}/reports/platform-bookings?month=2027-12-01", headers=TOKEN)
        self.assertEqual(response.json(), {"verified_paise": 10000, "verified_count": 1})
        self.assertEqual(self.requests[-1].headers["Authorization"], TOKEN["Authorization"])
        self.assertEqual(json.loads(self.requests[-1].content), {"report_month": "2027-12-01"})

    async def test_clinic_staff_uses_scoped_rpc_without_admin_key(self):
        self.given("POST", "/rest/v1/rpc/clinic_staff_directory", 403, {"code": "42501"})
        denied = await self.client.get(f"{BASE}/clinics/{CLINIC}/staff", headers=TOKEN)
        self.assertEqual(denied.status_code, 403)
        self.given("POST", "/rest/v1/rpc/clinic_staff_directory", 200, [{"id": PERMISSION, "role": "doctor", "is_active": True,
            "display_name": "Doctor Fixture", "doctor_id": DOCTOR, "doctor_active": True, "email": "private@example.test"}])
        response = await self.client.get(f"{BASE}/clinics/{CLINIC}/staff?limit=1", headers=TOKEN)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertNotIn("email", response.json()["items"][0])
        self.assertEqual(json.loads(self.requests[-1].content), {"target_clinic": CLINIC, "page_size": 2, "page_offset": 0})
        self.assertEqual(self.requests[-1].headers["apikey"], "sb_publishable_local_test")

    async def test_clinic_revenue_filters_verified_payment_time(self):
        self.given("GET", "/rest/v1/payments", 200, [])
        result = await self.client.get(f"{BASE}/payments", headers=TOKEN, params={
            "status": "verified", "clinic_id": CLINIC, "verified_from": START, "verified_before": END})
        self.assertEqual(result.status_code, 200, result.text)
        query = self.requests[-1].url.params
        self.assertEqual(query["status"], "eq.verified")
        self.assertEqual(query["and"], f"(verified_at.gte.{START},verified_at.lt.{END})")

    async def test_provider_subscription_cannot_be_changed_through_portal(self):
        self.allow_staff_administration()
        linked = make_row(REQUEST_ID, clinic_id=CLINIC, plan_code="clinic", status="active",
            period_start=START, period_end=END, razorpay_subscription_id="sub_fixture")
        self.given("GET", "/rest/v1/subscriptions", 200, [linked])
        body = {"plan_code": "clinic", "status": "cancelled", "starts_at": START, "ends_at": END}
        response = await self.client.patch(f"{BASE}/subscriptions/{REQUEST_ID}", headers=TOKEN, json=body)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["error"]["code"], "provider_managed_subscription")
        self.assertFalse(any(req.method == "PATCH" for req in self.requests))

    async def test_password_change_rejects_incorrect_current_password(self):
        self.given("POST", "/auth/v1/token", 400, {"error_code": "invalid_credentials"})
        response = await self.client.put(f"{BASE}/auth/password", headers=TOKEN,
            json={"current_password": "wrong", "new_password": "valid-new-for-test"})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["error"]["code"], "current_password_incorrect")

    async def test_password_change_reauthenticates_and_uses_own_fresh_token(self):
        self.given("GET", "/auth/v1/user", 200, {"id": USER, "email": "person@example.test"})
        self.given("POST", "/auth/v1/token", 200, {"access_token": "fresh", "refresh_token": "refresh", "expires_in": 3600, "token_type": "bearer"})
        self.given("PUT", "/auth/v1/user", 200, {"id": USER})
        self.given("POST", "/auth/v1/logout", 204, None)
        response = await self.client.put(f"{BASE}/auth/password", headers=TOKEN,
            json={"current_password": "current-for-test", "new_password": "different-for-test"})
        self.assertEqual(response.status_code, 204, response.text)
        self.assertEqual(self.requests[-2].headers["Authorization"], "Bearer fresh")
        self.assertEqual(self.requests[-1].url.params["scope"], "local")

    async def test_clinic_user_cannot_make_staff_accounts(self):
        self.given("GET", "/rest/v1/user_roles", 200, [])
        response = await self.client.post(f"{BASE}/admin/staff", headers=TOKEN, json=self.staff_body())
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "super_admin_required")
        self.assertEqual(self.requests[-1].url.params["role"], "eq.super_admin")
        self.assertTrue(all("/admin/users" not in req.url.path for req in self.requests))

    async def test_super_admin_can_provision_a_doctor_and_get_initial_credentials(self):
        self.allow_staff_administration()
        self.given("GET", "/rest/v1/specializations", 200, [{"id": REQUEST_ID}])
        self.given("POST", "/auth/v1/admin/users", 200, {"id": PATIENT})
        self.given("POST", "/rest/v1/rpc/admin_create_staff_profile", 200, PERMISSION)
        body = {**self.staff_body(), "role": "doctor", "specialization_id": REQUEST_ID}
        response = await self.client.post(f"{BASE}/admin/staff", headers=TOKEN, json=body)
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(response.json()["email"], body["email"])
        identity, provisioning = self.requests[-2:]
        self.assertEqual(identity.headers["apikey"], "sb_secret_local_test")
        self.assertEqual(json.loads(identity.content)["password"], response.json()["initial_password"])
        self.assertEqual(response.json()["initial_password"], body["initial_password"])
        args = json.loads(provisioning.content)
        self.assertEqual((args["actor_id"], args["target_clinic_id"], args["target_specialization_id"]), (USER, CLINIC, REQUEST_ID))
        self.assertNotIn("password", args)

    async def test_staff_roster_has_no_password_and_can_disable_a_membership(self):
        self.allow_staff_administration()
        self.given("POST", "/rest/v1/rpc/admin_staff_directory", 200, [make_row(
            PERMISSION, user_id=PATIENT, clinic_id=CLINIC, clinic_name="Fixture Clinic", display_name="Clinic Staff",
            email="staff@example.test", role="clinic_admin", is_active=True,
        )])
        roster = await self.client.get(f"{BASE}/admin/staff?role=clinic_admin&q=90001&status=active", headers=TOKEN)
        self.assertEqual(roster.status_code, 200, roster.text)
        self.assertNotIn("password", roster.text)
        self.assertEqual(json.loads(self.requests[-1].content)["role_filter"], "clinic_admin")
        self.assertEqual(json.loads(self.requests[-1].content)["search_text"], "90001")
        self.given("POST", "/rest/v1/rpc/admin_set_staff_active", 200, PERMISSION)
        change = await self.client.patch(f"{BASE}/admin/staff/{PERMISSION}", headers=TOKEN, json={"is_active": False})
        self.assertEqual(change.json(), {"id": PERMISSION, "is_active": False})

    async def test_super_admin_can_choose_initial_password_and_save_contact_number(self):
        self.allow_staff_administration()
        self.given("POST", "/auth/v1/admin/users", 200, {"id": PATIENT})
        self.given("POST", "/rest/v1/rpc/admin_create_staff_profile", 200, PERMISSION)
        body = {**self.staff_body(), "initial_password": "Sample passphrase 9!", "confirm_password": "Sample passphrase 9!",
            "contact_phone": "+919000000001", "qualification": "Clinical Operations"}
        response = await self.client.post(f"{BASE}/admin/staff", headers=TOKEN, json=body)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(response.json()["initial_password"], body["initial_password"])
        identity, provisioning = self.requests[-2:]
        sent = json.loads(identity.content)
        self.assertEqual(sent["password"], body["initial_password"])
        self.assertEqual(json.loads(provisioning.content)["details"]["contact_phone"], body["contact_phone"])
        self.assertEqual(json.loads(provisioning.content)["details"]["qualification"], body["qualification"])
        self.assertNotIn("phone", sent)
        self.assertNotIn("password", provisioning.content.decode())

    async def test_invalid_staff_password_is_rejected_without_echoing_or_creating_account(self):
        self.allow_staff_administration()
        for password in ("short", "é" * 37):
            response = await self.client.post(f"{BASE}/admin/staff", headers=TOKEN,
                json={**self.staff_body(), "initial_password": password})
            self.assertEqual(response.status_code, 422)
            self.assertNotIn(password, response.text)
        self.assertTrue(all("/auth/v1/admin/users" not in req.url.path for req in self.requests))

    async def test_provisioning_rejection_cleans_up_only_the_new_identity(self):
        self.allow_staff_administration()
        self.given("POST", "/auth/v1/admin/users", 200, {"id": PATIENT})
        self.given("POST", "/rest/v1/rpc/admin_create_staff_profile", 422, {"code": "23503"})
        self.given("DELETE", f"/auth/v1/admin/users/{PATIENT}", 200, {})
        response = await self.client.post(f"{BASE}/admin/staff", headers=TOKEN, json=self.staff_body())
        self.assertEqual(response.status_code, 422)
        self.assertTrue(self.requests[-1].url.path.endswith(PATIENT))
        self.assertEqual(self.requests[-1].method, "DELETE")
        self.assertNotIn("initial_password", response.text)

    async def test_duplicate_staff_email_never_creates_another_profile(self):
        self.allow_staff_administration()
        self.given("POST", "/auth/v1/admin/users", 422, {"error_code": "email_exists"})
        response = await self.client.post(f"{BASE}/admin/staff", headers=TOKEN, json=self.staff_body())
        self.assertEqual(response.status_code, 409)
        self.assertNotIn(self.staff_body()["initial_password"], response.text)
        self.assertFalse(any("admin_create_staff_profile" in request.url.path for request in self.requests))

    async def test_staff_cannot_archive_or_approve_other_staff(self):
        self.given("GET", "/rest/v1/user_roles", 200, [])
        archived = await self.client.delete(f"{BASE}/admin/staff/{PERMISSION}", headers=TOKEN)
        self.assertEqual(archived.status_code, 403)
        approval = await self.client.post(f"{BASE}/admin/doctor-registration/requests/{PERMISSION}/review",
            headers=TOKEN, json={"decision": "approved", "clinic_id": CLINIC})
        self.assertEqual(approval.status_code, 403)
        self.assertTrue(all("/rpc/admin_" not in request.url.path for request in self.requests))

    async def test_admin_can_archive_without_deleting_auth_or_patient_history(self):
        self.allow_staff_administration()
        self.given("POST", "/rest/v1/rpc/admin_archive_staff", 200, PERMISSION)
        response = await self.client.delete(f"{BASE}/admin/staff/{PERMISSION}", headers=TOKEN)
        self.assertEqual(response.status_code, 204)
        self.assertEqual(json.loads(self.requests[-1].content), {"membership_id": PERMISSION, "actor_id": USER})
        self.assertTrue(all(request.method != "DELETE" for request in self.requests))

    async def test_doctor_application_is_disabled_by_default_and_never_assigns_roles(self):
        self.given("POST", "/rest/v1/rpc/doctor_request_eligibility", 200, "disabled")
        application = {"email": "doctor@example.test", "display_name": "Potential Doctor",
            "contact_phone": "+919000000099", "password": "FixturePass9!", "confirm_password": "FixturePass9!"}
        endpoint = f"{BASE}/doctor-registration"
        self.assertEqual((await self.client.post(endpoint, json=application)).status_code, 403)
        self.given("POST", "/rest/v1/rpc/doctor_request_eligibility", 200, "available")
        self.given("GET", "/auth/v1/settings", 200, {"mailer_autoconfirm": False})
        self.given("POST", "/auth/v1/signup", 200, {"id": PATIENT, "identities": [{"id": REQUEST_ID}]})
        self.given("POST", "/rest/v1/rpc/submit_doctor_request", 200, PERMISSION)
        response = await self.client.post(endpoint, json=application)
        self.assertEqual(response.json(), {"status": "accepted"})
        self.assertEqual(response.status_code, 202)
        self.assertNotIn("password", json.loads(self.requests[-1].content))
        self.assertFalse(any("admin_create_staff_profile" in request.url.path for request in self.requests))
        self.given("POST", "/rest/v1/rpc/doctor_request_eligibility", 200, "existing")
        existing = await self.client.post(endpoint, json=application)
        self.assertEqual(existing.json(), response.json())
        self.assertTrue(self.requests[-1].url.path.endswith("doctor_request_eligibility"))

    async def test_confirmed_doctor_approval_is_scoped_to_selected_clinic(self):
        self.allow_staff_administration()
        path = "/rest/v1/rpc/admin_review_doctor_request"
        self.given("POST", path, 422, {"code": "PT422"})
        review = f"{BASE}/admin/doctor-registration/requests/{PERMISSION}/review"
        decision = {"decision": "approved", "clinic_id": CLINIC}
        response = await self.client.post(review, headers=TOKEN, json=decision)
        self.assertEqual(response.json()["error"]["code"], "doctor_email_unconfirmed")
        self.given("POST", path, 200, PERMISSION)
        self.given("GET", "/rest/v1/staff_registration_requests", 200, [make_row(PERMISSION, email="doctor@example.test",
            display_name="Potential Doctor", contact_phone="+919000000099", status="approved")])
        response = await self.client.post(review, headers=TOKEN, json=decision)
        self.assertEqual(response.json()["status"], "approved")
        self.assertEqual(json.loads(self.requests[-2].content)["target_clinic_id"], CLINIC)

    async def test_recovery_exchanges_recovery_proof_and_revokes_temporary_session(self):
        self.given("POST", "/auth/v1/recover", 400, {})
        requested = await self.client.post(f"{BASE}/auth/recovery", json={"email": "doctor@example.test"})
        self.assertEqual(requested.status_code, 202)
        path = f"{BASE}/auth/recovery/reset"
        body = {"token_hash": "fixture-token-hash", "password": "NewFixture9!", "confirm_password": "NewFixture9!"}
        self.given("POST", "/auth/v1/verify", 400, {})
        expired = await self.client.post(path, json=body)
        self.assertEqual(expired.json()["error"]["code"], "recovery_expired")
        self.given("POST", "/auth/v1/verify", 200, {
            "access_token": "one-time-recovery", "refresh_token": "recovery-refresh", "token_type": "bearer", "expires_in": 3600,
        })
        self.given("PUT", "/auth/v1/user", 200, {"id": USER})
        self.given("POST", "/auth/v1/logout", 204, None)
        changed = await self.client.post(path, json=body)
        self.assertEqual(changed.status_code, 204)
        verify, update, logout = self.requests[-3:]
        self.assertEqual(json.loads(verify.content)["type"], "recovery")
        self.assertEqual(update.headers["Authorization"], "Bearer one-time-recovery")
        self.assertEqual(logout.url.params["scope"], "local")

    async def test_account_returns_only_active_memberships_for_the_signed_in_user(self):
        self.given("GET", "/rest/v1/users", 200, [{"display_name": "Staff fixture"}])
        self.given("GET", "/rest/v1/user_roles", 200, [{"role": "doctor"}])
        self.given("GET", "/rest/v1/clinic_staff", 200, [{"clinic_id": CLINIC, "role": "doctor"}])
        self.given("GET", "/rest/v1/doctors", 200, [{"id": DOCTOR, "clinic_id": CLINIC}])
        response = await self.client.get(f"{BASE}/auth/me", headers=TOKEN)
        self.assertEqual(response.json()["memberships"], [{"clinic_id": CLINIC, "role": "doctor", "doctor_id": DOCTOR}])
        scoped = [req for req in self.requests if req.url.path.endswith(("/clinic_staff", "/doctors"))]
        for req in scoped:
            self.assertEqual(req.url.params["user_id"], f"eq.{USER}")
            self.assertEqual(req.url.params["is_active"], "eq.true")
            self.assertEqual(req.headers["Authorization"], TOKEN["Authorization"])

    async def test_portal_patient_directory_passes_clinic_doctor_and_encounter_filters(self):
        self.given("GET", "/rest/v1/patients", 200, [])
        response = await self.client.get(f"{BASE}/patients", headers=TOKEN, params={
            "clinic_id": CLINIC, "doctor_id": DOCTOR, "patient_ids": PATIENT, "q": "Example",
        })
        self.assertEqual(response.status_code, 200, response.text)
        query = self.requests[-1].url.params
        self.assertEqual(query["appointments.clinic_id"], f"eq.{CLINIC}")
        self.assertEqual(query["appointments.doctor_id"], f"eq.{DOCTOR}")
        self.assertEqual(query["appointments.status"], "in.(confirmed,completed)")
        self.assertEqual(query["appointments"], "not.is.null")
        self.assertEqual(query["id"], f"in.({PATIENT})")
        self.assertEqual(query["display_name"], "ilike.*Example*")

    async def test_calendar_filters_aware_date_ranges_and_sort_before_pagination(self):
        self.given("GET", "/rest/v1/appointments", 200, [self.appointment()])
        response = await self.client.get(f"{BASE}/appointments", headers=TOKEN, params={
            "clinic_id": CLINIC, "doctor_id": DOCTOR, "starts_from": START, "starts_before": END, "sort": "earliest",
        })
        self.assertEqual(response.status_code, 200, response.text)
        query = self.requests[-1].url.params
        self.assertEqual(query["order"], "starts_at.asc,id.asc")
        self.assertEqual(query["and"], f"(starts_at.gte.{START},starts_at.lt.{END})")
        invalid = await self.client.get(f"{BASE}/appointments", headers=TOKEN, params={"starts_from": END, "starts_before": START})
        self.assertEqual(invalid.status_code, 422)

    async def test_pagination_keeps_filters_and_uses_user_token(self):
        clinic = make_row(CLINIC, name="Clinic A", slug="clinic-a", timezone="Asia/Kolkata", is_active=True)
        self.given("GET", "/rest/v1/clinics", 200, [clinic, clinic])
        response = await self.client.get(f"{BASE}/clinics?limit=1&offset=3&is_active=true", headers=TOKEN)
        self.assertEqual(response.status_code, 200, response.text)
        published = {**clinic, "created_at": "2027-12-01T09:00:00Z", "updated_at": "2027-12-01T09:00:00Z"}
        self.assertEqual(response.json(), {"items": [published], "limit": 1, "offset": 3, "has_more": True})
        outbound = self.requests[-1]
        self.assertEqual(dict(outbound.url.params), {"limit": "2", "offset": "3", "is_active": "eq.true", "order": "name.asc,id.asc"})
        self.assertEqual(outbound.headers["Authorization"], TOKEN["Authorization"])
        self.assertEqual(outbound.headers["apikey"], "sb_publishable_local_test")

    async def test_clinical_errors_do_not_disclose_upstream_data(self):
        error = {"code": "42501", "message": "sensitive-provider-diagnostic", "details": "clinical note"}
        self.given("GET", "/rest/v1/appointments", 200, [self.appointment()])
        self.given("POST", "/rest/v1/medical_records", 403, error)
        response = await self.client.post(f"{BASE}/medical-records", headers=TOKEN, json={
            "appointment_id": APPOINTMENT, "title": "Exam", "notes": "a private note",
        })
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "forbidden")
        self.assertNotIn("sensitive", response.text)
        self.assertEqual(json.loads(self.requests[-1].content)["patient_id"], PATIENT)
        self.assertEqual(self.requests[-1].headers["Authorization"], TOKEN["Authorization"])

    async def test_unexpected_errors_log_only_a_fixed_message(self):
        def fail(request):
            raise RuntimeError("a private note must not appear")
        self.handlers["GET", "/rest/v1/medical_records"] = fail
        with self.assertLogs("app.core.errors", level="ERROR") as logs:
            response = await self.client.get(f"{BASE}/medical-records", headers=TOKEN)
        self.assertEqual(response.status_code, 500)
        self.assertNotIn("private note", response.text + " ".join(logs.output))

    async def test_booking_does_not_accept_patient_or_clinic_overrides(self):
        response = await self.client.post(f"{BASE}/appointments", headers=TOKEN, json={
            "schedule_id": SCHEDULE, "starts_at": START, "ends_at": END, "patient_id": "private value",
        })
        self.assertEqual(response.status_code, 422)
        self.assertNotIn("private value", response.text)
        self.assertFalse(any(request.url.path.endswith("book_appointment") for request in self.requests))

    async def test_booking_permission_and_overlap_errors_are_distinct(self):
        body = {"schedule_id": SCHEDULE, "starts_at": START, "ends_at": END}
        for provider_status, sqlstate, status, error in (
            (403, "42501", 403, "clinic_permission_required"),
            (409, "23P01", 409, "appointment_conflict"),
            (400, "22023", 422, "invalid_appointment_time"),
        ):
            with self.subTest(sqlstate=sqlstate):
                self.given("POST", "/rest/v1/rpc/book_appointment", provider_status, {"code": sqlstate})
                response = await self.client.post(f"{BASE}/appointments", headers=TOKEN, json=body)
                self.assertEqual((response.status_code, response.json()["error"]["code"]), (status, error))
                self.assertEqual(json.loads(self.requests[-1].content)["target_schedule_id"], SCHEDULE)

    async def test_booking_and_cancellation_use_user_scoped_rpcs(self):
        self.given("POST", "/rest/v1/rpc/book_appointment", 200, APPOINTMENT)
        self.given("GET", "/rest/v1/appointments", 200, [self.appointment()])
        response = await self.client.post(f"{BASE}/appointments", headers=TOKEN, json={
            "schedule_id": SCHEDULE, "starts_at": START, "ends_at": END,
        })
        self.assertEqual(response.status_code, 201, response.text)
        self.given("POST", "/rest/v1/rpc/cancel_appointment", 200, APPOINTMENT)
        self.given("GET", "/rest/v1/appointments", 200, [self.appointment("cancelled")])
        response = await self.client.post(f"{BASE}/appointments/{APPOINTMENT}/cancel", headers=TOKEN)
        self.assertEqual(response.json()["status"], "cancelled")
        self.assertTrue(all(req.headers["Authorization"] == TOKEN["Authorization"] for req in self.requests))

    async def test_order_creation_reuses_registered_checkout_key_and_remains_pending(self):
        stored = []
        self.given("GET", "/rest/v1/patients", 200, [{"id": PATIENT}])
        self.given("GET", "/rest/v1/clinics", 200, [{"id": CLINIC}])
        self.given("GET", "/v1/orders", 200, {"items": []})
        self.handlers["GET", "/rest/v1/payments"] = lambda request: httpx.Response(200, json=stored)

        def provider_create(request):
            data = json.loads(request.content)
            self.assertEqual((data["amount"], data["currency"]), (10000, "INR"))
            self.assertNotIn(PATIENT, data["receipt"])
            return httpx.Response(200, json={"id": ORDER, **data})

        def register(request):
            self.assertNotIn("Authorization", request.headers)
            self.assertEqual(request.headers["apikey"], "sb_secret_local_test")
            self.assertEqual(json.loads(request.content)["checkout_request_id"], REQUEST_ID)
            stored.append(self.payment())
            return httpx.Response(201)

        self.handlers["POST", "/v1/orders"] = provider_create
        self.handlers["POST", "/rest/v1/payments"] = register
        for _ in range(2):
            response = await self.client.post(f"{BASE}/payments/orders", headers=TOKEN, json={
                "clinic_id": CLINIC, "checkout_request_id": REQUEST_ID,
            })
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["payment"]["status"], "pending")
        creations = [req for req in self.requests if req.method == "POST" and req.url.path == "/v1/orders"]
        self.assertEqual(len(creations), 1)

    async def test_checkout_rejects_invalid_signature_or_mismatched_provider_payment(self):
        self.given_order()
        response = await self.client.post(f"{BASE}/payments/verify", headers=TOKEN, json={
            **self.checkout_proof(), "razorpay_signature": "0" * 64,
        })
        self.assertEqual(response.json()["error"]["code"], "invalid_payment_signature")
        self.assertFalse(any(req.url.host == "api.razorpay.com" for req in self.requests))
        for fields, code in (
            ({"order_id": "order_Other"}, "payment_mismatch"),
            ({"amount": 9999}, "payment_mismatch"),
            ({"status": "authorized", "captured": False}, "payment_not_captured"),
            ({"amount_refunded": 10000}, "payment_not_captured"),
        ):
            with self.subTest(fields=fields):
                self.given("GET", f"/v1/payments/{PAYMENT_ID}", 200, self.provider_payment(**fields))
                response = await self.client.post(f"{BASE}/payments/verify", headers=TOKEN, json=self.checkout_proof())
                self.assertEqual(response.status_code, 409)
                self.assertEqual(response.json()["error"]["code"], code)
        self.assertFalse(any(req.url.path.endswith("activate_clinic_permission") for req in self.requests))

    async def test_captured_payment_activates_only_via_backend_rpc(self):
        self.given_order()
        self.given("GET", f"/v1/payments/{PAYMENT_ID}", 200, self.provider_payment())
        self.given("POST", "/rest/v1/rpc/activate_clinic_permission", 200, PERMISSION)
        self.given("GET", "/rest/v1/clinic_permissions", 200, [self.permission()])
        response = await self.client.post(f"{BASE}/payments/verify", headers=TOKEN, json=self.checkout_proof())
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["id"], PERMISSION)
        activation = self.requests[-2]
        self.assertEqual(activation.headers["apikey"], "sb_secret_local_test")
        self.assertNotIn("Authorization", activation.headers)
        self.assertEqual(json.loads(activation.content), {
            "order_id": ORDER, "payment_id": PAYMENT_ID, "captured_amount_paise": 10000, "captured_currency": "INR",
        })
        self.assertEqual(self.requests[-1].headers["Authorization"], TOKEN["Authorization"])

    async def test_webhook_requires_a_signature_over_the_exact_body(self):
        body = json.dumps({
            "event": "payment.captured", "payload": {"payment": {"entity": {"id": PAYMENT_ID, "order_id": ORDER}}},
        }).encode()
        signature = {"X-Razorpay-Signature": self.signature(body, WEBHOOK_SECRET)}
        response = await self.client.post(f"{BASE}/payments/webhook", headers=signature, content=body + b" ")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.requests, [])
        self.given("GET", "/rest/v1/payments", 200, [self.payment()])
        self.given("GET", f"/v1/payments/{PAYMENT_ID}", 200, self.provider_payment())
        self.given("POST", "/rest/v1/rpc/activate_clinic_permission", 200, PERMISSION)
        response = await self.client.post(f"{BASE}/payments/webhook", headers=signature, content=body)
        self.assertEqual(response.json(), {"status": "verified"})
        self.given("POST", "/rest/v1/rpc/activate_clinic_permission", 200, None)
        response = await self.client.post(f"{BASE}/payments/webhook", headers=signature, content=body)
        self.assertEqual(response.status_code, 502)

    async def test_notification_retry_does_not_replace_the_original_timestamp(self):
        self.given("PATCH", "/rest/v1/notifications", 200, [])
        self.given("GET", "/rest/v1/notifications", 200, [make_row(
            REQUEST_ID, clinic_id=CLINIC, message="Appointment reminder", read_at=START,
        )])
        response = await self.client.post(f"{BASE}/notifications/{REQUEST_ID}/read", headers=TOKEN)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["read_at"], "2027-12-01T09:00:00Z")
        self.assertEqual(self.requests[-2].url.params["read_at"], "is.null")
