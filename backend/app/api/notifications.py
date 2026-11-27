from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter

from app.api.dependencies import Actor, Paging, page
from app.api.schemas import Notification, Page

router = APIRouter(prefix="/notifications", tags=["Notifications"])


@router.get("")
async def list_notifications(actor: Actor, paging: Paging, unread_only: bool = False) -> Page[Notification]:
    conditions = {"read_at": "is.null"} if unread_only else None
    return await page(actor.data, "notifications", paging, conditions=conditions)


@router.get("/{notification_id}")
async def get_notification(notification_id: UUID, actor: Actor) -> Notification:
    return await actor.data.record("notifications", notification_id)


@router.post("/{notification_id}/read")
async def mark_read(notification_id: UUID, actor: Actor) -> Notification:
    """Mark the recipient's notification as read, preserving its original read timestamp on retries."""
    updated = await actor.data.update(
        "notifications", notification_id, {"read_at": datetime.now(UTC).isoformat()}, read_at="is.null",
    )
    return updated or await actor.data.record("notifications", notification_id)
