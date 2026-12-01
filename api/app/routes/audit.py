from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select

from app.deps import DbSession, require_roles
from app.models import AuditLog, User
from app.serializers import audit_out
from app.services.audit import verify_chain

router = APIRouter(prefix="/audit", tags=["audit"])


@router.get("")
def list_audit(
    db: DbSession,
    user: User = Depends(require_roles("admin", "pm")),
    entity: str | None = None,
    entity_id: str | None = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> list[dict]:
    query = select(AuditLog).order_by(AuditLog.id.desc()).limit(limit)
    if entity:
        query = query.where(AuditLog.entity == entity)
    if entity_id:
        query = query.where(AuditLog.entity_id == str(entity_id))
    return [audit_out(row) for row in db.scalars(query).all()]


@router.get("/verify")
def verify(
    db: DbSession,
    user: User = Depends(require_roles("admin", "pm")),
) -> dict:
    return verify_chain(db)
