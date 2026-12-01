from __future__ import annotations

import calendar
from datetime import date, datetime, time, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.config import get_settings
from app.domain import chainage
from app.errors import NotFound
from app.models import Layer, Package, Plan, RFI
from app.range_utils import to_chainage_range
from app.services.progress_service import approved_ranges_at


def _month_start(value: date) -> date:
    return value.replace(day=1)


def _next_month(value: date) -> date:
    if value.month == 12:
        return date(value.year + 1, 1, 1)
    return date(value.year, value.month + 1, 1)


def _planned_at(day: date, plans: dict[date, float]) -> float:
    total = 0.0
    month = min(plans) if plans else _month_start(day)
    while month <= day:
        amount = float(plans.get(month, 0.0))
        start = month
        end = _next_month(month)
        if end <= day:
            total += amount
        else:
            days_in_month = calendar.monthrange(month.year, month.month)[1]
            elapsed = (day - start).days + 1
            total += amount * min(1.0, elapsed / days_in_month)
        month = end
    return total


def _actual_series(
    db: Session,
    package_id: int,
    layer_id: int,
    days: list[date],
    events: list[date],
) -> dict[date, float]:
    result: dict[date, float] = {}
    for day in days:
        at = datetime.combine(day, time(23, 59, 59, 999999), tzinfo=timezone.utc)
        result[day] = round(chainage.total_length(approved_ranges_at(db, package_id, layer_id, at)) / 1000.0, 3)
    return result


def dashboard(db: Session, package_id: int, *, today: date | None = None) -> dict[str, Any]:
    package = db.get(Package, package_id)
    if package is None:
        raise NotFound("Package not found")
    today = today or date.today()
    layers = db.scalars(select(Layer).order_by(Layer.order_no)).all()
    today_at = datetime.combine(today, time(23, 59, 59, 999999), tzinfo=timezone.utc)
    output: list[dict[str, Any]] = []

    for layer in layers:
        plans = db.scalars(
            select(Plan).where(Plan.package_id == package_id, Plan.layer_id == layer.id).order_by(Plan.month)
        ).all()
        plan_map = {plan.month: float(plan.planned_km) for plan in plans}
        approved_now = approved_ranges_at(db, package_id, layer.id, today_at)
        actual_now = chainage.total_length(approved_now) / 1000.0
        planned_now = _planned_at(today, plan_map)

        if plan_map:
            first = min(plan_map)
            last = max(plan_map)
            all_days: list[date] = []
            day = first
            final = max(_next_month(last) - timedelta(days=1), today)
            while day <= final:
                all_days.append(day)
                day += timedelta(days=1)
        else:
            first = _month_start(today) - timedelta(days=60)
            all_days = [first + timedelta(days=offset) for offset in range(0, 61)]

        approved_days = sorted(
            {
                segment.approved_at.date()
                for rfi in db.scalars(
                    select(RFI)
                    .options(selectinload(RFI.segments))
                    .where(RFI.package_id == package_id, RFI.layer_id == layer.id)
                ).all()
                for segment in rfi.segments
                if segment.state in {"APPROVED", "REVOKED"} and segment.approved_at
            }
        )
        sampled = _sample_days(all_days, approved_days)
        series = []
        for day in sampled:
            series.append(
                {
                    "date": day.isoformat(),
                    "planned_km": round(_planned_at(day, plan_map), 3),
                    "actual_km": round(
                        chainage.total_length(
                            approved_ranges_at(
                                db,
                                package_id,
                                layer.id,
                                datetime.combine(day, time(23, 59, 59, 999999), tzinfo=timezone.utc),
                            )
                        )
                        / 1000.0,
                        3,
                    ),
                }
            )

        days_behind = 0
        if actual_now > planned_now + 0.0001:
            days_behind = 0
        elif actual_now > 0 and plan_map:
            target = actual_now
            cursor = min(plan_map)
            final_day = max(all_days)
            while cursor <= final_day:
                if _planned_at(cursor, plan_map) + 0.0001 >= target:
                    days_behind = max(0, (today - cursor).days)
                    break
                cursor += timedelta(days=1)
        elif actual_now == 0 and plan_map:
            days_behind = max(0, (today - min(plan_map)).days)

        output.append(
            {
                "id": layer.id,
                "layer_id": layer.id,
                "code": layer.code,
                "name": layer.name,
                "order_no": layer.order_no,
                "planned_km": round(planned_now, 3),
                "actual_km": round(actual_now, 3),
                "variance_km": round(actual_now - planned_now, 3),
                "days_behind": days_behind,
                "approved_ranges": [to_chainage_range(*item) for item in approved_now],
                "series": series,
                "has_plan": bool(plan_map),
            }
        )

    return {
        "package_id": package_id,
        "package_code": package.code,
        "package_name": package.name,
        "today": today.isoformat(),
        "layers": output,
    }


def _sample_days(days: list[date], event_days: list[date]) -> list[date]:
    if len(days) <= 90:
        return days
    keep = {days[0], days[-1]}
    keep.update(day for day in event_days if day in set(days))
    step = max(1, len(days) // 60)
    keep.update(days[::step])
    return sorted(keep)


def stuck_report(db: Session, package_id: int, *, now: datetime | None = None) -> dict[str, Any]:
    settings = get_settings()
    now = now or datetime.now(timezone.utc)
    package = db.get(Package, package_id)
    if package is None:
        raise NotFound("Package not found")
    layers = db.scalars(select(Layer).order_by(Layer.order_no)).all()
    stuck: list[dict[str, Any]] = []
    cutoff = now - timedelta(days=settings.stuck_layer_days)
    for index, layer in enumerate(layers[:-1]):
        upper = layers[index + 1]
        lower_segments = db.scalars(
            select(RFI)
            .options(selectinload(RFI.segments))
            .where(RFI.package_id == package_id, RFI.layer_id == layer.id)
        ).all()
        old_ranges: list[tuple[int, int]] = []
        for rfi in lower_segments:
            for segment in rfi.segments:
                if (
                    segment.state == "APPROVED"
                    and segment.approved_at is not None
                    and segment.approved_at <= cutoff
                ):
                    old_ranges.append((int(segment.span.lower), int(segment.span.upper)))
        upper_segments = db.scalars(
            select(RFI)
            .options(selectinload(RFI.segments))
            .where(RFI.package_id == package_id, RFI.layer_id == upper.id)
        ).all()
        upper_ranges: list[tuple[int, int]] = []
        for rfi in upper_segments:
            for segment in rfi.segments:
                if segment.state in {"OPEN", "APPROVED"}:
                    upper_ranges.append((int(segment.span.lower), int(segment.span.upper)))
        for start, end in chainage.subtract(old_ranges, upper_ranges):
            stuck.append(
                {
                    "kind": "STUCK_LAYER",
                    "layer_id": upper.id,
                    "layer_code": upper.code,
                    "lower_layer_code": layer.code,
                    "from_m": start,
                    "to_m": end,
                    **to_chainage_range(start, end),
                    "message": (
                        f"{layer.code} approved more than {settings.stuck_layer_days} days ago; "
                        f"no {upper.code} RFI on this stretch"
                    ),
                }
            )

    slow_at = now - timedelta(hours=settings.slow_rfi_hours)
    slow_rfis = db.scalars(
        select(RFI).where(
            RFI.package_id == package_id,
            RFI.status.in_(("SUBMITTED", "SCHEDULED")),
            RFI.submitted_at < slow_at,
        )
    ).all()
    slow = [
        {
            "kind": "SLOW_RFI",
            "rfi_id": rfi.id,
            "number": rfi.number,
            "status": rfi.status,
            "submitted_at": rfi.submitted_at.isoformat() if rfi.submitted_at else None,
            "hours_waiting": round((now - rfi.submitted_at).total_seconds() / 3600, 1) if rfi.submitted_at else None,
            "assigned_engineer": rfi.assigned_engineer,
            "message": f"{rfi.number} waiting more than {settings.slow_rfi_hours}h for inspection",
        }
        for rfi in slow_rfis
    ]
    return {
        "package_id": package_id,
        "as_on": now.isoformat(),
        "stuck_stretches": stuck,
        "slow_rfis": slow,
    }
