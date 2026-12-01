from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Header, Query, status
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.deps import CurrentUser, DbSession, ensure_rfi_access
from app.errors import NotFound, ValidationFailed
from app.models import RFI
from app.schemas import ActionRequest, DecisionRequest, InspectRequest, RFICreate, RFIUpdate, ScheduleRequest
from app.serializers import rfi_out
from app.services import idempotency, rfi_service

router = APIRouter(prefix="/rfis", tags=["rfis"])


def _load_rfi(db, rfi_id: int) -> RFI:
    rfi = db.scalar(
        select(RFI).options(selectinload(RFI.segments), selectinload(RFI.layer)).where(RFI.id == rfi_id)
    )
    if rfi is None:
        raise NotFound("RFI not found")
    return rfi


@router.post("", status_code=status.HTTP_201_CREATED)
def create(payload: RFICreate, user: CurrentUser, db: DbSession) -> dict:
    result = rfi_service.create_rfi(
        db,
        user=user,
        package_id=payload.package_id,
        layer_id=payload.layer_id,
        start=int(payload.from_ch),
        end=int(payload.to_ch),
        description=payload.description,
        assigned_engineer=payload.assigned_engineer,
    )
    return result


@router.get("")
def list_rfis(
    user: CurrentUser,
    db: DbSession,
    package_id: int | None = None,
    layer_id: int | None = None,
    status_filter: Annotated[str | None, Query(alias="status")] = None,
    limit: int = Query(default=100, ge=1, le=250),
) -> list[dict]:
    query = select(RFI).options(selectinload(RFI.segments), selectinload(RFI.layer)).order_by(RFI.id.desc())
    if user.role not in {"pm", "admin"}:
        query = query.where(RFI.package_id == user.package_id)
    if package_id is not None:
        query = query.where(RFI.package_id == package_id)
    if layer_id is not None:
        query = query.where(RFI.layer_id == layer_id)
    if status_filter:
        statuses = [item.strip().upper() for item in status_filter.split(",") if item.strip()]
        query = query.where(RFI.status.in_(statuses))
    query = query.limit(limit)
    rows = db.scalars(query).all()
    return [rfi_out(row) for row in rows]


@router.get("/{rfi_id}")
def detail(rfi_id: int, user: CurrentUser, db: DbSession) -> dict:
    rfi = _load_rfi(db, rfi_id)
    ensure_rfi_access(user, rfi)
    return rfi_service.get_rfi(db, rfi_id)


@router.patch("/{rfi_id}")
def edit(rfi_id: int, payload: RFIUpdate, user: CurrentUser, db: DbSession) -> dict:
    rfi = _load_rfi(db, rfi_id)
    ensure_rfi_access(user, rfi)
    return rfi_service.update_rfi(
        db,
        user=user,
        rfi=rfi,
        start=int(payload.from_ch) if payload.from_ch is not None else None,
        end=int(payload.to_ch) if payload.to_ch is not None else None,
        description=payload.description,
    )


@router.post("/{rfi_id}/submit")
def submit(
    rfi_id: int,
    payload: ActionRequest,
    user: CurrentUser,
    db: DbSession,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> dict:
    rfi = _load_rfi(db, rfi_id)
    ensure_rfi_access(user, rfi)
    endpoint = f"POST /rfis/{rfi_id}/submit"
    replay = idempotency.begin(db, user, idempotency_key, endpoint)
    if replay is not None:
        return replay
    try:
        result = rfi_service.submit_rfi(db, user=user, rfi=rfi, expected_version=payload.expected_version)
    except Exception:
        idempotency.abort(db, user, idempotency_key, endpoint)
        raise
    idempotency.finish(db, user, idempotency_key, endpoint, result)
    return result


@router.post("/{rfi_id}/schedule")
def schedule(rfi_id: int, payload: ScheduleRequest, user: CurrentUser, db: DbSession) -> dict:
    rfi = _load_rfi(db, rfi_id)
    ensure_rfi_access(user, rfi)
    return rfi_service.schedule_rfi(
        db,
        user=user,
        rfi=rfi,
        scheduled_for=payload.scheduled_for,
        expected_version=payload.expected_version,
    )


@router.post("/{rfi_id}/inspect")
def inspect(rfi_id: int, payload: InspectRequest, user: CurrentUser, db: DbSession) -> dict:
    rfi = _load_rfi(db, rfi_id)
    ensure_rfi_access(user, rfi)
    return rfi_service.inspect_rfi(
        db, user=user, rfi=rfi, notes=payload.notes, expected_version=payload.expected_version
    )


@router.post("/{rfi_id}/decision")
def decision(
    rfi_id: int,
    payload: DecisionRequest,
    user: CurrentUser,
    db: DbSession,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> dict:
    rfi = _load_rfi(db, rfi_id)
    ensure_rfi_access(user, rfi)
    try:
        ranges = [item.as_tuple() for item in payload.approved_ranges]
    except ValueError as exc:
        raise ValidationFailed("INVALID_RANGE", str(exc)) from exc
    endpoint = f"POST /rfis/{rfi_id}/decision"
    replay = idempotency.begin(db, user, idempotency_key, endpoint)
    if replay is not None:
        return replay
    try:
        result, child = rfi_service.decide_rfi(
            db,
            user=user,
            rfi=rfi,
            decision=payload.decision,
            reason=payload.reason,
            approved_ranges_in=ranges,
            expected_version=payload.expected_version,
        )
    except Exception:
        idempotency.abort(db, user, idempotency_key, endpoint)
        raise
    response = {"rfi": result, "revision": child}
    idempotency.finish(db, user, idempotency_key, endpoint, response)
    return response


@router.post("/{rfi_id}/resubmit")
def resubmit(rfi_id: int, user: CurrentUser, db: DbSession) -> dict:
    rfi = _load_rfi(db, rfi_id)
    ensure_rfi_access(user, rfi)
    return rfi_service.resubmit_rfi(db, user=user, rfi=rfi)
