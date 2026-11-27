from dataclasses import dataclass
from typing import Annotated
from uuid import UUID

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import ValidationError

from app.api.schemas import AuthUser, Page, Pagination
from app.core.errors import bad_upstream, not_found
from app.integrations.supabase import DataClient, Supabase, authentication_required

bearer = HTTPBearer(auto_error=False, description="Supabase Auth access token")


def supabase_from(request: Request) -> Supabase:
    return Supabase(request.app.state.settings, request.app.state.http_client)


SupabaseDep = Annotated[Supabase, Depends(supabase_from)]


@dataclass(frozen=True)
class Authenticated:
    user: AuthUser
    data: DataClient


def access_token(credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]) -> str:
    if not credentials:
        raise authentication_required()
    return credentials.credentials


Token = Annotated[str, Depends(access_token)]


async def authenticated(supabase: SupabaseDep, token: Token) -> Authenticated:
    try:
        user = AuthUser.model_validate(await supabase.auth("GET", "user", token=token))
    except ValidationError:
        raise bad_upstream() from None
    return Authenticated(user, supabase.user_data(token))


Actor = Annotated[Authenticated, Depends(authenticated)]
Paging = Annotated[Pagination, Depends(Pagination)]


async def page(
    data: DataClient, table: str, paging: Pagination, *, filters: dict | None = None,
    conditions: dict | None = None, order: str = "created_at.desc,id.asc",
) -> Page:
    rows = await data.rows(
        table, limit=paging.limit + 1, offset=paging.offset, filters=filters,
        conditions=conditions, order=order,
    )
    return Page(
        items=rows[:paging.limit], limit=paging.limit, offset=paging.offset,
        has_more=len(rows) > paging.limit,
    )


async def update_record(data: DataClient, table: str, record_id: UUID, values: dict) -> dict:
    row = await data.update(table, record_id, values)
    if row is None:
        raise not_found()
    return row
