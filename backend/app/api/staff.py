from typing import Annotated, Literal, Self
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import AfterValidator, AnyHttpUrl, Field, SecretStr, StringConstraints, field_validator, model_validator

from app.api.dependencies import Actor, Authenticated, Paging, SupabaseDep
from app.api.schemas import Email, Input, Name, Page, Role, Row
from app.core.errors import ApiError, bad_upstream

router = APIRouter(prefix="/admin/staff", tags=["Staff management"])
ClinicRole = Literal["clinic_admin", "doctor", "staff"]
ContactPhone = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^\+?[0-9]{7,15}$")]
Address = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


def validate_password(password: SecretStr) -> SecretStr:
    value = password.get_secret_value()
    if (len(value.encode("utf-8")) > 72 or not any(c.isupper() for c in value)
        or not any(c.islower() for c in value) or not any(c.isdigit() for c in value)):
        raise ValueError("Use an upper-case letter, a lower-case letter, and a digit, with at most 72 UTF-8 bytes")
    return password


StrongPassword = Annotated[SecretStr, Field(min_length=8, max_length=72), AfterValidator(validate_password)]


class StaffDetails(Input):
    display_name: Name
    contact_phone: ContactPhone | None = None
    photo_url: AnyHttpUrl | None = Field(default=None)
    qualification: Name | None = None
    experience_years: int | None = Field(default=None, ge=0, le=80)
    department: Name | None = None
    address: Address | None = None

    @field_validator("photo_url")
    @classmethod
    def restrict_photo_url(cls, value: AnyHttpUrl | None) -> AnyHttpUrl | None:
        if value and (value.scheme != "https" or value.username or value.password or len(str(value)) > 2048):
            raise ValueError("Use a public HTTPS profile photo URL")
        return value


class StaffEdit(StaffDetails):
    specialization_id: UUID | None = None


class StaffCreate(StaffEdit):
    email: Email
    role: ClinicRole
    clinic_id: UUID
    contact_phone: ContactPhone
    initial_password: StrongPassword
    confirm_password: SecretStr = Field(min_length=8, max_length=72)

    @model_validator(mode="after")
    def validate_creation(self) -> Self:
        if self.role != "doctor" and self.specialization_id is not None:
            raise ValueError("Specialization is only available for doctors")
        if self.initial_password != self.confirm_password:
            raise ValueError("Passwords must match")
        return self


class StaffRow(Row, StaffDetails):
    user_id: UUID
    clinic_id: UUID
    clinic_name: str
    display_name: str
    email: str | None
    role: ClinicRole
    is_active: bool
    archived_at: str | None = None
    specialization_id: UUID | None = None


class StaffCredentials(Input):
    id: UUID
    user_id: UUID
    email: str
    role: ClinicRole
    initial_password: str


class StaffAccess(Input):
    is_active: bool


class StaffAccessResult(StaffAccess):
    id: UUID


async def require_super_admin(actor: Actor) -> Authenticated:
    role = await actor.data.find("user_roles", user_id=actor.user.id, role=Role.SUPER_ADMIN)
    if role is None:
        raise ApiError(403, "super_admin_required", "Super Admin access is required.")
    return actor


SuperAdmin = Annotated[Authenticated, Depends(require_super_admin)]


@router.get("")
async def list_staff(actor: SuperAdmin, paging: Paging, supabase: SupabaseDep,
    clinic_id: UUID | None = None, role: ClinicRole | None = None,
    status: Literal["active", "inactive", "archived"] | None = None,
    q: Annotated[str | None, Query(max_length=120)] = None,
) -> Page[StaffRow]:
    rows = await supabase.service_data().send("POST", "rpc/admin_staff_directory", data={
        "actor_id": str(actor.user.id), "clinic_filter": str(clinic_id) if clinic_id else None,
        "role_filter": role, "status_filter": status, "search_text": q.strip() or None if q else None,
        "page_size": paging.limit + 1, "page_offset": paging.offset,
    })
    if not isinstance(rows, list):
        raise bad_upstream()
    return Page[StaffRow](items=rows[:paging.limit], limit=paging.limit, offset=paging.offset, has_more=len(rows) > paging.limit)


def incomplete_setup() -> ApiError:
    return ApiError(503, "staff_setup_unconfirmed", "Staff setup could not be confirmed. Check the staff roster before retrying.")


def profile_fields(body: StaffDetails) -> dict:
    return body.model_dump(mode="json", include={
        "contact_phone", "photo_url", "qualification", "experience_years", "department", "address",
    })


@router.post("", status_code=201)
async def create_staff(body: StaffCreate, actor: SuperAdmin, supabase: SupabaseDep) -> StaffCredentials:
    service = supabase.service_data()
    clinic = await actor.data.find("clinics", id=body.clinic_id, is_active=True)
    if clinic is None:
        raise ApiError(422, "active_clinic_required", "Choose an active clinic.")
    if body.specialization_id and await actor.data.find("specializations", id=body.specialization_id) is None:
        raise ApiError(422, "specialization_required", "Choose an existing specialization.")

    email = body.email.lower()
    password = body.initial_password.get_secret_value()
    user_id = await supabase.create_staff_identity(email, password)
    try:
        membership_id = await service.rpc_uuid("admin_create_staff_profile", {
            "actor_id": str(actor.user.id), "staff_user_id": str(user_id), "target_clinic_id": str(body.clinic_id),
            "staff_role": body.role, "staff_name": body.display_name,
            "target_specialization_id": str(body.specialization_id) if body.specialization_id else None,
            "details": profile_fields(body),
        })
    except ApiError as error:
        if error.status in (403, 404, 409, 422) or error.code == "staff_management_unavailable":
            try:
                await supabase.discard_unprovisioned_identity(user_id)
            except ApiError:
                raise incomplete_setup() from None
            raise
        try:
            member = await service.find("clinic_staff", user_id=user_id, clinic_id=body.clinic_id, role=body.role)
        except ApiError:
            raise incomplete_setup() from None
        if member is None:
            raise incomplete_setup() from None
        membership_id = UUID(member["id"])
    return StaffCredentials(id=membership_id, user_id=user_id, email=email, role=body.role, initial_password=password)


@router.put("/{membership_id}")
async def update_staff(membership_id: UUID, body: StaffEdit, actor: SuperAdmin, supabase: SupabaseDep) -> StaffAccessResult:
    service = supabase.service_data()
    await service.rpc_uuid("admin_edit_staff_profile", {
        "actor_id": str(actor.user.id), "membership_id": str(membership_id), "staff_name": body.display_name,
        "target_specialization_id": str(body.specialization_id) if body.specialization_id else None,
        "details": profile_fields(body),
    })
    row = await service.record("clinic_staff", membership_id)
    return StaffAccessResult(id=membership_id, is_active=row["is_active"])


@router.delete("/{membership_id}", status_code=204)
async def archive_staff(membership_id: UUID, actor: SuperAdmin, supabase: SupabaseDep) -> None:
    await supabase.service_data().rpc_uuid("admin_archive_staff", {
        "actor_id": str(actor.user.id), "membership_id": str(membership_id),
    })


@router.patch("/{membership_id}")
async def set_staff_access(membership_id: UUID, body: StaffAccess, actor: SuperAdmin, supabase: SupabaseDep) -> StaffAccessResult:
    await supabase.service_data().rpc_uuid("admin_set_staff_active", {
        "actor_id": str(actor.user.id), "membership_id": str(membership_id), "active": body.is_active,
    })
    return StaffAccessResult(id=membership_id, is_active=body.is_active)
