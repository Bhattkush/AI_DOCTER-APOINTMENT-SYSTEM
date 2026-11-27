from typing import Literal, Self
from uuid import UUID

from fastapi import APIRouter, Request
from pydantic import SecretStr, Field, model_validator

from app.api.dependencies import Actor, Paging, SupabaseDep, page
from app.api.schemas import Email, Input, Name, Page, RegistrationAccepted, Row
from app.api.staff import ContactPhone, StaffDetails, StrongPassword, SuperAdmin, profile_fields
from app.core.errors import ApiError, bad_upstream
from app.integrations.supabase import Supabase

router = APIRouter(tags=["Staff registration"])
RequestStatus = Literal["pending", "approved", "rejected"]


class RegistrationSettings(Input):
    enabled: bool


class DoctorApplication(Input):
    email: Email
    display_name: Name
    contact_phone: ContactPhone
    password: StrongPassword
    confirm_password: SecretStr = Field(min_length=8, max_length=72)

    @model_validator(mode="after")
    def require_matching_password(self) -> Self:
        if self.password != self.confirm_password:
            raise ValueError("Passwords must match")
        return self


class DoctorRequest(Row):
    email: str
    display_name: str
    contact_phone: str
    status: RequestStatus
    reviewed_at: str | None = None


class Decision(Input):
    decision: Literal["approved", "rejected"]
    clinic_id: UUID | None = None
    specialization_id: UUID | None = None

    @model_validator(mode="after")
    def require_approval_scope(self) -> Self:
        if self.decision == "approved" and self.clinic_id is None:
            raise ValueError("Choose a clinic to approve this doctor")
        if self.decision == "rejected" and (self.clinic_id or self.specialization_id):
            raise ValueError("Clinic and specialization apply only to approvals")
        return self


async def require_email_confirmation(supabase: Supabase) -> None:
    settings = await supabase.auth("GET", "settings")
    if not isinstance(settings, dict) or settings.get("mailer_autoconfirm") is not False:
        raise ApiError(503, "doctor_email_verification_unavailable", "Enable email confirmation in Supabase Auth before accepting doctor applications.")


@router.get("/doctor-registration")
async def registration_settings(supabase: SupabaseDep) -> RegistrationSettings:
    row = await supabase.service_data().find("staff_registration_settings", singleton=True)
    return RegistrationSettings(enabled=bool(row and row["enabled"]))


@router.post("/doctor-registration", status_code=202)
async def apply_as_doctor(body: DoctorApplication, request: Request, supabase: SupabaseDep) -> RegistrationAccepted:
    email = body.email.lower()
    service = supabase.service_data()
    eligibility = await service.send("POST", "rpc/doctor_request_eligibility", data={"request_email": email})
    if eligibility == "disabled":
        raise ApiError(403, "doctor_registration_closed", "Doctor registration is closed.")
    if eligibility == "existing":
        return RegistrationAccepted()
    if eligibility not in ("available", "needs_authentication"):
        raise bad_upstream()
    await require_email_confirmation(supabase)
    credentials = {"email": email, "password": body.password.get_secret_value()}
    try:
        if eligibility == "available":
            signup = await supabase.auth("POST", "signup",
                params={"redirect_to": str(request.app.state.settings.staff_portal_url)}, data=credentials)
        else:
            signup = await supabase.auth("POST", "token", params={"grant_type": "password"}, data=credentials)
    except ApiError as error:
        if error.code == "auth_email_exists" or (eligibility == "needs_authentication" and error.status == 401):
            return RegistrationAccepted()
        raise
    if not isinstance(signup, dict):
        raise bad_upstream()
    try:
        user = signup.get("user", signup)
        if not isinstance(user, dict):
            raise bad_upstream()
        if user.get("identities") == []:
            return RegistrationAccepted()
        try:
            user_id = UUID(str(user["id"]))
        except (ValueError, KeyError):
            raise bad_upstream() from None
        try:
            await service.rpc_uuid("submit_doctor_request", {
                "target_user": str(user_id), "request_email": email, "requested_name": body.display_name,
                "requested_phone": body.contact_phone,
            })
        except ApiError as error:
            if error.status != 409:
                raise
    finally:
        token = signup.get("access_token")
        if isinstance(token, str):
            try:
                await supabase.auth("POST", "logout", token=token, params={"scope": "local"})
            except ApiError:
                pass
    return RegistrationAccepted()


@router.put("/admin/doctor-registration/settings")
async def set_registration_settings(body: RegistrationSettings, actor: SuperAdmin, supabase: SupabaseDep) -> RegistrationSettings:
    if body.enabled:
        await require_email_confirmation(supabase)
    await supabase.service_data().send("PATCH", "staff_registration_settings",
        params={"singleton": "eq.true"}, data=body.model_dump())
    return body


@router.get("/admin/doctor-registration/requests")
async def doctor_requests(actor: SuperAdmin, paging: Paging, supabase: SupabaseDep,
    status: RequestStatus | None = None,
) -> Page[DoctorRequest]:
    return await page(supabase.service_data(), "staff_registration_requests", paging, filters={"status": status})


@router.post("/admin/doctor-registration/requests/{request_id}/review")
async def review_doctor(request_id: UUID, body: Decision, actor: SuperAdmin, supabase: SupabaseDep) -> DoctorRequest:
    service = supabase.service_data()
    await service.rpc_uuid("admin_review_doctor_request", {
        "actor_id": str(actor.user.id), "request_id": str(request_id), "decision": body.decision,
        "target_clinic_id": str(body.clinic_id) if body.clinic_id else None,
        "target_specialization_id": str(body.specialization_id) if body.specialization_id else None,
    })
    return await service.record("staff_registration_requests", request_id)


@router.get("/staff-profile/me")
async def own_profile(actor: Actor) -> StaffDetails:
    return await actor.data.send("POST", "rpc/own_staff_profile")


@router.put("/staff-profile/me")
async def save_own_profile(body: StaffDetails, actor: Actor) -> StaffDetails:
    return await actor.data.send("POST", "rpc/update_own_staff_profile", data={
        "staff_name": body.display_name, "details": profile_fields(body),
    })
