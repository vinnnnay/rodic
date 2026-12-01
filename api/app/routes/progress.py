from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select

from app.deps import CurrentUser, DbSession, ensure_package_access, require_roles
from app.errors import NotFound
from app.models import Package, User
from app.services.dashboard_service import dashboard, stuck_report
from app.services.progress_service import as_on_moment, progress_for_package

router = APIRouter(tags=["progress"])


@router.get("/progress")
def progress(
    db: DbSession,
    user: User = Depends(require_roles("pm", "admin")),
    package: str = Query(..., description="Package code or id"),
    as_on: date | None = None,
) -> dict:
    row = _package_by_ref(db, package)
    ensure_package_access(user, row.id)
    return progress_for_package(db, row.id, as_on_moment(as_on))


@router.get("/dashboard/{package_id}")
def get_dashboard(
    package_id: int,
    db: DbSession,
    user: User = Depends(require_roles("pm", "admin", "engineer")),
) -> dict:
    ensure_package_access(user, package_id)
    return dashboard(db, package_id)


@router.get("/stuck")
def stuck(
    db: DbSession,
    user: User = Depends(require_roles("pm", "engineer", "admin")),
    package: str = Query(..., description="Package code or id"),
) -> dict:
    row = _package_by_ref(db, package)
    ensure_package_access(user, row.id)
    return stuck_report(db, row.id)


def _package_by_ref(db: DbSession, reference: str) -> Package:
    if reference.isdigit():
        row = db.get(Package, int(reference))
    else:
        row = db.scalar(select(Package).where(Package.code == reference.upper()))
    if row is None:
        raise NotFound("Package not found")
    return row
