from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session, selectinload

from app.domain import chainage, state_machine
from app.errors import Conflict, Forbidden, NotFound, ValidationFailed
from app.models import Layer, Package, RFI, RFIDecision, RFISegment, User
from app.range_utils import pg_range, range_list, serialize_ranges
from app.serializers import rfi_out
from app.services.audit import write_audit


def now() -> datetime:
    return datetime.now(timezone.utc)


def _advisory_key(value: str) -> int:
    digest = hashlib.blake2b(value.encode("utf-8"), digest_size=8).digest()
    return int.from_bytes(digest, "big", signed=True)


def _lock_layer(db: Session, package_id: int, layer_id: int) -> None:
    db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": _advisory_key(f"layer:{package_id}:{layer_id}")})


def _get_package(db: Session, package_id: int) -> Package:
    package = db.get(Package, package_id)
    if package is None:
        raise NotFound("Package not found")
    return package


def _get_layer(db: Session, layer_id: int) -> Layer:
    layer = db.get(Layer, layer_id)
    if layer is None:
        raise NotFound("Layer not found")
    return layer


def _validate_span(package: Package, start: int, end: int) -> None:
    if start >= end:
        raise ValidationFailed("INVALID_RANGE", "Start chainage must be before end chainage")
    if start < package.start_m or end > package.end_m:
        raise ValidationFailed(
            "OUT_OF_BOUNDS",
            f"Chainage must be inside {chainage.fmt(package.start_m)} to {chainage.fmt(package.end_m)}",
            {"package_start": package.start_m, "package_end": package.end_m},
        )


def _requested_ranges(rfi: RFI) -> list[tuple[int, int]]:
    if rfi.requested_ranges:
        return range_list([tuple(item) for item in rfi.requested_ranges if len(item) == 2])
    span = rfi.requested_span
    if span is None or span.isempty:
        return []
    return [(int(span.lower), int(span.upper))]


def _layer_coverage(
    db: Session,
    package_id: int,
    layer_id: int,
    *,
    states: tuple[str, ...],
    approved_before: datetime | None = None,
) -> list[tuple[int, int]]:
    query = select(RFISegment).where(
        RFISegment.package_id == package_id,
        RFISegment.layer_id == layer_id,
        RFISegment.state.in_(states),
    )
    segments = db.scalars(query).all()
    ranges: list[tuple[int, int]] = []
    for segment in segments:
        if approved_before is not None and segment.approved_at is not None and segment.approved_at > approved_before:
            continue
        ranges.append((int(segment.span.lower), int(segment.span.upper)))
    return chainage.normalize(ranges)


def _missing_below(db: Session, package_id: int, layer: Layer, ranges: list[tuple[int, int]]) -> list[tuple[int, int]]:
    if layer.order_no <= 1:
        return []
    below = db.scalar(select(Layer).where(Layer.order_no == layer.order_no - 1))
    if below is None:
        return []
    approved = _layer_coverage(db, package_id, below.id, states=("APPROVED",))
    return chainage.subtract(ranges, approved)


def _assert_layer_rule(db: Session, package_id: int, layer: Layer, ranges: list[tuple[int, int]]) -> None:
    missing = _missing_below(db, package_id, layer, ranges)
    if not missing:
        return
    below = db.scalar(select(Layer).where(Layer.order_no == layer.order_no - 1))
    below_name = below.code if below else "Lower layer"
    text_bits = " and ".join(f"{chainage.fmt(start)} to {chainage.fmt(end)}" for start, end in missing)
    raise Conflict(
        "LAYER_NOT_APPROVED",
        f"{below_name} not approved on {text_bits}",
        {
            "missing": [[start, end] for start, end in missing],
            "missing_ch": serialize_ranges(missing),
            "layer": below_name,
        },
    )


def _active_segments(db: Session, package_id: int, layer_id: int) -> list[RFISegment]:
    return list(
        db.scalars(
            select(RFISegment).where(
                RFISegment.package_id == package_id,
                RFISegment.layer_id == layer_id,
                RFISegment.state.in_(("OPEN", "APPROVED")),
            )
        ).all()
    )


def _assert_no_overlap(
    db: Session,
    package_id: int,
    layer_id: int,
    ranges: list[tuple[int, int]],
    *,
    ignore_rfi_id: int | None = None,
) -> None:
    existing = _active_segments(db, package_id, layer_id)
    for segment in existing:
        if ignore_rfi_id is not None and segment.rfi_id == ignore_rfi_id:
            continue
        segment_range = (int(segment.span.lower), int(segment.span.upper))
        if chainage.overlaps(ranges, [segment_range]):
            other = db.get(RFI, segment.rfi_id)
            raise Conflict(
                "OVERLAP",
                f"An active RFI already covers part of this stretch ({other.number if other else segment.rfi_id}).",
                {"rfi_number": other.number if other else None, "span": list(segment_range)},
            )


def create_rfi(
    db: Session,
    *,
    user: User,
    package_id: int,
    layer_id: int,
    start: int,
    end: int,
    description: str,
    assigned_engineer: int | None = None,
) -> dict[str, Any]:
    if user.role != "contractor" and user.role != "admin":
        raise Forbidden("Only contractors can raise RFIs")
    if user.package_id is not None and user.package_id != package_id:
        raise Forbidden("You can only raise RFIs in your assigned package")
    package = _get_package(db, package_id)
    layer = _get_layer(db, layer_id)
    _validate_span(package, start, end)

    _lock_layer(db, package_id, layer_id)
    max_seq = db.scalar(
        select(func.max(RFI.seq_no)).where(RFI.package_id == package_id, RFI.layer_id == layer_id)
    ) or 0
    seq_no = int(max_seq) + 1
    number = f"{package.code}/{layer.code}/{seq_no:04d}"
    engineer = assigned_engineer
    if engineer is None:
        engineer = db.scalar(
            select(User.id).where(User.role == "engineer", User.package_id == package_id, User.active.is_(True)).limit(1)
        )
    rfi = RFI(
        package_id=package_id,
        layer_id=layer_id,
        seq_no=seq_no,
        revision=0,
        number=number,
        status="DRAFT",
        raised_by=user.id,
        assigned_engineer=int(engineer) if engineer else None,
        requested_span=pg_range(start, end),
        requested_ranges=[[start, end]],
        description=description,
    )
    db.add(rfi)
    db.flush()
    write_audit(
        db,
        actor_id=user.id,
        entity="rfi",
        entity_id=rfi.id,
        action="CREATE",
        new_value={"number": rfi.number, "status": rfi.status, "span": [start, end]},
    )
    db.commit()
    rfi = get_rfi(db, rfi.id)
    return rfi


def update_rfi(
    db: Session,
    *,
    user: User,
    rfi: RFI,
    start: int | None,
    end: int | None,
    description: str | None,
) -> dict[str, Any]:
    if user.role != "contractor" and user.role != "admin":
        raise Forbidden("Only contractors can edit RFIs")
    if user.package_id is not None and user.package_id != rfi.package_id:
        raise Forbidden("You can only edit RFIs in your assigned package")
    if rfi.status != "DRAFT":
        raise Conflict("NOT_EDITABLE", f"RFI is {rfi.status}; only DRAFT RFIs can be edited")
    package = _get_package(db, rfi.package_id)
    old = rfi_out(rfi)
    span = (int(rfi.requested_span.lower), int(rfi.requested_span.upper))
    new_start = start if start is not None else span[0]
    new_end = end if end is not None else span[1]
    _validate_span(package, new_start, new_end)
    rfi.requested_span = pg_range(new_start, new_end)
    rfi.requested_ranges = [[new_start, new_end]]
    if description is not None:
        rfi.description = description
    rfi.version += 1
    write_audit(
        db,
        actor_id=user.id,
        entity="rfi",
        entity_id=rfi.id,
        action="EDIT",
        old_value={"span": list(span), "description": old.get("description")},
        new_value={"span": [new_start, new_end], "description": rfi.description},
    )
    db.commit()
    return get_rfi(db, rfi.id)


def submit_rfi(db: Session, *, user: User, rfi: RFI, expected_version: int | None) -> dict[str, Any]:
    package = _get_package(db, rfi.package_id)
    if user.package_id is not None and user.package_id != rfi.package_id:
        raise Forbidden("You can only submit RFIs in your assigned package")
    _lock_layer(db, rfi.package_id, rfi.layer_id)
    rfi = _locked_rfi(db, rfi.id)
    _check_version(rfi, expected_version)
    state_machine.assert_transition(rfi.status, "SUBMIT", user.role)
    layer = _get_layer(db, rfi.layer_id)
    ranges = _requested_ranges(rfi)
    if not ranges:
        raise ValidationFailed("EMPTY_RANGE", "RFI has no requested stretch")
    for start, end in ranges:
        _validate_span(package, start, end)
    _assert_layer_rule(db, rfi.package_id, layer, ranges)
    _assert_no_overlap(db, rfi.package_id, rfi.layer_id, ranges, ignore_rfi_id=rfi.id)

    rfi.status = "SUBMITTED"
    rfi.submitted_at = now()
    rfi.version += 1
    for start, end in ranges:
        db.add(
            RFISegment(
                rfi_id=rfi.id,
                package_id=rfi.package_id,
                layer_id=rfi.layer_id,
                span=pg_range(start, end),
                state="OPEN",
            )
        )
    write_audit(
        db,
        actor_id=user.id,
        entity="rfi",
        entity_id=rfi.id,
        action="SUBMIT",
        old_value={"status": "DRAFT"},
        new_value={"status": rfi.status, "ranges": [list(item) for item in ranges]},
    )
    db.commit()
    return get_rfi(db, rfi.id)


def _check_version(rfi: RFI, expected: int | None) -> None:
    if expected is not None and expected != rfi.version:
        raise Conflict(
            "VERSION_CONFLICT",
            "This RFI was just updated by another user. Refresh and retry.",
            {"expected_version": expected, "current_version": rfi.version},
        )


def _locked_rfi(db: Session, rfi_id: int) -> RFI:
    rfi = db.scalar(
        select(RFI)
        .options(
            selectinload(RFI.segments),
            selectinload(RFI.decisions),
            selectinload(RFI.revisions),
        )
        .where(RFI.id == rfi_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if rfi is None:
        raise NotFound("RFI not found")
    return rfi


def _ensure_assigned_engineer(user: User, rfi: RFI) -> None:
    if user.role not in {"engineer", "admin"}:
        raise Forbidden("Only engineers can make inspection decisions")
    if user.role == "engineer" and rfi.assigned_engineer not in (None, user.id):
        raise Forbidden("Only the assigned engineer can act on this RFI")


def schedule_rfi(
    db: Session, *, user: User, rfi: RFI, scheduled_for: datetime, expected_version: int | None
) -> dict[str, Any]:
    rfi = _locked_rfi(db, rfi.id)
    _ensure_assigned_engineer(user, rfi)
    _check_version(rfi, expected_version)
    state_machine.assert_transition(rfi.status, "SCHEDULE", user.role)
    rfi.assigned_engineer = rfi.assigned_engineer or user.id
    rfi.scheduled_for = scheduled_for
    rfi.status = "SCHEDULED"
    rfi.version += 1
    write_audit(
        db,
        actor_id=user.id,
        entity="rfi",
        entity_id=rfi.id,
        action="SCHEDULE",
        old_value={"status": "SUBMITTED"},
        new_value={"status": rfi.status, "scheduled_for": scheduled_for.isoformat()},
    )
    db.commit()
    return get_rfi(db, rfi.id)


def inspect_rfi(db: Session, *, user: User, rfi: RFI, notes: str, expected_version: int | None) -> dict[str, Any]:
    rfi = _locked_rfi(db, rfi.id)
    _ensure_assigned_engineer(user, rfi)
    _check_version(rfi, expected_version)
    state_machine.assert_transition(rfi.status, "INSPECT", user.role)
    rfi.assigned_engineer = rfi.assigned_engineer or user.id
    rfi.inspected_at = now()
    rfi.status = "INSPECTED"
    rfi.version += 1
    write_audit(
        db,
        actor_id=user.id,
        entity="rfi",
        entity_id=rfi.id,
        action="INSPECT",
        old_value={"status": "SCHEDULED"},
        new_value={"status": rfi.status, "notes": notes},
    )
    db.commit()
    return get_rfi(db, rfi.id)


def _next_revision(db: Session, parent: RFI, rejected_ranges: list[tuple[int, int]], description: str) -> RFI:
    max_revision = db.scalar(
        select(func.max(RFI.revision)).where(
            RFI.package_id == parent.package_id,
            RFI.layer_id == parent.layer_id,
            RFI.seq_no == parent.seq_no,
        )
    )
    revision = int(max_revision or 0) + 1
    package = _get_package(db, parent.package_id)
    layer = _get_layer(db, parent.layer_id)
    bounded = chainage.bounds(rejected_ranges) or (int(parent.requested_span.lower), int(parent.requested_span.upper))
    child = RFI(
        package_id=parent.package_id,
        layer_id=parent.layer_id,
        seq_no=parent.seq_no,
        revision=revision,
        number=f"{package.code}/{layer.code}/{parent.seq_no:04d}/R{revision}",
        parent_rfi_id=parent.id,
        status="DRAFT",
        raised_by=parent.raised_by,
        assigned_engineer=parent.assigned_engineer,
        requested_span=pg_range(*bounded),
        requested_ranges=[list(item) for item in rejected_ranges],
        description=description,
    )
    db.add(child)
    db.flush()
    write_audit(
        db,
        actor_id=parent.raised_by,
        entity="rfi",
        entity_id=child.id,
        action="CREATE_REVISION",
        new_value={
            "number": child.number,
            "parent_rfi_id": parent.id,
            "ranges": [list(item) for item in rejected_ranges],
        },
    )
    return child


def decide_rfi(
    db: Session,
    *,
    user: User,
    rfi: RFI,
    decision: str,
    reason: str,
    approved_ranges_in: list[tuple[int, int]],
    expected_version: int | None,
) -> tuple[dict[str, Any], RFI | None]:
    action = state_machine.action_for_decision(decision)
    rfi = _locked_rfi(db, rfi.id)
    _ensure_assigned_engineer(user, rfi)
    _check_version(rfi, expected_version)
    state_machine.assert_transition(rfi.status, action, user.role)
    package = _get_package(db, rfi.package_id)
    layer = _get_layer(db, rfi.layer_id)
    requested = _requested_ranges(rfi)
    if not requested:
        raise ValidationFailed("EMPTY_RANGE", "RFI has no requested stretch")

    open_segments = [segment for segment in rfi.segments if segment.state == "OPEN"]
    if not open_segments:
        raise Conflict("NO_OPEN_SEGMENT", "This RFI has no open segment to decide")
    open_ranges = [(int(seg.span.lower), int(seg.span.upper)) for seg in open_segments]
    approved_ranges = chainage.normalize(approved_ranges_in)
    decided = now()
    child: RFI | None = None
    rejected_ranges: list[tuple[int, int]] = []

    if action == "APPROVE":
        approved_ranges = chainage.normalize(open_ranges)
    elif action == "REJECT":
        approved_ranges = []
        rejected_ranges = chainage.normalize(open_ranges)
    else:
        if not approved_ranges:
            raise ValidationFailed("EMPTY_APPROVAL", "Select at least one stretch to approve")
        if not chainage.is_subset(approved_ranges, open_ranges):
            raise ValidationFailed(
                "APPROVAL_OUTSIDE_RFI",
                "Approved stretches must lie inside the RFI's requested stretch",
                {"approved": [list(item) for item in approved_ranges], "requested": [list(item) for item in open_ranges]},
            )
        rejected_ranges = chainage.subtract(open_ranges, approved_ranges)

    if action in {"APPROVE", "PARTIAL"}:
        _assert_layer_rule(db, rfi.package_id, layer, approved_ranges)
        _assert_no_overlap(
            db,
            rfi.package_id,
            rfi.layer_id,
            approved_ranges,
            ignore_rfi_id=rfi.id,
        )

    for start, end in approved_ranges:
        _validate_span(package, start, end)

    if action == "PARTIAL":
        for segment in open_segments:
            db.delete(segment)
        db.flush()
        for start, end in approved_ranges:
            db.add(
                RFISegment(
                    rfi_id=rfi.id,
                    package_id=rfi.package_id,
                    layer_id=rfi.layer_id,
                    span=pg_range(start, end),
                    state="APPROVED",
                    approved_at=decided,
                )
            )
        for start, end in rejected_ranges:
            db.add(
                RFISegment(
                    rfi_id=rfi.id,
                    package_id=rfi.package_id,
                    layer_id=rfi.layer_id,
                    span=pg_range(start, end),
                    state="REJECTED",
                    rejected_at=decided,
                )
            )
    elif action == "APPROVE":
        for segment in open_segments:
            segment.state = "APPROVED"
            segment.approved_at = decided
    else:
        for segment in open_segments:
            segment.state = "REJECTED"
            segment.rejected_at = decided

    rfi.status = {"APPROVE": "APPROVED", "REJECT": "REJECTED", "PARTIAL": "PARTLY_APPROVED"}[action]
    rfi.decided_at = decided
    rfi.version += 1

    db.add(
        RFIDecision(
            rfi_id=rfi.id,
            decided_by=user.id,
            decision=decision,
            reason=reason,
            approved_ranges=[list(item) for item in approved_ranges],
            decided_at=decided,
        )
    )

    if rejected_ranges:
        description = (
            f"Revision of {rfi.number}. Please correct the rejected stretch"
            + (f": {reason}" if reason else ".")
        )
        child = _next_revision(db, rfi, rejected_ranges, description)

    write_audit(
        db,
        actor_id=user.id,
        entity="rfi",
        entity_id=rfi.id,
        action=action,
        old_value={"status": "INSPECTED", "version": rfi.version - 1},
        new_value={
            "status": rfi.status,
            "version": rfi.version,
            "approved": [list(item) for item in approved_ranges],
            "rejected": [list(item) for item in rejected_ranges],
            "reason": reason,
        },
    )
    db.commit()
    result = get_rfi(db, rfi.id)
    child_out = get_rfi(db, child.id) if child else None
    return result, child_out


def resubmit_rfi(db: Session, *, user: User, rfi: RFI) -> dict[str, Any]:
    if user.role != "contractor" and user.role != "admin":
        raise Forbidden("Only contractors can resubmit RFIs")
    if user.package_id is not None and user.package_id != rfi.package_id:
        raise Forbidden("You can only resubmit RFIs in your assigned package")
    if rfi.status not in {"REJECTED", "PARTLY_APPROVED"}:
        raise Conflict("NOT_REJECTED", f"RFI is {rfi.status}; only rejected RFIs can be resubmitted")
    child = db.scalar(
        select(RFI)
        .where(RFI.parent_rfi_id == rfi.id)
        .order_by(RFI.revision.desc())
        .limit(1)
    )
    if child is None:
        child = _next_revision(
            db,
            rfi,
            _requested_ranges(rfi),
            f"Resubmission of {rfi.number}",
        )
    write_audit(
        db,
        actor_id=user.id,
        entity="rfi",
        entity_id=rfi.id,
        action="RESUBMIT",
        new_value={"revision_id": child.id, "revision_number": child.number},
    )
    db.commit()
    return get_rfi(db, child.id)


def revoke_segment(
    db: Session,
    *,
    user: User,
    segment: RFISegment,
    reason: str,
    expected_version: int | None,
) -> dict[str, Any]:
    if user.role not in {"engineer", "admin"}:
        raise Forbidden("Only engineers can revoke approvals")
    if user.role == "engineer" and user.package_id is not None and user.package_id != segment.package_id:
        raise Forbidden("You can only revoke approvals in your assigned package")
    db.refresh(segment)
    if segment.state != "APPROVED":
        raise Conflict("NOT_APPROVED", f"Segment is {segment.state}, only APPROVED segments can be revoked")
    rfi = _locked_rfi(db, segment.rfi_id)
    _check_version(rfi, expected_version)
    revoked_at = now()
    segment.state = "REVOKED"
    segment.revoked_at = revoked_at
    rfi.version += 1

    # Everything above the revoked layer that touches this stretch is at risk.
    span = (int(segment.span.lower), int(segment.span.upper))
    revoked_layer = db.get(Layer, segment.layer_id)
    upper_layers = db.scalars(
        select(Layer).where(Layer.order_no > (revoked_layer.order_no if revoked_layer else 0))
    ).all()
    at_risk_ids: list[int] = []
    for layer in upper_layers:
        for other in db.scalars(
            select(RFISegment).where(
                RFISegment.package_id == segment.package_id,
                RFISegment.layer_id == layer.id,
                RFISegment.state.in_(("OPEN", "APPROVED")),
            )
        ):
            if chainage.overlaps([span], [(int(other.span.lower), int(other.span.upper))]):
                other.at_risk = True
                at_risk_ids.append(other.id)
    write_audit(
        db,
        actor_id=user.id,
        entity="rfi_segment",
        entity_id=segment.id,
        action="REVOKE",
        old_value={"state": "APPROVED", "span": list(span)},
        new_value={"state": "REVOKED", "reason": reason, "at_risk_segments": at_risk_ids},
    )
    db.commit()
    return get_rfi(db, rfi.id)


def get_rfi(db: Session, rfi_id: int) -> dict[str, Any]:
    rfi = db.scalar(
        select(RFI)
        .options(
            selectinload(RFI.segments),
            selectinload(RFI.decisions),
            selectinload(RFI.revisions),
            selectinload(RFI.layer),
        )
        .where(RFI.id == rfi_id)
    )
    if rfi is None:
        raise NotFound("RFI not found")
    return rfi_out(rfi, include_decisions=True, include_revisions=True)
