from typing import Any
from uuid import UUID

import httpx

from app.core.config import Settings
from app.core.errors import ApiError, bad_upstream, not_found, unavailable
from app.integrations.http import request, response_json


def authentication_required() -> ApiError:
    return ApiError(401, "authentication_required", "A valid Supabase session is required.")


class Supabase:
    def __init__(self, settings: Settings, client: httpx.AsyncClient):
        self.settings = settings
        self.client = client

    def url(self, path: str) -> str:
        if self.settings.supabase_url is None:
            raise unavailable()
        return f"{str(self.settings.supabase_url).rstrip('/')}/{path}"

    def user_headers(self, access_token: str | None = None) -> dict[str, str]:
        if self.settings.supabase_publishable_key is None:
            raise unavailable()
        headers = {"apikey": self.settings.supabase_publishable_key.get_secret_value()}
        if access_token:
            headers["Authorization"] = f"Bearer {access_token}"
        return headers

    async def auth(
        self,
        method: str,
        path: str,
        *,
        token: str | None = None,
        data: dict | None = None,
        params: dict | None = None,
    ) -> Any:
        response = await request(
            self.client, method, self.url(f"auth/v1/{path}"),
            headers=self.user_headers(token), json=data, params=params,
        )
        if response.status_code == 429:
            raise ApiError(429, "rate_limited", "Too many authentication attempts. Try again later.")
        if response.status_code in (400, 401, 403, 422):
            if path == "signup":
                payload = response_json(response)
                if isinstance(payload, dict) and payload.get("error_code") in ("email_exists", "user_already_exists"):
                    raise ApiError(409, "auth_email_exists", "This email already has an account.")
                raise ApiError(422, "registration_rejected", "Supabase could not register this account.")
            raise authentication_required()
        if not response.is_success:
            raise bad_upstream()
        if not response.content:
            return None
        return response_json(response)

    def user_data(self, access_token: str) -> "DataClient":
        return DataClient(self.client, self.url("rest/v1"), self.user_headers(access_token))

    def service_data(self) -> "DataClient":
        return DataClient(self.client, self.url("rest/v1"), self.service_headers())

    def service_headers(self) -> dict[str, str]:
        if self.settings.supabase_secret_key is None:
            raise unavailable()
        secret_key = self.settings.supabase_secret_key.get_secret_value()
        headers = {"apikey": secret_key}
        if secret_key.startswith("eyJ"):
            headers["Authorization"] = f"Bearer {secret_key}"
        return headers

    async def create_staff_identity(self, email: str, password: str) -> UUID:
        response = await request(
            self.client, "POST", self.url("auth/v1/admin/users"), headers=self.service_headers(),
            json={"email": email, "password": password, "email_confirm": True},
        )
        if response.status_code in (400, 409, 422):
            payload = response_json(response)
            code = payload.get("error_code") if isinstance(payload, dict) else None
            if response.status_code == 409 or code in ("email_exists", "user_already_exists"):
                raise ApiError(409, "staff_email_exists", "An account already uses this email address.")
            raise ApiError(422, "staff_identity_rejected", "Supabase could not create an account with this email address.")
        if response.status_code == 429:
            raise ApiError(429, "rate_limited", "Too many account requests. Try again later.")
        if not response.is_success:
            raise bad_upstream()
        try:
            return UUID(str(response_json(response)["id"]))
        except (KeyError, TypeError, ValueError):
            raise bad_upstream() from None

    async def discard_unprovisioned_identity(self, user_id: UUID) -> None:
        response = await request(
            self.client, "DELETE", self.url(f"auth/v1/admin/users/{user_id}"), headers=self.service_headers(),
        )
        if not response.is_success and response.status_code != 404:
            raise bad_upstream()


def database_error(response: httpx.Response, resource: str) -> ApiError:
    if response.status_code >= 500:
        return unavailable()
    if response.status_code == 401:
        return authentication_required()
    try:
        error = response.json()
    except ValueError:
        error = None
    code = error.get("code") if isinstance(error, dict) else None
    if code == "23P01":
        return ApiError(409, "appointment_conflict", "The requested time overlaps an existing appointment.")
    if code == "PT409":
        return ApiError(409, "appointment_not_cancellable", "Only upcoming confirmed appointments can be cancelled.")
    if code == "PT422" and resource == "rpc/admin_review_doctor_request":
        return ApiError(422, "doctor_email_unconfirmed", "The doctor must confirm their email before approval.")
    if code == "23505":
        return ApiError(409, "duplicate_resource", "A resource with these details already exists.")
    if code in ("P0002", "PGRST116"):
        return not_found()
    if code == "PGRST202" and resource.startswith("rpc/admin_"):
        return ApiError(503, "staff_management_unavailable", "Staff management requires the latest database migration.")
    if code == "PGRST202" and resource in ("rpc/platform_booking_totals", "rpc/clinic_staff_directory"):
        return ApiError(503, "workspace_reporting_unavailable", "This panel requires database migration 20261122000700.")
    if code == "PGRST202" and resource in ("rpc/patient_available_slots", "rpc/take_patient_voice_quota"):
        return ApiError(503, "patient_mobile_unavailable", "This feature requires database migration 20261122000800.")
    if response.status_code == 403 or code == "42501":
        if resource == "rpc/book_appointment":
            return ApiError(403, "clinic_permission_required", "A patient profile and an active permission for this clinic are required.")
        return ApiError(403, "forbidden", "You do not have permission to perform this action.")
    if code == "22023" and resource == "rpc/book_appointment":
        return ApiError(422, "invalid_appointment_time", "Choose a future time within the schedule's open availability.")
    if code in ("23503", "23514", "22023", "22P02"):
        return ApiError(422, "invalid_resource", "The supplied resource or relationship is invalid.")
    return bad_upstream()


class DataClient:
    def __init__(self, client: httpx.AsyncClient, url: str, headers: dict[str, str]):
        self.client = client
        self.url = url
        self.headers = headers

    async def send(
        self, method: str, resource: str, *, params: dict | None = None,
        data: dict | None = None, prefer: str | None = None,
    ) -> Any:
        headers = self.headers | ({"Prefer": prefer} if prefer else {})
        response = await request(
            self.client, method, f"{self.url}/{resource}", headers=headers, params=params, json=data,
        )
        if not response.is_success:
            raise database_error(response, resource)
        return response_json(response) if response.content else None

    async def rows(
        self, table: str, *, filters: dict | None = None, limit: int = 100,
        offset: int = 0, order: str = "id.asc", conditions: dict | None = None,
    ) -> list[dict]:
        params = {"limit": limit, "offset": offset, "order": order}
        for key, value in (filters or {}).items():
            if value is not None:
                params[key] = f"eq.{str(value).lower() if isinstance(value, bool) else value}"
        params.update(conditions or {})
        rows = await self.send("GET", table, params=params)
        if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
            raise bad_upstream()
        return rows

    async def find(self, table: str, **filters: Any) -> dict | None:
        rows = await self.rows(table, filters=filters, limit=1)
        return rows[0] if rows else None

    async def record(self, table: str, record_id: UUID | str) -> dict:
        row = await self.find(table, id=record_id)
        if row is None:
            raise not_found()
        return row

    async def insert(self, table: str, data: dict) -> dict:
        rows = await self.send("POST", table, data=data, prefer="return=representation,missing=default")
        if not rows:
            raise bad_upstream()
        return rows[0]

    async def update(self, table: str, record_id: UUID, data: dict, **conditions: str) -> dict | None:
        rows = await self.send(
            "PATCH", table, params={"id": f"eq.{record_id}", **conditions}, data=data,
            prefer="return=representation",
        )
        return rows[0] if rows else None

    async def rpc_uuid(self, name: str, data: dict) -> UUID:
        value = await self.send("POST", f"rpc/{name}", data=data)
        try:
            return UUID(str(value))
        except ValueError:
            raise bad_upstream() from None
