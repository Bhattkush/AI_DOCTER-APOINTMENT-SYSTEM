import hashlib
import json
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request
from pydantic import AwareDatetime, BaseModel

from app.api.dependencies import Actor, Authenticated, Paging, SupabaseDep, page
from app.api.schemas import CheckoutOrder, ClinicPermission, OrderCreate, Page, Payment, PaymentVerify
from app.core.errors import ApiError, bad_upstream, not_found
from app.integrations.razorpay import CapturedWebhook, Razorpay
from app.integrations.supabase import DataClient

router = APIRouter()


class WebhookResult(BaseModel):
    status: Literal["ignored", "verified"]


def razorpay_from(request: Request) -> Razorpay:
    return Razorpay(request.app.state.settings, request.app.state.http_client)


RazorpayDep = Annotated[Razorpay, Depends(razorpay_from)]


async def own_patient(actor: Authenticated) -> str:
    patient = await actor.data.find("patients", user_id=actor.user.id)
    if patient is None:
        raise ApiError(403, "patient_profile_required", "Create your patient profile to continue.")
    return patient["id"]


async def activate_payment(service: DataClient, razorpay: Razorpay, order_id: str, payment_id: str) -> UUID:
    payment = await razorpay.captured_payment(payment_id, order_id)
    return await service.rpc_uuid("activate_clinic_permission", {
        "order_id": order_id, "payment_id": payment.id,
        "captured_amount_paise": payment.amount, "captured_currency": payment.currency,
    })


@router.get("/payments", tags=["Payments"])
async def list_payments(actor: Actor, paging: Paging, clinic_id: UUID | None = None,
    status: Literal["pending", "verified"] | None = None,
    verified_from: AwareDatetime | None = None, verified_before: AwareDatetime | None = None,
) -> Page[Payment]:
    if verified_from is not None and verified_before is not None and verified_from >= verified_before:
        raise ApiError(422, "invalid_date_range", "The start of the range must precede its end.")
    bounds = []
    if verified_from is not None:
        bounds.append(f"verified_at.gte.{verified_from.isoformat()}")
    if verified_before is not None:
        bounds.append(f"verified_at.lt.{verified_before.isoformat()}")
    return await page(actor.data, "payments", paging, filters={"clinic_id": clinic_id, "status": status},
        conditions={"and": f"({','.join(bounds)})"} if bounds else None)


@router.post("/payments/orders", tags=["Payments"])
async def create_checkout_order(
    body: OrderCreate, actor: Actor, supabase: SupabaseDep, razorpay: RazorpayDep,
) -> CheckoutOrder:
    """Create or recover the checkout order for a ₹100 clinic permission. This does not verify payment."""
    patient_id = await own_patient(actor)
    request_key = {"patient_id": patient_id, "checkout_request_id": body.checkout_request_id}
    existing = await actor.data.find("payments", **request_key)
    if existing is None:
        clinic = await actor.data.find("clinics", id=body.clinic_id, is_active=True)
        if clinic is None:
            raise not_found()
        service = supabase.service_data()
        receipt_key = f"{patient_id}:{body.clinic_id}:{body.checkout_request_id}".encode()
        receipt = f"mc_{hashlib.sha256(receipt_key).hexdigest()[:32]}"
        order = await razorpay.create_or_recover_order(receipt)
        await service.send(
            "POST", "payments", params={"on_conflict": "patient_id,checkout_request_id"},
            prefer="resolution=ignore-duplicates,return=minimal,missing=default",
            data={
                "clinic_id": str(body.clinic_id), "patient_id": patient_id,
                "razorpay_order_id": order.id, "checkout_request_id": str(body.checkout_request_id),
            },
        )
        existing = await actor.data.find("payments", **request_key)
        if existing is None:
            raise bad_upstream()
    if existing["clinic_id"] != str(body.clinic_id):
        raise ApiError(409, "checkout_key_conflict", "This checkout request ID belongs to a different clinic.")
    key_id, _ = razorpay.credentials()
    return CheckoutOrder(payment=Payment.model_validate(existing), razorpay_key_id=key_id)


@router.post("/payments/verify", tags=["Payments"])
async def verify_checkout_payment(
    body: PaymentVerify, actor: Actor, supabase: SupabaseDep, razorpay: RazorpayDep,
) -> ClinicPermission:
    """Verify Razorpay's checkout signature and independently fetch the captured payment."""
    patient_id = await own_patient(actor)
    order = await actor.data.find("payments", patient_id=patient_id, razorpay_order_id=body.razorpay_order_id)
    if order is None:
        raise not_found()
    razorpay.checkout_signature(order["razorpay_order_id"], body.razorpay_payment_id, body.razorpay_signature)
    permission_id = await activate_payment(
        supabase.service_data(), razorpay, order["razorpay_order_id"], body.razorpay_payment_id,
    )
    return await actor.data.record("clinic_permissions", permission_id)


@router.post("/payments/webhook", tags=["Payments"])
async def handle_webhook(
    request: Request, supabase: SupabaseDep, razorpay: RazorpayDep,
    razorpay_signature: Annotated[str | None, Header(alias="X-Razorpay-Signature")] = None,
) -> WebhookResult:
    """Handle signed payment.captured events. The request body is verified before it is parsed."""
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > 262_144:
            raise ApiError(413, "webhook_too_large", "The webhook body is too large.")
        raw.extend(chunk)
    razorpay.webhook_signature(bytes(raw), razorpay_signature)

    try:
        body = json.loads(raw)
        if not isinstance(body, dict) or not isinstance(body.get("event"), str):
            raise ValueError
        if body["event"] != "payment.captured":
            return WebhookResult(status="ignored")
        event = CapturedWebhook.model_validate(body)
    except ValueError:
        raise ApiError(422, "invalid_webhook", "The Razorpay event is malformed.") from None

    payment = event.payload.payment.entity
    if payment.order_id is None:
        return WebhookResult(status="ignored")
    service = supabase.service_data()
    if await service.find("payments", razorpay_order_id=payment.order_id) is None:
        return WebhookResult(status="ignored")
    await activate_payment(service, razorpay, payment.order_id, payment.id)
    return WebhookResult(status="verified")


@router.get("/payments/{payment_id}", tags=["Payments"])
async def get_payment(payment_id: UUID, actor: Actor) -> Payment:
    return await actor.data.record("payments", payment_id)


@router.get("/clinic-permissions", tags=["Clinic permissions"])
async def list_permissions(
    actor: Actor, paging: Paging, clinic_id: UUID | None = None, active_only: bool = False,
    patient_id: UUID | None = None,
) -> Page[ClinicPermission]:
    now = datetime.now(UTC).isoformat()
    conditions = {"granted_at": f"lte.{now}", "expires_at": f"gt.{now}"} if active_only else None
    return await page(actor.data, "clinic_permissions", paging, filters={"clinic_id": clinic_id, "patient_id": patient_id}, conditions=conditions)


@router.get("/clinic-permissions/{permission_id}", tags=["Clinic permissions"])
async def get_permission(permission_id: UUID, actor: Actor) -> ClinicPermission:
    return await actor.data.record("clinic_permissions", permission_id)
