from datetime import datetime
from enum import StrEnum
from typing import Annotated, Generic, Literal, Self, TypeVar
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, SecretStr, StringConstraints, model_validator

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
Slug = Annotated[str, StringConstraints(min_length=1, max_length=100, pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")]
Timezone = Annotated[str, StringConstraints(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_+/-]+$")]
Email = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+$")]
Notes = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20_000)]
RazorpayOrderId = Annotated[str, StringConstraints(max_length=100, pattern=r"^order_[A-Za-z0-9]+$")]
RazorpayPaymentId = Annotated[str, StringConstraints(max_length=100, pattern=r"^pay_[A-Za-z0-9]+$")]
Signature = Annotated[str, StringConstraints(pattern=r"^[0-9a-fA-F]{64}$")]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Update(Input):
    @model_validator(mode="after")
    def require_values(self) -> Self:
        values = self.model_dump(exclude_unset=True)
        if not values or any(value is None for value in values.values()):
            raise ValueError("At least one non-null field is required")
        return self


class Row(BaseModel):
    id: UUID
    created_at: datetime
    updated_at: datetime


T = TypeVar("T")


class Pagination(BaseModel):
    limit: int = Field(default=20, ge=1, le=100)
    offset: int = Field(default=0, ge=0, le=1_000_000)


class Page(BaseModel, Generic[T]):
    items: list[T]
    limit: int
    offset: int
    has_more: bool


class Role(StrEnum):
    SUPER_ADMIN = "super_admin"
    CLINIC_ADMIN = "clinic_admin"
    STAFF = "staff"
    DOCTOR = "doctor"
    PATIENT = "patient"


class Credentials(Input):
    email: Email
    password: SecretStr = Field(min_length=1, max_length=256)


class Registration(Credentials):
    password: SecretStr = Field(min_length=8, max_length=256)


class Refresh(Input):
    refresh_token: SecretStr = Field(min_length=1, max_length=4096)


class Session(BaseModel):
    access_token: str
    refresh_token: str
    expires_in: int
    token_type: Literal["bearer"]


class RegistrationAccepted(BaseModel):
    status: Literal["accepted"] = "accepted"


class AuthUser(BaseModel):
    id: UUID
    email: str | None = None


class ClinicMembership(BaseModel):
    clinic_id: UUID
    role: Literal["clinic_admin", "doctor", "staff"]
    doctor_id: UUID | None = None


class Account(AuthUser):
    display_name: str | None = None
    roles: list[Role]
    memberships: list[ClinicMembership]


class ClinicCreate(Input):
    name: Name
    slug: Slug
    timezone: Timezone = "Asia/Kolkata"


class ClinicUpdate(Update):
    name: Name | None = None
    slug: Slug | None = None
    timezone: Timezone | None = None
    is_active: bool | None = None


class Clinic(Row):
    name: str
    slug: str
    timezone: str
    is_active: bool


class SpecializationCreate(Input):
    name: Name


class Specialization(Row):
    name: str


class DoctorCreate(Input):
    clinic_id: UUID
    user_id: UUID
    specialization_id: UUID
    display_name: Name


class DoctorUpdate(Update):
    specialization_id: UUID | None = None
    display_name: Name | None = None
    is_active: bool | None = None


class Doctor(Row):
    clinic_id: UUID
    specialization_id: UUID | None
    display_name: str
    is_active: bool


class PatientProfile(Input):
    display_name: Name


class Patient(Row):
    display_name: str


class TimeWindow(Input):
    starts_at: AwareDatetime
    ends_at: AwareDatetime

    @model_validator(mode="after")
    def require_ordered_times(self) -> Self:
        if self.starts_at >= self.ends_at:
            raise ValueError("Start must precede end")
        return self


class ScheduleCreate(TimeWindow):
    clinic_id: UUID
    doctor_id: UUID


class ScheduleUpdate(Input):
    is_open: bool


class Schedule(Row):
    clinic_id: UUID
    doctor_id: UUID
    starts_at: datetime
    ends_at: datetime
    is_open: bool


class AppointmentStatus(StrEnum):
    CONFIRMED = "confirmed"
    CANCELLED = "cancelled"
    COMPLETED = "completed"
    NO_SHOW = "no_show"


class AppointmentCreate(TimeWindow):
    schedule_id: UUID


class Appointment(Row):
    clinic_id: UUID
    doctor_id: UUID
    patient_id: UUID
    schedule_id: UUID
    clinic_permission_id: UUID
    starts_at: datetime
    ends_at: datetime
    status: AppointmentStatus


class OrderCreate(Input):
    clinic_id: UUID
    checkout_request_id: UUID = Field(description="Client-generated UUID. Reuse it when retrying the same purchase.")


class PaymentVerify(Input):
    razorpay_order_id: RazorpayOrderId
    razorpay_payment_id: RazorpayPaymentId
    razorpay_signature: Signature


class Payment(Row):
    clinic_id: UUID
    patient_id: UUID
    razorpay_order_id: str
    razorpay_payment_id: str | None
    amount_paise: int
    currency: str
    status: Literal["pending", "verified"]
    verified_at: datetime | None


class CheckoutOrder(BaseModel):
    payment: Payment
    razorpay_key_id: str


class ClinicPermission(Row):
    clinic_id: UUID
    patient_id: UUID
    payment_id: UUID | None
    granted_at: datetime
    expires_at: datetime


class ClinicalRow(Row):
    appointment_id: UUID
    clinic_id: UUID
    doctor_id: UUID
    patient_id: UUID


class PrescriptionCreate(Input):
    appointment_id: UUID
    instructions: Notes


class Prescription(ClinicalRow):
    instructions: str


class MedicalRecordCreate(Input):
    appointment_id: UUID
    title: Name
    notes: Notes


class MedicalRecord(ClinicalRow):
    title: str
    notes: str | None
    storage_object_path: str | None


class Notification(Row):
    clinic_id: UUID
    message: str
    read_at: datetime | None
