import logging
from collections.abc import Callable

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.exceptions import HTTPException

logger = logging.getLogger(__name__)


class ErrorDetail(BaseModel):
    code: str
    message: str


class ErrorResponse(BaseModel):
    error: ErrorDetail


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(code)
        self.status = status
        self.code = code
        self.message = message


def error_response(error: ApiError) -> JSONResponse:
    headers = {"WWW-Authenticate": "Bearer"} if error.status == 401 else None
    return JSONResponse(
        {"error": {"code": error.code, "message": error.message}},
        status_code=error.status,
        headers=headers,
    )


def not_found() -> ApiError:
    return ApiError(404, "not_found", "The requested resource was not found.")


def unavailable() -> ApiError:
    return ApiError(503, "integration_unavailable", "A required service is unavailable.")


def bad_upstream() -> ApiError:
    return ApiError(502, "upstream_error", "A required service returned an unexpected response.")


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def handle_api_error(request: Request, exc: ApiError) -> JSONResponse:
        return error_response(exc)

    @app.exception_handler(RequestValidationError)
    async def handle_validation(request: Request, exc: RequestValidationError) -> JSONResponse:
        return error_response(ApiError(422, "validation_error", "One or more request fields are invalid."))

    @app.exception_handler(HTTPException)
    async def handle_http_error(request: Request, exc: HTTPException) -> JSONResponse:
        if exc.status_code == 404:
            return error_response(not_found())
        response = error_response(ApiError(exc.status_code, "http_error", "The request could not be completed."))
        response.headers.update(exc.headers or {})
        return response

    @app.middleware("http")
    async def handle_unexpected_errors(request: Request, call_next: Callable):
        try:
            return await call_next(request)
        except Exception:
            logger.error("An unhandled API error occurred")
            return error_response(ApiError(500, "internal_error", "An unexpected error occurred."))
