from __future__ import annotations

import csv
import io
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from fastapi import APIRouter, Depends, File, Query, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.deps import DbSession, require_roles
from app.errors import ValidationFailed
from app.models import Layer, Package, Plan, User
from app.serializers import plan_out
from app.services.audit import write_audit

router = APIRouter(prefix="/plans", tags=["plans"])


def _parse_month(raw: str) -> date:
    raw = raw.strip()
    try:
        if len(raw) == 7:
            return datetime.strptime(raw, "%Y-%m").date().replace(day=1)
        return datetime.strptime(raw, "%Y-%m-%d").date().replace(day=1)
    except ValueError as exc:
        raise ValidationFailed("INVALID_MONTH", f"Month {raw!r} must look like 2026-11") from exc


@router.get("")
def list_plans(
    db: DbSession,
    user: User = Depends(require_roles("pm", "admin")),
    package_id: int | None = None,
) -> list[dict]:
    query = select(Plan).order_by(Plan.month, Plan.layer_id)
    if package_id is not None:
        query = query.where(Plan.package_id == package_id)
    return [plan_out(plan) for plan in db.scalars(query).all()]


@router.post("/upload")
async def upload_plan(
    db: DbSession,
    file: UploadFile = File(...),
    dry_run: bool = Query(default=True),
    user: User = Depends(require_roles("pm", "admin")),
) -> dict:
    raw = await file.read()
    if len(raw) > 2_000_000:
        raise ValidationFailed("FILE_TOO_LARGE", "Plan CSV must be smaller than 2 MB")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ValidationFailed("INVALID_ENCODING", "Plan CSV must be UTF-8") from exc
    reader = csv.DictReader(io.StringIO(text))
    required = {"package", "layer", "month", "planned_km"}
    fields = {field.strip() for field in (reader.fieldnames or [])}
    if not required.issubset(fields):
        raise ValidationFailed(
            "INVALID_HEADER",
            "CSV needs columns: package, layer, month, planned_km",
            {"found": sorted(fields)},
        )

    packages = {pkg.code.upper(): pkg for pkg in db.scalars(select(Package)).all()}
    layers = {layer.code.upper(): layer for layer in db.scalars(select(Layer)).all()}
    errors: list[dict] = []
    parsed: list[dict] = []
    seen: set[tuple[int, int, date]] = set()
    for line_no, row in enumerate(reader, start=2):
        package_code = (row.get("package") or "").strip().upper()
        layer_code = (row.get("layer") or "").strip().upper()
        package = packages.get(package_code)
        layer = layers.get(layer_code)
        if package is None:
            errors.append({"line": line_no, "message": f"Unknown package {package_code!r}"})
            continue
        if layer is None:
            errors.append({"line": line_no, "message": f"Unknown layer {layer_code!r}"})
            continue
        if user.role != "admin" and user.package_id is not None and package.id != user.package_id:
            errors.append({"line": line_no, "message": "You can only upload a plan for your package"})
            continue
        try:
            month = _parse_month(row.get("month") or "")
            planned = Decimal((row.get("planned_km") or "").strip())
        except (ValidationFailed, InvalidOperation):
            errors.append({"line": line_no, "message": "month must be YYYY-MM and planned_km must be a number"})
            continue
        if planned < 0:
            errors.append({"line": line_no, "message": "planned_km cannot be negative"})
            continue
        key = (package.id, layer.id, month)
        if key in seen:
            errors.append({"line": line_no, "message": "Duplicate package/layer/month row"})
            continue
        seen.add(key)
        parsed.append(
            {"package": package, "layer": layer, "month": month, "planned_km": planned, "line": line_no}
        )

    if dry_run:
        return {
            "dry_run": True,
            "valid": not errors,
            "rows": len(parsed),
            "errors": errors,
            "preview": [
                {
                    "line": item["line"],
                    "package": item["package"].code,
                    "layer": item["layer"].code,
                    "month": item["month"].isoformat(),
                    "planned_km": float(item["planned_km"]),
                }
                for item in parsed[:100]
            ],
        }
    if errors:
        raise ValidationFailed(
            "PLAN_INVALID",
            f"The plan has {len(errors)} validation error(s); nothing was saved.",
            {"errors": errors},
        )

    for item in parsed:
        existing = db.scalar(
            select(Plan).where(
                Plan.package_id == item["package"].id,
                Plan.layer_id == item["layer"].id,
                Plan.month == item["month"],
            )
        )
        if existing is None:
            db.add(
                Plan(
                    package_id=item["package"].id,
                    layer_id=item["layer"].id,
                    month=item["month"],
                    planned_km=item["planned_km"],
                )
            )
        else:
            existing.planned_km = item["planned_km"]
    write_audit(
        db,
        actor_id=user.id,
        entity="plan",
        entity_id="bulk",
        action="UPLOAD",
        new_value={"rows": len(parsed), "packages": sorted({item["package"].code for item in parsed})},
    )
    db.commit()
    return {"dry_run": False, "saved": len(parsed), "errors": []}
