from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query

from app.api.dependencies import Actor, Paging, page
from app.api.schemas import Page, Patient, PatientProfile
from app.core.errors import ApiError, not_found

router = APIRouter(prefix="/patients", tags=["Patients"])


@router.get("")
async def list_patients(
    actor: Actor, paging: Paging, clinic_id: UUID | None = None, doctor_id: UUID | None = None,
    patient_ids: Annotated[list[UUID] | None, Query(max_length=100)] = None,
    q: Annotated[str | None, Query(min_length=1, max_length=100)] = None,
) -> Page[Patient]:
    """List the patient profiles visible to the signed-in user."""
    conditions = {}
    if clinic_id is not None:
        conditions = {
            "select": "id,display_name,created_at,updated_at,appointments()",
            "appointments": "not.is.null", "appointments.clinic_id": f"eq.{clinic_id}",
        }
    if doctor_id is not None:
        if clinic_id is None:
            raise ApiError(422, "clinic_required", "Select a clinic when filtering by doctor.")
        conditions.update({"appointments.doctor_id": f"eq.{doctor_id}", "appointments.status": "in.(confirmed,completed)"})
    if patient_ids:
        conditions["id"] = f"in.({','.join(map(str, patient_ids))})"
    if q and q.strip():
        conditions["display_name"] = f"ilike.*{q.strip()}*"
    return await page(actor.data, "patients", paging, order="display_name.asc,id.asc", conditions=conditions)


@router.get("/me")
async def get_my_profile(actor: Actor) -> Patient:
    profile = await actor.data.find("patients", user_id=actor.user.id)
    if profile is None:
        raise not_found()
    return profile


@router.put("/me")
async def save_my_profile(body: PatientProfile, actor: Actor) -> Patient:
    """Create or update the signed-in patient's profile. Staff roles require separate provisioning."""
    patient_id = await actor.data.rpc_uuid("upsert_patient_profile", {"patient_name": body.display_name})
    return await actor.data.record("patients", patient_id)


@router.get("/{patient_id}")
async def get_patient(patient_id: UUID, actor: Actor) -> Patient:
    return await actor.data.record("patients", patient_id)
