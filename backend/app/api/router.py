from fastapi import APIRouter

from app.api import appointments, auth, catalog, clinical, health, mobile, notifications, patients, payments, staff, staff_registrations, workspace
from app.core.errors import ErrorResponse

api_router = APIRouter(
    prefix="/api/v1",
    responses={
        400: {"model": ErrorResponse, "description": "Malformed or unsigned request"},
        401: {"model": ErrorResponse, "description": "Authentication required"},
        403: {"model": ErrorResponse, "description": "Permission denied"},
        404: {"model": ErrorResponse, "description": "Resource not found"},
        409: {"model": ErrorResponse, "description": "Resource conflict"},
        413: {"model": ErrorResponse, "description": "Request body too large"},
        422: {"model": ErrorResponse, "description": "Invalid request"},
        429: {"model": ErrorResponse, "description": "Rate limited"},
        502: {"model": ErrorResponse, "description": "Upstream response error"},
        503: {"model": ErrorResponse, "description": "Required service unavailable"},
    },
)
for module in (health, auth, catalog, patients, appointments, payments, clinical, notifications, staff, staff_registrations, workspace, mobile):
    api_router.include_router(module.router)
