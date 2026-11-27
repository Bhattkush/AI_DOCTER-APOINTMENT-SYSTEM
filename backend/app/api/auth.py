import asyncio

from fastapi import APIRouter, Request, Response
from pydantic import Field, SecretStr, ValidationError, model_validator

from app.api.dependencies import Actor, SupabaseDep, Token
from app.api.schemas import Account, ClinicMembership, Credentials, Email, Input, Refresh, Registration, RegistrationAccepted, Session
from app.api.staff import StrongPassword
from app.core.errors import ApiError, bad_upstream

router = APIRouter(prefix="/auth", tags=["Authentication"])


class PasswordChange(Input):
    current_password: SecretStr = Field(min_length=1, max_length=256)
    new_password: SecretStr = Field(min_length=8, max_length=256)


class RecoveryRequest(Input):
    email: Email


class RecoveryReset(Input):
    token_hash: SecretStr = Field(min_length=12, max_length=512)
    password: StrongPassword
    confirm_password: SecretStr = Field(min_length=8, max_length=72)

    @model_validator(mode="after")
    def require_matching_password(self):
        if self.password != self.confirm_password:
            raise ValueError("Passwords must match")
        return self


def credentials_payload(body: Credentials) -> dict[str, str]:
    return {"email": body.email, "password": body.password.get_secret_value()}


def session(payload: object) -> Session:
    try:
        return Session.model_validate(payload)
    except ValidationError:
        raise bad_upstream() from None


@router.post("/register", status_code=202, summary="Register a Supabase Auth account")
async def register(body: Registration, supabase: SupabaseDep) -> RegistrationAccepted:
    """Complete any required email confirmation before signing in and creating a patient profile."""
    await supabase.auth("POST", "signup", data=credentials_payload(body))
    return RegistrationAccepted()


@router.post("/login", summary="Exchange email and password for a Supabase session")
async def login(body: Credentials, supabase: SupabaseDep) -> Session:
    payload = await supabase.auth(
        "POST", "token", params={"grant_type": "password"}, data=credentials_payload(body),
    )
    return session(payload)


@router.post("/recovery", status_code=202)
async def request_recovery(body: RecoveryRequest, request: Request, supabase: SupabaseDep) -> RegistrationAccepted:
    try:
        await supabase.auth("POST", "recover", data={"email": body.email.lower()},
            params={"redirect_to": str(request.app.state.settings.staff_portal_url)})
    except ApiError as error:
        if error.status != 401:
            raise
    return RegistrationAccepted()


@router.post("/recovery/reset", status_code=204)
async def reset_password(body: RecoveryReset, supabase: SupabaseDep) -> Response:
    try:
        recovery = session(await supabase.auth("POST", "verify", data={
            "type": "recovery", "token_hash": body.token_hash.get_secret_value(),
        }))
    except ApiError as error:
        if error.status == 401:
            raise ApiError(422, "recovery_expired", "This reset link is invalid or expired. Request a new link.") from None
        raise
    try:
        await supabase.auth("PUT", "user", token=recovery.access_token,
            data={"password": body.password.get_secret_value()})
    except ApiError as error:
        if error.status == 401:
            raise ApiError(422, "password_rejected", "The password change was rejected. Request a new link and use a different password.") from None
        raise
    finally:
        try:
            await supabase.auth("POST", "logout", token=recovery.access_token, params={"scope": "local"})
        except ApiError:
            pass
    return Response(status_code=204)


@router.post("/refresh", summary="Rotate a refresh token")
async def refresh(body: Refresh, supabase: SupabaseDep) -> Session:
    payload = await supabase.auth(
        "POST", "token", params={"grant_type": "refresh_token"},
        data={"refresh_token": body.refresh_token.get_secret_value()},
    )
    return session(payload)


@router.post("/logout", status_code=204, summary="Sign out the current Supabase session")
async def logout(supabase: SupabaseDep, token: Token) -> Response:
    await supabase.auth("POST", "logout", token=token, params={"scope": "local"})
    return Response(status_code=204)


@router.get("/me", summary="Get the signed-in account and its application roles")
async def current_account(actor: Actor) -> Account:
    own = {"user_id": actor.user.id}
    profile, roles, staff, doctors = await asyncio.gather(
        actor.data.find("users", id=actor.user.id),
        actor.data.rows("user_roles", filters=own, order="role.asc"),
        actor.data.rows("clinic_staff", filters={**own, "is_active": True}, limit=1000, order="clinic_id.asc,role.asc"),
        actor.data.rows("doctors", filters={**own, "is_active": True}, limit=1000),
    )
    doctor_ids = {row["clinic_id"]: row["id"] for row in doctors}
    return Account(
        **actor.user.model_dump(), display_name=profile["display_name"] if profile else None,
        roles=[row["role"] for row in roles],
        memberships=[ClinicMembership(
            clinic_id=row["clinic_id"], role=row["role"],
            doctor_id=doctor_ids.get(row["clinic_id"]) if row["role"] == "doctor" else None,
        ) for row in staff],
    )


@router.put("/password", status_code=204, summary="Change the signed-in account password")
async def change_password(body: PasswordChange, actor: Actor, supabase: SupabaseDep) -> Response:
    current = body.current_password.get_secret_value()
    new = body.new_password.get_secret_value()
    if current == new:
        raise ApiError(422, "password_unchanged", "Choose a different password.")
    if not actor.user.email:
        raise ApiError(422, "email_required", "This account does not have an email password login.")
    try:
        temporary = session(await supabase.auth("POST", "token", params={"grant_type": "password"},
            data={"email": actor.user.email, "password": current}))
    except ApiError as error:
        if error.status == 401:
            raise ApiError(422, "current_password_incorrect", "Your current password is incorrect.") from None
        raise
    try:
        verified = await supabase.auth("GET", "user", token=temporary.access_token)
        if not isinstance(verified, dict) or verified.get("id") != str(actor.user.id):
            raise ApiError(403, "account_changed", "Sign in again before changing your password.")
        try:
            await supabase.auth("PUT", "user", token=temporary.access_token, data={"password": new})
        except ApiError as error:
            if error.status == 401:
                raise ApiError(422, "password_rejected", "The password change was rejected. Choose a stronger password and try again.") from None
            raise
    finally:
        try:
            await supabase.auth("POST", "logout", token=temporary.access_token, params={"scope": "local"})
        except ApiError:
            pass
    return Response(status_code=204)
