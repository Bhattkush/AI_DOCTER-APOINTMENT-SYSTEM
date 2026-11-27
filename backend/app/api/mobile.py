from typing import Annotated
from uuid import UUID

import httpx
from fastapi import APIRouter, Query, Request, Response
from pydantic import BaseModel, Field

from app.api.dependencies import Actor, Paging, SupabaseDep
from app.api.payments import own_patient
from app.api.schemas import Input, Page, TimeWindow
from app.core.errors import ApiError, bad_upstream

router = APIRouter(prefix="/patient-mobile", tags=["Patient mobile"])
MAX_AUDIO_BYTES = 2_000_000


class Slot(TimeWindow):
    schedule_id: UUID


class PushDevice(Input):
    expo_token: str = Field(max_length=200, pattern=r"^(ExpoPushToken|ExponentPushToken)\[[A-Za-z0-9_-]+\]$")


class Transcript(BaseModel):
    text: str


@router.get("/doctors/{doctor_id}/slots")
async def available_slots(doctor_id: UUID, actor: Actor, paging: Paging,
    days: Annotated[int, Query(ge=1, le=31)] = 14,
) -> Page[Slot]:
    await own_patient(actor)
    rows = await actor.data.send("POST", "rpc/patient_available_slots", data={
        "target_doctor": str(doctor_id), "horizon_days": days, "page_size": paging.limit + 1,
        "page_offset": paging.offset,
    })
    if not isinstance(rows, list):
        raise bad_upstream()
    return Page[Slot](items=rows[:paging.limit], limit=paging.limit, offset=paging.offset, has_more=len(rows) > paging.limit)


@router.put("/push-device", status_code=204)
async def register_push_device(body: PushDevice, request: Request, actor: Actor, supabase: SupabaseDep) -> Response:
    await own_patient(actor)
    if not request.app.state.settings.expo_push_enabled:
        raise ApiError(503, "push_unavailable", "Push delivery hasn’t been enabled. You can still check your in-app notifications.")
    await supabase.service_data().send("POST", "patient_push_devices", params={"on_conflict": "expo_token"},
        prefer="resolution=merge-duplicates,return=minimal",
        data={"user_id": str(actor.user.id), "expo_token": body.expo_token})
    return Response(status_code=204)


@router.delete("/push-device", status_code=204)
async def remove_push_device(body: PushDevice, actor: Actor, supabase: SupabaseDep) -> Response:
    await supabase.service_data().send("DELETE", "patient_push_devices",
        params={"user_id": f"eq.{actor.user.id}", "expo_token": f"eq.{body.expo_token}"})
    return Response(status_code=204)


@router.post("/voice-search", openapi_extra={"requestBody": {"required": True, "content": {
    "audio/mp4": {"schema": {"type": "string", "format": "binary"}},
}}})
async def voice_search(request: Request, actor: Actor) -> Transcript:
    await own_patient(actor)
    key = request.app.state.settings.ai_voice_api_key
    if key is None:
        raise ApiError(503, "voice_unavailable", "Voice search is unavailable. You can type your search.")
    if request.headers.get("content-type", "").split(";")[0].lower() not in ("audio/mp4", "audio/m4a"):
        raise ApiError(415, "unsupported_audio", "Send a short M4A voice recording.")
    audio = bytearray()
    async for chunk in request.stream():
        if len(audio) + len(chunk) > MAX_AUDIO_BYTES:
            raise ApiError(413, "audio_too_large", "Record a shorter voice search.")
        audio.extend(chunk)
    if len(audio) < 12 or audio[4:8] != b"ftyp":
        raise ApiError(422, "invalid_audio", "The recording could not be read. Please try again.")
    if await actor.data.send("POST", "rpc/take_patient_voice_quota") is not True:
        raise ApiError(429, "voice_limit", "You’ve reached the hourly voice limit. You can still type a search.")
    try:
        response = await request.app.state.http_client.post(
            "https://api.openai.com/v1/audio/transcriptions", timeout=30,
            headers={"Authorization": f"Bearer {key.get_secret_value()}"},
            data={"model": "gpt-4o-mini-transcribe"},
            files={"file": ("search.m4a", bytes(audio), "audio/mp4")},
        )
        text = response.json().get("text") if response.is_success else None
    except (httpx.HTTPError, ValueError, AttributeError):
        text = None
    if not isinstance(text, str) or not text.strip():
        raise ApiError(502, "transcription_unavailable", "We couldn’t transcribe that recording. Try again or type a search.")
    return Transcript(text=text.strip()[:250])
