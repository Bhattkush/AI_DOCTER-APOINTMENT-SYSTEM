import re
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query

from app.api.dependencies import Actor, Paging, page, update_record
from app.api.schemas import (
    Clinic, ClinicCreate, ClinicUpdate, Doctor, DoctorCreate, DoctorUpdate, Page,
    Specialization, SpecializationCreate,
)

router = APIRouter()
Search = Annotated[str | None, Query(max_length=100)]


def matching_name(column: str, query: str | None) -> dict:
    terms = re.sub(r"[^\w\s'-]|_", " ", query or "").split()
    return {column: "ilike.*" + "*".join(terms) + "*"} if terms else {}


@router.get("/clinics", tags=["Clinics"])
async def list_clinics(actor: Actor, paging: Paging, is_active: bool | None = None, q: Search = None) -> Page[Clinic]:
    return await page(actor.data, "clinics", paging, filters={"is_active": is_active}, order="name.asc,id.asc",
        conditions=matching_name("name", q))


@router.get("/clinics/{clinic_id}", tags=["Clinics"])
async def get_clinic(clinic_id: UUID, actor: Actor) -> Clinic:
    return await actor.data.record("clinics", clinic_id)


@router.post("/clinics", tags=["Clinics"], status_code=201)
async def create_clinic(body: ClinicCreate, actor: Actor) -> Clinic:
    """Super Admin only."""
    return await actor.data.insert("clinics", body.model_dump(mode="json"))


@router.patch("/clinics/{clinic_id}", tags=["Clinics"])
async def update_clinic(clinic_id: UUID, body: ClinicUpdate, actor: Actor) -> Clinic:
    """Super Admin or an active administrator of this clinic."""
    return await update_record(actor.data, "clinics", clinic_id, body.model_dump(mode="json", exclude_unset=True))


@router.get("/specializations", tags=["Specializations"])
async def list_specializations(actor: Actor, paging: Paging) -> Page[Specialization]:
    return await page(actor.data, "specializations", paging, order="name.asc,id.asc")


@router.get("/specializations/{specialization_id}", tags=["Specializations"])
async def get_specialization(specialization_id: UUID, actor: Actor) -> Specialization:
    return await actor.data.record("specializations", specialization_id)


@router.post("/specializations", tags=["Specializations"], status_code=201)
async def create_specialization(body: SpecializationCreate, actor: Actor) -> Specialization:
    """Super Admin only."""
    return await actor.data.insert("specializations", body.model_dump(mode="json"))


@router.patch("/specializations/{specialization_id}", tags=["Specializations"])
async def update_specialization(specialization_id: UUID, body: SpecializationCreate, actor: Actor) -> Specialization:
    """Super Admin only."""
    return await update_record(actor.data, "specializations", specialization_id, body.model_dump(mode="json"))


@router.get("/doctors", tags=["Doctors"])
async def list_doctors(
    actor: Actor, paging: Paging, clinic_id: UUID | None = None, specialization_id: UUID | None = None,
    is_active: bool | None = None, q: Search = None,
) -> Page[Doctor]:
    return await page(actor.data, "doctors", paging, order="display_name.asc,id.asc", filters={
        "clinic_id": clinic_id, "specialization_id": specialization_id, "is_active": is_active,
    }, conditions=matching_name("display_name", q))


@router.get("/doctors/{doctor_id}", tags=["Doctors"])
async def get_doctor(doctor_id: UUID, actor: Actor) -> Doctor:
    return await actor.data.record("doctors", doctor_id)


@router.post("/doctors", tags=["Doctors"], status_code=201)
async def create_doctor(body: DoctorCreate, actor: Actor) -> Doctor:
    """Clinic Admin only. The doctor must already have active staff membership in the clinic."""
    return await actor.data.insert("doctors", body.model_dump(mode="json"))


@router.patch("/doctors/{doctor_id}", tags=["Doctors"])
async def update_doctor(doctor_id: UUID, body: DoctorUpdate, actor: Actor) -> Doctor:
    """Clinic Admin only, within the clinic managing this doctor profile."""
    return await update_record(actor.data, "doctors", doctor_id, body.model_dump(mode="json", exclude_unset=True))
