from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Query
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.deps import CurrentUser, DbSession, ensure_package_access
from app.domain import chainage
from app.errors import NotFound, ValidationFailed
from app.models import Layer, Package, RFI
from app.serializers import rfi_out
from app.services.explain_service import eligible_stretches, explain_stretch
from app.services.progress_service import as_on_moment, strip_for_package
from app.services.visual_service import cross_section_for_package, heatmap_for_package

router = APIRouter(prefix="/packages", tags=["packages"])


@router.get("")
def list_packages(user: CurrentUser, db: DbSession) -> list[dict]:
    query = select(Package).order_by(Package.code)
    if user.role not in {"pm", "admin"} and user.package_id is not None:
        query = query.where(Package.id == user.package_id)
    packages = db.scalars(query).all()
    layers = db.scalars(select(Layer).order_by(Layer.order_no)).all()
    return [
        {
            "id": package.id,
            "code": package.code,
            "name": package.name,
            "start_m": package.start_m,
            "end_m": package.end_m,
            "start_ch": chainage.fmt(package.start_m),
            "end_ch": chainage.fmt(package.end_m),
            "layers": [
                {"id": layer.id, "code": layer.code, "name": layer.name, "order_no": layer.order_no}
                for layer in layers
            ],
        }
        for package in packages
    ]


@router.get("/layers")
def list_layers(_user: CurrentUser, db: DbSession) -> list[dict]:
    layers = db.scalars(select(Layer).order_by(Layer.order_no)).all()
    return [
        {"id": layer.id, "code": layer.code, "name": layer.name, "order_no": layer.order_no} for layer in layers
    ]


def _package(db: DbSession, package_id: int) -> Package:
    package = db.get(Package, package_id)
    if package is None:
        raise NotFound("Package not found")
    return package


def _layer(db: DbSession, value: str | int | None) -> Layer:
    layer = None
    if isinstance(value, int) or (isinstance(value, str) and value.isdigit()):
        layer = db.get(Layer, int(value))
    elif value:
        layer = db.scalar(select(Layer).where(Layer.code == str(value).upper()))
    if layer is None:
        raise NotFound("Layer not found")
    return layer


def _parse_stretch(
    package: Package,
    from_ch: str | None,
    to_ch: str | None,
    from_m: int | None,
    to_m: int | None,
) -> tuple[int, int]:
    try:
        start = from_m if from_m is not None else chainage.parse_chainage(from_ch) if from_ch else package.start_m
        end = to_m if to_m is not None else chainage.parse_chainage(to_ch) if to_ch else package.end_m
    except chainage.ChainageError as exc:
        raise ValidationFailed("INVALID_CHAINAGE", str(exc)) from exc
    if start >= end:
        raise ValidationFailed("INVALID_RANGE", "Start chainage must be before end chainage")
    if start < package.start_m or end > package.end_m:
        raise ValidationFailed("OUT_OF_BOUNDS", "Stretch is outside the package")
    return start, end


@router.get("/{package_id}/strip")
def strip(
    package_id: int,
    user: CurrentUser,
    db: DbSession,
    as_on: date | None = None,
) -> dict:
    ensure_package_access(user, package_id)
    return strip_for_package(db, package_id, as_on_moment(as_on))


@router.get("/{package_id}/progress")
def progress(
    package_id: int,
    user: CurrentUser,
    db: DbSession,
    as_on: date | None = None,
) -> dict:
    ensure_package_access(user, package_id)
    from app.services.progress_service import progress_for_package

    return progress_for_package(db, package_id, as_on_moment(as_on))


@router.get("/{package_id}/heatmap")
def heatmap(
    package_id: int,
    user: CurrentUser,
    db: DbSession,
    layer: str | None = None,
    bucket_m: int = Query(default=100, description="Bucket width in metres: 50, 100, 250 or 500"),
    as_on: date | None = None,
) -> dict:
    ensure_package_access(user, package_id)
    layer_row = _layer(db, layer) if layer else None
    return heatmap_for_package(
        db,
        package_id,
        as_on_moment(as_on),
        layer=layer_row,
        bucket_m=bucket_m,
    )


@router.get("/{package_id}/cross-section")
def cross_section(
    package_id: int,
    user: CurrentUser,
    db: DbSession,
    chainage_m: int = Query(..., alias="chainage", ge=0, description="Chainage point in metres"),
    as_on: date | None = None,
) -> dict:
    ensure_package_access(user, package_id)
    return cross_section_for_package(db, package_id, chainage_m, as_on_moment(as_on))


@router.get("/{package_id}/stretch")
def stretch(
    package_id: int,
    user: CurrentUser,
    db: DbSession,
    layer: str = "GSB",
    from_ch: str | None = None,
    to_ch: str | None = None,
    from_m: int | None = None,
    to_m: int | None = None,
) -> dict:
    package = _package(db, package_id)
    ensure_package_access(user, package_id)
    layer_row = _layer(db, layer)
    start, end = _parse_stretch(package, from_ch, to_ch, from_m, to_m)
    rfis = db.scalars(
        select(RFI)
        .options(selectinload(RFI.segments), selectinload(RFI.layer))
        .where(RFI.package_id == package_id, RFI.layer_id == layer_row.id)
        .order_by(RFI.id)
    ).all()
    matches = []
    for rfi in rfis:
        ranges = [(int(segment.span.lower), int(segment.span.upper)) for segment in rfi.segments]
        if not ranges and rfi.requested_span is not None:
            ranges = [(int(rfi.requested_span.lower), int(rfi.requested_span.upper))]
        if chainage.overlaps(ranges, [(start, end)]):
            matches.append(rfi_out(rfi, include_decisions=True))
    return {
        "package_id": package_id,
        "layer": {"id": layer_row.id, "code": layer_row.code, "name": layer_row.name},
        "from_m": start,
        "to_m": end,
        "from_ch": chainage.fmt(start),
        "to_ch": chainage.fmt(end),
        "rfis": matches,
    }


@router.get("/{package_id}/stretch/explain")
def explain(
    package_id: int,
    user: CurrentUser,
    db: DbSession,
    layer: str = "WMM",
    from_ch: str | None = None,
    to_ch: str | None = None,
    from_m: int | None = None,
    to_m: int | None = None,
    as_on: date | None = None,
) -> dict:
    package = _package(db, package_id)
    ensure_package_access(user, package_id)
    layer_row = _layer(db, layer)
    start, end = _parse_stretch(package, from_ch, to_ch, from_m, to_m)
    return explain_stretch(db, package_id, layer_row, start, end, as_on_moment(as_on))


@router.get("/{package_id}/eligible")
def eligible(
    package_id: int,
    user: CurrentUser,
    db: DbSession,
    layer: str,
    as_on: date | None = None,
) -> dict:
    _package(db, package_id)
    ensure_package_access(user, package_id)
    layer_row = _layer(db, layer)
    return eligible_stretches(db, package_id, layer_row, as_on_moment(as_on))


@router.get("/{package_id}")
def package_detail(package_id: int, user: CurrentUser, db: DbSession) -> dict[str, Any]:
    ensure_package_access(user, package_id)
    package = _package(db, package_id)
    layers = db.scalars(select(Layer).order_by(Layer.order_no)).all()
    return {
        "id": package.id,
        "code": package.code,
        "name": package.name,
        "start_m": package.start_m,
        "end_m": package.end_m,
        "start_ch": chainage.fmt(package.start_m),
        "end_ch": chainage.fmt(package.end_m),
        "layers": [
            {"id": layer.id, "code": layer.code, "name": layer.name, "order_no": layer.order_no}
            for layer in layers
        ],
    }
