from __future__ import annotations

from fastapi import APIRouter

from app.deps import CurrentUser, DbSession
from app.errors import NotFound
from app.models import RFISegment
from app.schemas import RevokeRequest
from app.services.rfi_service import revoke_segment

router = APIRouter(prefix="/segments", tags=["segments"])


@router.post("/{segment_id}/revoke")
def revoke(segment_id: int, payload: RevokeRequest, user: CurrentUser, db: DbSession) -> dict:
    segment = db.get(RFISegment, segment_id)
    if segment is None:
        raise NotFound("Segment not found")
    return revoke_segment(
        db,
        user=user,
        segment=segment,
        reason=payload.reason,
        expected_version=payload.expected_version,
    )
