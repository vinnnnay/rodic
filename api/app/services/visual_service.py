from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.domain import chainage
from app.errors import NotFound, ValidationFailed
from app.models import Layer, Package
from app.services.progress_service import strip_for_package

ALLOWED_BUCKET_METRES = (50, 100, 250, 500)

_HEATMAP_SQL = """
    WITH buckets AS (
        SELECT gs AS from_m, LEAST(gs + :bucket_m, :end_m) AS to_m
        FROM generate_series(:start_m, :end_m - 1, :bucket_m) AS gs
    ),
    counts AS (
        SELECT b.from_m, b.to_m, s.layer_id, COUNT(*)::int AS rejections
        FROM buckets b
        JOIN rfi_segments s
          ON s.package_id = :package_id
         AND s.state = 'REJECTED'
         AND s.rejected_at IS NOT NULL
         AND s.rejected_at <= :as_on
         AND s.span && int4range(b.from_m, b.to_m, '[)')
        GROUP BY b.from_m, b.to_m, s.layer_id
    )
    SELECT l.id AS layer_id,
           l.code AS layer_code,
           l.name AS layer_name,
           l.order_no,
           b.from_m,
           b.to_m,
           COALESCE(c.rejections, 0) AS rejections
    FROM buckets b
    CROSS JOIN layers l
    LEFT JOIN counts c
      ON c.from_m = b.from_m
     AND c.to_m = b.to_m
     AND c.layer_id = l.id
    {layer_filter}
    ORDER BY l.order_no, b.from_m
    """


def _package(db: Session, package_id: int) -> Package:
    package = db.get(Package, package_id)
    if package is None:
        raise NotFound("Package not found")
    return package


def heatmap_for_package(
    db: Session,
    package_id: int,
    at: datetime,
    *,
    layer: Layer | None = None,
    bucket_m: int = 100,
) -> dict[str, Any]:
    """Return rejection counts per chainage bucket and layer.

    The bucketing and overlap test are done in PostgreSQL with
    ``generate_series`` and the range ``&&`` operator so no segment rows are
    pulled into Python.
    """

    if bucket_m not in ALLOWED_BUCKET_METRES:
        allowed = ", ".join(str(value) for value in ALLOWED_BUCKET_METRES)
        raise ValidationFailed(
            "INVALID_BUCKET",
            f"bucket_m must be one of {allowed}",
            {"bucket_m": bucket_m, "allowed": list(ALLOWED_BUCKET_METRES)},
        )

    package = _package(db, package_id)
    start_m, end_m = int(package.start_m), int(package.end_m)
    layer_filter = ""
    params: dict[str, Any] = {
        "package_id": package_id,
        "start_m": start_m,
        "end_m": end_m,
        "bucket_m": bucket_m,
        "as_on": at,
    }
    if layer is not None:
        layer_filter = "WHERE l.id = :layer_id"
        params["layer_id"] = layer.id

    rows = db.execute(text(_HEATMAP_SQL.format(layer_filter=layer_filter)), params).mappings().all()
    buckets = [
        {
            "layer": row["layer_code"],
            "layer_id": row["layer_id"],
            "layer_name": row["layer_name"],
            "order_no": row["order_no"],
            "from_m": int(row["from_m"]),
            "to_m": int(row["to_m"]),
            "from_ch": chainage.fmt(int(row["from_m"])),
            "to_ch": chainage.fmt(int(row["to_m"])),
            "rejections": int(row["rejections"]),
        }
        for row in rows
    ]
    return {
        "package_id": package_id,
        "package_code": package.code,
        "package_name": package.name,
        "start_m": start_m,
        "end_m": end_m,
        "bucket_m": bucket_m,
        "as_on": at.isoformat(),
        "max_rejections": max((bucket["rejections"] for bucket in buckets), default=0),
        "buckets": buckets,
    }


_CROSS_STATUS = {
    "APPROVED": "APPROVED",
    "OPEN": "UNDER_INSPECTION",
    "REJECTED": "REJECTED",
    "REVOKED": "AT_RISK",
    "NOT_STARTED": "NOT_STARTED",
}


def _cross_status(state: str, at_risk: bool) -> str:
    if state == "APPROVED" and at_risk:
        return "AT_RISK"
    return _CROSS_STATUS.get(state, "NOT_STARTED")


def cross_section_for_package(
    db: Session,
    package_id: int,
    point: int,
    at: datetime,
) -> dict[str, Any]:
    """Return one status row per layer at a chainage point.

    Statuses come from the same derivation used by the strip view; this
    function only maps strip states to cross-section labels and adds the
    lower-layer blocking reason.
    """

    package = _package(db, package_id)
    start_m, end_m = int(package.start_m), int(package.end_m)
    if point < start_m or point > end_m:
        raise ValidationFailed(
            "OUT_OF_BOUNDS",
            "Chainage is outside the package",
            {"chainage": point, "start_m": start_m, "end_m": end_m},
        )

    strip = strip_for_package(db, package_id, at)
    entries: list[dict[str, Any]] = []
    previous: dict[str, Any] | None = None
    for layer in strip["layers"]:
        covering = next(
            (item for item in layer["ranges"] if item["start_m"] <= point < item["end_m"]),
            None,
        )
        state = covering["state"] if covering else "NOT_STARTED"
        at_risk = bool(covering["at_risk"]) if covering else False
        status = _cross_status(state, at_risk)
        blocked_reason = None
        if (
            previous is not None
            and status == "NOT_STARTED"
            and previous["status"] not in {"APPROVED", "AT_RISK"}
        ):
            blocked_reason = f"{previous['layer']} not approved here"
        entry = {
            "layer": layer["code"],
            "layer_id": layer["id"],
            "layer_name": layer["name"],
            "order_no": layer["order_no"],
            "status": status,
            "rfi_number": covering["number"] if covering else None,
            "since": covering["since"] if covering else None,
            "blocked_reason": blocked_reason,
        }
        entries.append(entry)
        previous = entry

    return {
        "package_id": package_id,
        "package_code": package.code,
        "package_name": package.name,
        "chainage": point,
        "chainage_label": chainage.fmt(point),
        "as_on": at.isoformat(),
        "layers": entries,
    }
