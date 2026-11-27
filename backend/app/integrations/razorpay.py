import hmac
from typing import Any, Literal

import httpx
from pydantic import BaseModel, ValidationError

from app.api.schemas import RazorpayOrderId, RazorpayPaymentId
from app.core.config import Settings
from app.core.errors import ApiError, bad_upstream, unavailable
from app.integrations.http import request, response_json

AMOUNT_PAISE = 10_000
CURRENCY = "INR"


class ProviderOrder(BaseModel):
    id: RazorpayOrderId
    receipt: str
    amount: int
    currency: str


class ProviderPayment(BaseModel):
    id: RazorpayPaymentId
    order_id: RazorpayOrderId | None
    amount: int
    currency: str
    status: str
    captured: bool
    amount_refunded: int


class WebhookPayment(BaseModel):
    id: RazorpayPaymentId
    order_id: RazorpayOrderId | None


class WebhookPaymentData(BaseModel):
    entity: WebhookPayment


class WebhookPayload(BaseModel):
    payment: WebhookPaymentData


class CapturedWebhook(BaseModel):
    event: Literal["payment.captured"]
    payload: WebhookPayload


def check_signature(secret: str, data: bytes, signature: str | None) -> None:
    if signature is None or len(signature) != 64 or not signature.isascii():
        raise ApiError(400, "invalid_payment_signature", "The Razorpay signature is invalid.")
    expected = hmac.digest(secret.encode(), data, "sha256").hex()
    if not hmac.compare_digest(expected, signature.lower()):
        raise ApiError(400, "invalid_payment_signature", "The Razorpay signature is invalid.")


class Razorpay:
    def __init__(self, settings: Settings, client: httpx.AsyncClient):
        self.settings = settings
        self.client = client

    def credentials(self) -> tuple[str, str]:
        if not self.settings.razorpay_key_id or self.settings.razorpay_key_secret is None:
            raise unavailable()
        return self.settings.razorpay_key_id, self.settings.razorpay_key_secret.get_secret_value()

    async def send(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        return await request(
            self.client, method, f"https://api.razorpay.com/v1/{path}",
            auth=httpx.BasicAuth(*self.credentials()), **kwargs,
        )

    def checkout_signature(self, order_id: str, payment_id: str, signature: str) -> None:
        _, secret = self.credentials()
        check_signature(secret, f"{order_id}|{payment_id}".encode(), signature)

    def webhook_signature(self, payload: bytes, signature: str | None) -> None:
        secret = self.settings.razorpay_webhook_secret
        if secret is None:
            raise unavailable()
        check_signature(secret.get_secret_value(), payload, signature)

    def parse_order(self, payload: Any, receipt: str) -> ProviderOrder:
        try:
            order = ProviderOrder.model_validate(payload)
        except ValidationError:
            raise bad_upstream() from None
        if order.receipt != receipt or order.amount != AMOUNT_PAISE or order.currency != CURRENCY:
            raise bad_upstream()
        return order

    async def find_order(self, receipt: str) -> ProviderOrder | None:
        response = await self.send("GET", "orders", params={"receipt": receipt, "count": 10})
        if not response.is_success:
            raise bad_upstream()
        payload = response_json(response)
        items = payload.get("items") if isinstance(payload, dict) else None
        if not isinstance(items, list):
            raise bad_upstream()
        for item in items:
            if isinstance(item, dict) and item.get("receipt") == receipt:
                return self.parse_order(item, receipt)
        return None

    async def create_or_recover_order(self, receipt: str) -> ProviderOrder:
        existing = await self.find_order(receipt)
        if existing:
            return existing
        response = await self.send("POST", "orders", json={
            "amount": AMOUNT_PAISE, "currency": CURRENCY, "receipt": receipt, "partial_payment": False,
        })
        if response.is_success:
            return self.parse_order(response_json(response), receipt)
        if response.status_code in (400, 409):
            existing = await self.find_order(receipt)
            if existing:
                return existing
        raise bad_upstream()

    async def captured_payment(self, payment_id: str, order_id: str) -> ProviderPayment:
        response = await self.send("GET", f"payments/{payment_id}")
        if not response.is_success:
            raise bad_upstream()
        try:
            payment = ProviderPayment.model_validate(response_json(response))
        except ValidationError:
            raise bad_upstream() from None
        if payment.id != payment_id or payment.order_id != order_id or payment.amount != AMOUNT_PAISE or payment.currency != CURRENCY:
            raise ApiError(409, "payment_mismatch", "The payment does not match this clinic order.")
        if payment.status != "captured" or not payment.captured or payment.amount_refunded != 0:
            raise ApiError(409, "payment_not_captured", "A captured and unrefunded Razorpay payment is required.")
        return payment
