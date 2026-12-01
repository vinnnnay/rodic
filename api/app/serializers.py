from __future__ import annotations

from datetime import date, datetime
from typing import Any

from app.domain import chainage
from app.models import AuditLog, Plan, RFI, RFIDecision, RFISegment, User
from app.range_utils import range_tuple, serialize_ranges, to_chainage_range


def iso(value: datetime | date | None) -> str | None:
    return value.isoformat() if value is not None else None


def user_out(user: User) -> dict[str, Any]:
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "role": user.role,
        "package_id": user.package_id,
        "contractor_id": user.contractor_id,
        "active": user.active,
    }


def segment_out(segment: RFISegment, rfi: RFI | None = None) -> dict[str, Any]:
    span = range_tuple(segment.span)
    data: dict[str, Any] = {
        "id": segment.id,
        "rfi_id": segment.rfi_id,
        "package_id": segment.package_id,
        "layer_id": segment.layer_id,
        "span": to_chainage_range(*span) if span else None,
        "state": segment.state,
        "approved_at": iso(segment.approved_at),
        "rejected_at": iso(segment.rejected_at),
        "revoked_at": iso(segment.revoked_at),
        "at_risk": segment.at_risk,
    }
    if rfi is not None:
        data["rfi_number"] = rfi.number
        data["rfi_status"] = rfi.status
    return data


def decision_out(decision: RFIDecision) -> dict[str, Any]:
    return {
        "id": decision.id,
        "decision": decision.decision,
        "reason": decision.reason,
        "decided_by": decision.decided_by,
        "decided_at": iso(decision.decided_at),
        "approved_ranges": serialize_ranges(
            [tuple(item) for item in decision.approved_ranges or [] if len(item) == 2]
        ),
    }


def rfi_out(
    rfi: RFI,
    *,
    include_segments: bool = True,
    include_decisions: bool = False,
    include_revisions: bool = False,
) -> dict[str, Any]:
    span = range_tuple(rfi.requested_span)
    data: dict[str, Any] = {
        "id": rfi.id,
        "number": rfi.number,
        "seq_no": rfi.seq_no,
        "revision": rfi.revision,
        "status": rfi.status,
        "package_id": rfi.package_id,
        "layer_id": rfi.layer_id,
        "layer": {
            "id": rfi.layer_id,
            "name": rfi.layer.name if rfi.layer else None,
            "code": rfi.layer.code if rfi.layer else None,
            "order_no": rfi.layer.order_no if rfi.layer else None,
        },
        "raised_by": rfi.raised_by,
        "assigned_engineer": rfi.assigned_engineer,
        "requested_span": to_chainage_range(*span) if span else None,
        "requested_ranges": serialize_ranges(
            [tuple(item) for item in rfi.requested_ranges or [] if len(item) == 2]
        )
        or ([to_chainage_range(*span)] if span else []),
        "description": rfi.description,
        "submitted_at": iso(rfi.submitted_at),
        "scheduled_for": iso(rfi.scheduled_for),
        "inspected_at": iso(rfi.inspected_at),
        "decided_at": iso(rfi.decided_at),
        "version": rfi.version,
        "parent_rfi_id": rfi.parent_rfi_id,
        "created_at": iso(rfi.created_at),
        "updated_at": iso(rfi.updated_at),
    }
    if include_segments:
        data["segments"] = [segment_out(segment, rfi) for segment in rfi.segments]
    if include_decisions:
        data["decisions"] = [decision_out(decision) for decision in rfi.decisions]
    if include_revisions:
        data["revisions"] = [rfi_out(child, include_decisions=False) for child in rfi.revisions]
    return data


def plan_out(plan: Plan) -> dict[str, Any]:
    return {
        "id": plan.id,
        "package_id": plan.package_id,
        "layer_id": plan.layer_id,
        "month": plan.month.isoformat(),
        "planned_km": float(plan.planned_km),
    }


def audit_out(row: AuditLog) -> dict[str, Any]:
    return {
        "id": row.id,
        "at": iso(row.at),
        "actor_id": row.actor_id,
        "entity": row.entity,
        "entity_id": row.entity_id,
        "action": row.action,
        "old_value": row.old_value,
        "new_value": row.new_value,
        "prev_hash": row.prev_hash,
        "hash": row.hash,
    }


def parse_range_dict(item: dict[str, Any]) -> tuple[int, int]:
    return chainage.parse_chainage(item["from_ch"]), chainage.parse_chainage(item["to_ch"])
