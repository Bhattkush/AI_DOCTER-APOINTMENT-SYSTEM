from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Request
from pydantic import AwareDatetime

from app.api.dependencies import Actor, Paging, SupabaseDep, page, update_record
from app.api.schemas import Appointment, AppointmentCreate, AppointmentStatus, Page, Schedule, ScheduleCreate, ScheduleUpdate
from app.core.errors import ApiError
from app.integrations.expo_push import send_appointment_notice

router = APIRouter()


def enqueue_push(background: BackgroundTasks, request: Request, supabase: SupabaseDep, appointment: dict) -> None:
    settings = request.app.state.settings
    if settings.expo_push_enabled and settings.supabase_secret_key:
        token = settings.expo_push_access_token
        background.add_task(send_appointment_notice, supabase.service_data(), request.app.state.http_client,
            appointment["patient_id"], token.get_secret_value() if token else None)


@router.get("/doctor-schedules", tags=["Doctor schedules"])
async def list_schedules(
    actor: Actor, paging: Paging, clinic_id: UUID | None = None, doctor_id: UUID | None = None,
    is_open: bool | None = None,
) -> Page[Schedule]:
    return await page(actor.data, "doctor_schedules", paging, order="starts_at.asc,id.asc", filters={
        "clinic_id": clinic_id, "doctor_id": doctor_id, "is_open": is_open,
    })


@router.get("/doctor-schedules/{schedule_id}", tags=["Doctor schedules"])
async def get_schedule(schedule_id: UUID, actor: Actor) -> Schedule:
    return await actor.data.record("doctor_schedules", schedule_id)


@router.post("/doctor-schedules", tags=["Doctor schedules"], status_code=201)
async def create_schedule(body: ScheduleCreate, actor: Actor) -> Schedule:
    """Create availability as an assigned doctor or an active admin of the clinic."""
    return await actor.data.insert("doctor_schedules", body.model_dump(mode="json"))


@router.patch("/doctor-schedules/{schedule_id}", tags=["Doctor schedules"])
async def update_schedule(schedule_id: UUID, body: ScheduleUpdate, actor: Actor) -> Schedule:
    """Open or close a window for new bookings. Existing appointments are preserved."""
    return await update_record(actor.data, "doctor_schedules", schedule_id, body.model_dump(mode="json"))


@router.get("/appointments", tags=["Appointments"])
async def list_appointments(
    actor: Actor, paging: Paging, clinic_id: UUID | None = None, doctor_id: UUID | None = None,
    patient_id: UUID | None = None, status: AppointmentStatus | None = None,
    starts_from: AwareDatetime | None = None, starts_before: AwareDatetime | None = None,
    sort: Literal["earliest", "latest"] = "latest",
) -> Page[Appointment]:
    if starts_from is not None and starts_before is not None and starts_from >= starts_before:
        raise ApiError(422, "invalid_date_range", "The start of the range must precede its end.")
    bounds = []
    if starts_from is not None:
        bounds.append(f"starts_at.gte.{starts_from.isoformat()}")
    if starts_before is not None:
        bounds.append(f"starts_at.lt.{starts_before.isoformat()}")
    conditions = {"and": f"({','.join(bounds)})"} if bounds else None
    order = "starts_at.asc,id.asc" if sort == "earliest" else "starts_at.desc,id.asc"
    return await page(actor.data, "appointments", paging, order=order, conditions=conditions, filters={
        "clinic_id": clinic_id, "doctor_id": doctor_id, "patient_id": patient_id, "status": status,
    })


@router.get("/appointments/{appointment_id}", tags=["Appointments"])
async def get_appointment(appointment_id: UUID, actor: Actor) -> Appointment:
    return await actor.data.record("appointments", appointment_id)


@router.post("/appointments", tags=["Appointments"], status_code=201)
async def book_appointment(body: AppointmentCreate, actor: Actor, request: Request,
    background: BackgroundTasks, supabase: SupabaseDep,
) -> Appointment:
    """Book as the signed-in patient. PostgreSQL checks permission, availability, and overlaps atomically."""
    appointment_id = await actor.data.rpc_uuid("book_appointment", {
        "target_schedule_id": str(body.schedule_id),
        "requested_start": body.starts_at.isoformat(),
        "requested_end": body.ends_at.isoformat(),
    })
    appointment = await actor.data.record("appointments", appointment_id)
    enqueue_push(background, request, supabase, appointment)
    return appointment


@router.post("/appointments/{appointment_id}/cancel", tags=["Appointments"])
async def cancel_appointment(appointment_id: UUID, actor: Actor, request: Request,
    background: BackgroundTasks, supabase: SupabaseDep,
) -> Appointment:
    """Cancel an upcoming booking as its patient, assigned doctor, or clinic administrator."""
    await actor.data.rpc_uuid("cancel_appointment", {"target_appointment_id": str(appointment_id)})
    appointment = await actor.data.record("appointments", appointment_id)
    enqueue_push(background, request, supabase, appointment)
    return appointment
