from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter
from pydantic import BaseModel

from app.api.dependencies import Actor, Paging, SupabaseDep, page
from app.api.schemas import Name, Page, Row, TimeWindow
from app.api.staff import SuperAdmin
from app.core.errors import ApiError, bad_upstream, not_found

router = APIRouter(tags=["Workspace"])

SubscriptionStatus = Literal["trialing", "active", "past_due", "cancelled", "expired"]


class SubscriptionUpdate(TimeWindow):
    plan_code: Name
    status: SubscriptionStatus


class SubscriptionCreate(SubscriptionUpdate):
    clinic_id: UUID


class Subscription(Row):
    clinic_id: UUID
    plan_code: str
    status: SubscriptionStatus
    razorpay_subscription_id: str | None
    period_start: str
    period_end: str


class BookingTotals(BaseModel):
    verified_paise: int
    verified_count: int


class ClinicStaffView(BaseModel):
    id: UUID
    role: Literal["clinic_admin", "doctor", "staff"]
    is_active: bool
    display_name: str
    doctor_id: UUID | None
    doctor_active: bool


@router.get("/reports/platform-bookings")
async def platform_bookings(actor: SuperAdmin, month: date) -> BookingTotals:
    if month.day != 1:
        raise ApiError(422, "invalid_month", "Choose the first date of a calendar month.")
    return await actor.data.send("POST", "rpc/platform_booking_totals", data={"report_month": month.isoformat()})


@router.get("/clinics/{clinic_id}/staff")
async def clinic_staff(clinic_id: UUID, actor: Actor, paging: Paging) -> Page[ClinicStaffView]:
    rows = await actor.data.send("POST", "rpc/clinic_staff_directory", data={
        "target_clinic": str(clinic_id), "page_size": paging.limit + 1, "page_offset": paging.offset,
    })
    if not isinstance(rows, list):
        raise bad_upstream()
    return Page[ClinicStaffView](items=rows[:paging.limit], limit=paging.limit, offset=paging.offset, has_more=len(rows) > paging.limit)


@router.get("/subscriptions")
async def subscriptions(actor: Actor, paging: Paging, clinic_id: UUID | None = None,
    status: SubscriptionStatus | None = None,
) -> Page[Subscription]:
    return await page(actor.data, "subscriptions", paging, filters={"clinic_id": clinic_id, "status": status})


def subscription_values(body: SubscriptionUpdate) -> dict:
    return {"plan_code": body.plan_code, "status": body.status,
        "period_start": body.starts_at.isoformat(), "period_end": body.ends_at.isoformat()}


@router.post("/subscriptions", status_code=201)
async def create_subscription(body: SubscriptionCreate, actor: SuperAdmin, supabase: SupabaseDep) -> Subscription:
    if await actor.data.find("clinics", id=body.clinic_id, is_active=True) is None:
        raise ApiError(422, "active_clinic_required", "Choose an active clinic.")
    return await supabase.service_data().insert("subscriptions", {
        **subscription_values(body), "clinic_id": str(body.clinic_id),
    })


@router.patch("/subscriptions/{subscription_id}")
async def update_subscription(subscription_id: UUID, body: SubscriptionUpdate, actor: SuperAdmin,
    supabase: SupabaseDep,
) -> Subscription:
    existing = await actor.data.record("subscriptions", subscription_id)
    if existing.get("razorpay_subscription_id"):
        raise ApiError(409, "provider_managed_subscription", "Change this subscription in Razorpay.")
    row = await supabase.service_data().update("subscriptions", subscription_id, subscription_values(body),
        razorpay_subscription_id="is.null")
    if row is None:
        raise not_found()
    return row
