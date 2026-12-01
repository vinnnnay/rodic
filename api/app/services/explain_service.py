from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.domain import chainage
from app.models import Layer, Package, RFI, RFISegment
from app.range_utils import to_chainage_range
from app.services.progress_service import approved_ranges_at


def _current_pieces(db: Session, package_id: int, layer: Layer, at: datetime) -> list[dict[str, Any]]:
    pieces: list[dict[str, Any]] = []
    rfis = db.scalars(
        select(RFI)
        .options(selectinload(RFI.segments), selectinload(RFI.revisions))
        .where(RFI.package_id == package_id, RFI.layer_id == layer.id)
        .order_by(RFI.id)
    ).all()
    for rfi in rfis:
        for segment in rfi.segments:
            start, end = int(segment.span.lower), int(segment.span.upper)
            if segment.state == "APPROVED":
                pieces.append(
                    {
                        "start": start,
                        "end": end,
                        "kind": "DONE",
                        "rfi": rfi,
                        "at_risk": segment.at_risk,
                        "at": segment.approved_at,
                    }
                )
            elif segment.state == "REJECTED":
                pieces.append(
                    {"start": start, "end": end, "kind": "REJECTED_NEEDS_RESUBMIT", "rfi": rfi, "at": segment.rejected_at}
                )
            elif segment.state == "OPEN":
                kind = "AWAITING_INSPECTION" if rfi.status in {"SUBMITTED", "SCHEDULED", "INSPECTED"} else "READY_NOT_REQUESTED"
                pieces.append({"start": start, "end": end, "kind": kind, "rfi": rfi, "at": rfi.submitted_at})
    return pieces


def _fmt_date(value: datetime | None) -> str:
    if value is None:
        return "recently"
    return value.strftime("%d %b %Y").lstrip("0")


def explain_stretch(
    db: Session,
    package_id: int,
    layer: Layer,
    start: int,
    end: int,
    at: datetime | None = None,
) -> dict[str, Any]:
    at = at or datetime.now(timezone.utc)
    package = db.get(Package, package_id)
    if package is None:
        from app.errors import NotFound

        raise NotFound("Package not found")
    if start >= end:
        from app.errors import ValidationFailed

        raise ValidationFailed("INVALID_RANGE", "Start chainage must be before end chainage")
    if start < package.start_m or end > package.end_m:
        from app.errors import ValidationFailed

        raise ValidationFailed("OUT_OF_BOUNDS", "Stretch is outside the package")

    lower = (
        db.scalar(select(Layer).where(Layer.order_no == layer.order_no - 1))
        if layer.order_no > 1
        else None
    )
    lower_ranges = approved_ranges_at(db, package_id, lower.id, at) if lower else [(start, end)]
    lower_missing = chainage.subtract([(start, end)], lower_ranges)
    current = _current_pieces(db, package_id, layer, at)
    boundaries = {start, end}
    for lo, hi in lower_ranges:
        boundaries.update((lo, hi))
    for piece in current:
        boundaries.update((piece["start"], piece["end"]))

    ordered = sorted(point for point in boundaries if start <= point <= end)
    result: list[dict[str, Any]] = []
    for left, right in zip(ordered, ordered[1:], strict=False):
        if left >= right:
            continue
        point = left
        if chainage.overlaps([(left, right)], lower_missing):
            if lower is None:
                detail = "No lower layer exists"
            else:
                detail = f"{lower.code} not approved on {chainage.fmt(left)} to {chainage.fmt(right)}"
            entry = {
                "from_m": left,
                "to_m": right,
                **to_chainage_range(left, right),
                "reason": "BELOW_NOT_APPROVED",
                "message": detail,
                "details": {
                    "layer_code": lower.code if lower else None,
                    "missing": [[left, right]],
                },
            }
        else:
            covering = [piece for piece in current if piece["start"] <= point < piece["end"]]
            if not covering:
                approved_at = None
                lower_pieces = [(lo, hi) for lo, hi in lower_ranges if lo <= point < hi]
                if lower_pieces and lower:
                    approved_at = db.scalar(
                        select(RFI.decided_at)
                        .join(RFISegment, RFISegment.rfi_id == RFI.id)
                        .where(
                            RFI.package_id == package_id,
                            RFI.layer_id == lower.id,
                            RFISegment.state == "APPROVED",
                        )
                        .order_by(RFI.decided_at.desc())
                        .limit(1)
                    )
                days = None
                if approved_at:
                    days = max(0, (at - approved_at).days)
                entry = {
                    "from_m": left,
                    "to_m": right,
                    **to_chainage_range(left, right),
                    "reason": "READY_NOT_REQUESTED",
                    "message": (
                        f"{lower.code} approved{' ' + str(days) + ' days ago' if days is not None else ''}, "
                        f"no {layer.code} RFI raised"
                        if lower
                        else f"No {layer.code} RFI raised"
                    ),
                    "details": {"layer_code": lower.code if lower else None, "days_since_approval": days},
                }
            else:
                priority = {
                    "DONE": 60,
                    "AT_RISK": 55,
                    "AWAITING_INSPECTION": 40,
                    "REJECTED_NEEDS_RESUBMIT": 30,
                    "READY_NOT_REQUESTED": 10,
                }
                piece = max(covering, key=lambda item: priority.get(item["kind"], 0))
                rfi: RFI = piece["rfi"]
                kind = piece["kind"]
                if piece.get("at_risk") and kind == "DONE":
                    kind = "AT_RISK"
                if kind == "DONE":
                    message = f"Approved on {_fmt_date(piece['at'])}"
                elif kind == "AT_RISK":
                    message = "At risk: an approval below this layer was revoked after a failed check"
                elif kind == "AWAITING_INSPECTION":
                    waited = max(0, (at - rfi.submitted_at).days) if rfi.submitted_at else 0
                    message = f"{layer.code} RFI {rfi.number} waiting {waited} days for inspection"
                elif kind == "REJECTED_NEEDS_RESUBMIT":
                    child = rfi.revisions[-1] if rfi.revisions else None
                    message = (
                        f"Rejected on {_fmt_date(piece['at'])}, resubmission pending"
                        + (f" ({child.number})" if child else "")
                    )
                else:
                    message = f"Ready: no {layer.code} RFI raised"
                entry = {
                    "from_m": left,
                    "to_m": right,
                    **to_chainage_range(left, right),
                    "reason": kind,
                    "message": message,
                    "details": {"rfi_id": rfi.id, "rfi_number": rfi.number, "rfi_status": rfi.status},
                }
        if (
            result
            and result[-1]["to_m"] == entry["from_m"]
            and result[-1]["reason"] == entry["reason"]
            and result[-1]["message"] == entry["message"]
        ):
            result[-1]["to_m"] = entry["to_m"]
            result[-1]["end_m"] = entry["end_m"]
            result[-1]["to_ch"] = entry["to_ch"]
            result[-1]["length_m"] = entry["to_m"] - entry["from_m"]
        else:
            result.append(entry)
    return {
        "package_id": package_id,
        "layer_id": layer.id,
        "layer_code": layer.code,
        "from_m": start,
        "to_m": end,
        "as_on": at.isoformat(),
        "segments": result,
    }


def eligible_stretches(db: Session, package_id: int, layer: Layer, at: datetime | None = None) -> dict[str, Any]:
    at = at or datetime.now(timezone.utc)
    package = db.get(Package, package_id)
    if package is None:
        from app.errors import NotFound

        raise NotFound("Package not found")
    lower = (
        db.scalar(select(Layer).where(Layer.order_no == layer.order_no - 1))
        if layer.order_no > 1
        else None
    )
    base = (
        approved_ranges_at(db, package_id, lower.id, at)
        if lower
        else [(int(package.start_m), int(package.end_m))]
    )
    active = db.scalars(
        select(RFI)
        .options(selectinload(RFI.segments))
        .where(RFI.package_id == package_id, RFI.layer_id == layer.id)
    ).all()
    covered: list[tuple[int, int]] = []
    for rfi in active:
        for segment in rfi.segments:
            if segment.state in {"OPEN", "APPROVED"}:
                covered.append((int(segment.span.lower), int(segment.span.upper)))
    ready = chainage.subtract(base, covered)
    return {
        "package_id": package_id,
        "layer_id": layer.id,
        "layer_code": layer.code,
        "lower_layer_code": lower.code if lower else None,
        "as_on": at.isoformat(),
        "ranges": [
            {
                **to_chainage_range(start, end),
                "message": f"{lower.code if lower else 'Package'} approved; ready to request {layer.code}",
            }
            for start, end in ready
        ],
    }
