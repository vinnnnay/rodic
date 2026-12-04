from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.config import get_settings
from app.db import SessionLocal
from app.errors import AppError
from app.routes import admin, audit, auth, packages, plans, progress, rfis, segments

settings = get_settings()

app = FastAPI(
    title="RFI Workflow API",
    version="1.0.0",
    description="Approved RFIs are the only source of progress.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(AppError)
async def app_error_handler(_request: Request, exc: AppError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"code": exc.code, "message": exc.message, "details": exc.details},
    )


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_request: Request, exc: RequestValidationError) -> JSONResponse:
    errors = []
    for error in exc.errors():
        errors.append(
            {
                "loc": [str(item) for item in error.get("loc", [])],
                "msg": str(error.get("msg", "Invalid value")),
                "type": str(error.get("type", "value_error")),
            }
        )
    return JSONResponse(
        status_code=422,
        content={
            "code": "VALIDATION_ERROR",
            "message": "Some fields are invalid. Please check the highlighted values.",
            "details": {"errors": jsonable_encoder(errors)},
        },
    )


@app.exception_handler(IntegrityError)
async def integrity_error_handler(_request: Request, exc: IntegrityError) -> JSONResponse:
    constraint = ""
    sqlstate = ""
    orig = getattr(exc, "orig", None)
    diag = getattr(orig, "diag", None)
    if diag is not None:
        constraint = getattr(diag, "constraint_name", "") or ""
    sqlstate = getattr(orig, "sqlstate", "") or ""
    if sqlstate == "23P01" or constraint == "no_overlap_active":
        return JSONResponse(
            status_code=409,
            content={
                "code": "OVERLAP",
                "message": "An active RFI already covers part of this stretch for the same layer.",
                "details": {"constraint": constraint or "no_overlap_active"},
            },
        )
    if sqlstate == "23505":
        return JSONResponse(
            status_code=409,
            content={
                "code": "DUPLICATE",
                "message": "That record already exists.",
                "details": {"constraint": constraint},
            },
        )
    return JSONResponse(
        status_code=409,
        content={
            "code": "DATABASE_CONFLICT",
            "message": "The change could not be saved because another change conflicts with it.",
            "details": {"constraint": constraint},
        },
    )


for router in (auth.router, rfis.router, packages.router, progress.router, plans.router, audit.router, segments.router, admin.router):
    app.include_router(router)


@app.get("/health", tags=["system"])
def health() -> dict:
    db = SessionLocal()
    try:
        db.execute(text("SELECT 1"))
        return {"status": "ok"}
    finally:
        db.close()


@app.get("/", tags=["system"])
def root() -> dict:
    return {
        "name": "RFI Workflow API",
        "docs": "/docs",
        "principle": "Approved RFIs are the only source of progress.",
    }
