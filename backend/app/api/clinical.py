from uuid import UUID

from fastapi import APIRouter

from app.api.dependencies import Actor, Paging, page
from app.api.schemas import MedicalRecord, MedicalRecordCreate, Page, Prescription, PrescriptionCreate

router = APIRouter()


async def encounter_fields(appointment_id: UUID, actor: Actor) -> dict:
    appointment = await actor.data.record("appointments", appointment_id)
    return {
        "appointment_id": str(appointment_id), "clinic_id": appointment["clinic_id"],
        "doctor_id": appointment["doctor_id"], "patient_id": appointment["patient_id"],
    }


@router.get("/prescriptions", tags=["Prescriptions"])
async def list_prescriptions(
    actor: Actor, paging: Paging, appointment_id: UUID | None = None, patient_id: UUID | None = None,
    clinic_id: UUID | None = None, doctor_id: UUID | None = None,
) -> Page[Prescription]:
    return await page(actor.data, "prescriptions", paging, filters={
        "appointment_id": appointment_id, "patient_id": patient_id, "clinic_id": clinic_id, "doctor_id": doctor_id,
    })


@router.get("/prescriptions/{prescription_id}", tags=["Prescriptions"])
async def get_prescription(prescription_id: UUID, actor: Actor) -> Prescription:
    return await actor.data.record("prescriptions", prescription_id)


@router.post("/prescriptions", tags=["Prescriptions"], status_code=201)
async def create_prescription(body: PrescriptionCreate, actor: Actor) -> Prescription:
    """Create a prescription as the doctor assigned to the confirmed or completed encounter."""
    fields = await encounter_fields(body.appointment_id, actor)
    return await actor.data.insert("prescriptions", {**fields, "instructions": body.instructions})


@router.get("/medical-records", tags=["Medical records"])
async def list_medical_records(
    actor: Actor, paging: Paging, appointment_id: UUID | None = None, patient_id: UUID | None = None,
    clinic_id: UUID | None = None, doctor_id: UUID | None = None,
) -> Page[MedicalRecord]:
    return await page(actor.data, "medical_records", paging, filters={
        "appointment_id": appointment_id, "patient_id": patient_id, "clinic_id": clinic_id, "doctor_id": doctor_id,
    })


@router.get("/medical-records/{record_id}", tags=["Medical records"])
async def get_medical_record(record_id: UUID, actor: Actor) -> MedicalRecord:
    return await actor.data.record("medical_records", record_id)


@router.post("/medical-records", tags=["Medical records"], status_code=201)
async def create_medical_record(body: MedicalRecordCreate, actor: Actor) -> MedicalRecord:
    """Add clinical notes as the doctor assigned to the confirmed or completed encounter."""
    fields = await encounter_fields(body.appointment_id, actor)
    return await actor.data.insert("medical_records", {**fields, "title": body.title, "notes": body.notes})
