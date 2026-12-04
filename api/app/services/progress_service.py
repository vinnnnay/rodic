from __future__ import annotations

from datetime import date, datetime, time, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.domain import chainage
from app.errors import NotFound
from app.models import Layer, Package, RFI
from app.range_utils import range_list, to_chainage_range


def as_on_moment(value: date | datetime | None) -> datetime:
    if value is None:
        return datetime.now(timezone.utc)
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value
    return datetime.combine(value, time(23, 59, 59, 999999), tzinfo=timezone.utc)


def _segment_range(segment) -> tuple[int, int]:
    return int(segment.span.lower), int(segment.span.upper)


def approved_ranges_at(
    db: Session,
    package_id: int,
    layer_id: int,
    at: datetime,
) -> list[tuple[int, int]]:
    rfis = db.scalars(
        select(RFI)
        .options(selectinload(RFI.segments))
        .where(RFI.package_id == package_id, RFI.layer_id == layer_id)
    ).all()
    ranges: list[tuple[int, int]] = []
    for rfi in rfis:
        for segment in rfi.segments:
            if segment.approved_at is None or segment.approved_at > at:
                continue
            if segment.revoked_at is not None and segment.revoked_at <= at:
                continue
            if segment.state in {"APPROVED", "REVOKED"}:
                ranges.append(_segment_range(segment))
    return chainage.normalize(ranges)


def progress_for_package(
    db: Session,
    package_id: int,
    at: datetime,
    *,
    include_plan: bool = True,
) -> dict[str, Any]:
    package = db.get(Package, package_id)
    if package is None:
        raise NotFound("Package not found")
    layers = db.scalars(select(Layer).order_by(Layer.order_no)).all()
    output_layers: list[dict[str, Any]] = []
    for layer in layers:
        ranges = approved_ranges_at(db, package_id, layer.id, at)
        output_layers.append(
            {
                "id": layer.id,
                "layer_id": layer.id,
                "code": layer.code,
                "name": layer.name,
                "order_no": layer.order_no,
                "km_done": round(chainage.total_length(ranges) / 1000.0, 3),
                "approved_ranges": [to_chainage_range(*item) for item in ranges],
            }
        )
    return {
        "package_id": package_id,
        "package_code": package.code,
        "as_on": at.isoformat(),
        "layers": output_layers,
        "total_km_done": round(sum(layer["km_done"] for layer in output_layers), 3),
    }


def _add_piece(
    pieces: list[dict[str, Any]],
    ranges: list[tuple[int, int]],
    *,
    state: str,
    priority: int,
    rfi: RFI | None,
    at_risk: bool = False,
    since: datetime | None = None,
) -> None:
    for start, end in ranges:
        pieces.append(
            {
                "start": start,
                "end": end,
                "state": state,
                "priority": priority,
                "rfi_id": rfi.id if rfi else None,
                "number": rfi.number if rfi else None,
                "rfi_status": rfi.status if rfi else None,
                "at_risk": at_risk,
                "since": since,
            }
        )


def _choose_piece(pieces: list[dict[str, Any]], point: int) -> dict[str, Any] | None:
    matches = [piece for piece in pieces if piece["start"] <= point < piece["end"]]
    if not matches:
        return None
    return max(matches, key=lambda item: (item["priority"], item["end"] - item["start"]))


def strip_for_package(db: Session, package_id: int, at: datetime) -> dict[str, Any]:
    package = db.get(Package, package_id)
    if package is None:
        raise NotFound("Package not found")
    layers = db.scalars(select(Layer).order_by(Layer.order_no)).all()
    package_start, package_end = int(package.start_m), int(package.end_m)
    rfi_rows = db.scalars(
        select(RFI)
        .options(selectinload(RFI.segments))
        .where(RFI.package_id == package_id)
        .order_by(RFI.id)
    ).all()

    output_layers: list[dict[str, Any]] = []
    for layer in layers:
        pieces: list[dict[str, Any]] = []
        boundaries = {package_start, package_end}
        for rfi in rfi_rows:
            if rfi.layer_id != layer.id:
                continue
            requested = range_list(
                [tuple(item) for item in (rfi.requested_ranges or []) if len(item) == 2]
            )
            if not requested:
                requested = [(int(rfi.requested_span.lower), int(rfi.requested_span.upper))]
            if (
                rfi.submitted_at is not None
                and rfi.submitted_at <= at
                and (rfi.decided_at is None or rfi.decided_at > at)
            ):
                _add_piece(pieces, requested, state="OPEN", priority=50, rfi=rfi, since=rfi.submitted_at)
                for start, end in requested:
                    boundaries.update((start, end))
            for segment in rfi.segments:
                start, end = _segment_range(segment)
                if segment.state == "APPROVED" or (segment.state == "REVOKED" and segment.approved_at):
                    if segment.approved_at is not None and segment.approved_at <= at:
                        if segment.revoked_at is None or segment.revoked_at > at:
                            _add_piece(
                                pieces,
                                [(start, end)],
                                state="APPROVED",
                                priority=60,
                                rfi=rfi,
                                at_risk=segment.at_risk,
                                since=segment.approved_at,
                            )
                            boundaries.update((start, end))
                        else:
                            _add_piece(
                                pieces,
                                [(start, end)],
                                state="REVOKED",
                                priority=40,
                                rfi=rfi,
                                at_risk=True,
                                since=segment.revoked_at,
                            )
                            boundaries.update((start, end))
                elif segment.state == "REJECTED":
                    if segment.rejected_at is not None and segment.rejected_at <= at:
                        _add_piece(
                            pieces,
                            [(start, end)],
                            state="REJECTED",
                            priority=30,
                            rfi=rfi,
                            since=segment.rejected_at,
                        )
                        boundaries.update((start, end))
        ordered = sorted(boundaries)
        merged: list[dict[str, Any]] = []
        for left, right in zip(ordered, ordered[1:], strict=False):
            if left >= right:
                continue
            chosen = _choose_piece(pieces, left)
            state = chosen["state"] if chosen else "NOT_STARTED"
            rfi_id = chosen["rfi_id"] if chosen else None
            number = chosen["number"] if chosen else None
            rfi_status = chosen["rfi_status"] if chosen else None
            at_risk = chosen["at_risk"] if chosen else False
            since = chosen["since"] if chosen else None
            if (
                merged
                and merged[-1]["end_m"] == left
                and merged[-1]["state"] == state
                and merged[-1]["rfi_id"] == rfi_id
                and merged[-1]["at_risk"] == at_risk
                and merged[-1]["since"] == since
            ):
                merged[-1]["end_m"] = right
                merged[-1]["to_ch"] = chainage.fmt(right)
                merged[-1]["length_m"] = right - merged[-1]["start_m"]
            else:
                merged.append(
                    {
                        "start_m": left,
                        "end_m": right,
                        "from_ch": chainage.fmt(left),
                        "to_ch": chainage.fmt(right),
                        "length_m": right - left,
                        "state": state,
                        "rfi_id": rfi_id,
                        "number": number,
                        "rfi_status": rfi_status,
                        "at_risk": at_risk,
                        "since": since.isoformat() if since is not None else None,
                    }
                )
        approved_parts = [
            (item["start_m"], item["end_m"]) for item in merged if item["state"] == "APPROVED"
        ]
        output_layers.append(
            {
                "id": layer.id,
                "layer_id": layer.id,
                "code": layer.code,
                "name": layer.name,
                "order_no": layer.order_no,
                "km_done": round(chainage.total_length(approved_parts) / 1000.0, 3),
                "ranges": merged,
            }
        )
    return {
        "package_id": package_id,
        "package_code": package.code,
        "package_name": package.name,
        "start_m": package_start,
        "end_m": package_end,
        "as_on": at.isoformat(),
        "layers": output_layers,
    }
