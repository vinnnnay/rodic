from __future__ import annotations

from fastapi import APIRouter, Depends, status
from sqlalchemy import select

from app.deps import DbSession, require_roles
from app.errors import Conflict, NotFound, ValidationFailed
from app.models import Layer, Package, User
from app.schemas import LayerIn, LayerUpdate, PackageIn, PackageUpdate, UserIn, UserUpdate
from app.security import hash_password
from app.serializers import user_out
from app.services.audit import write_audit

router = APIRouter(prefix="/admin", tags=["admin"])
AdminUser = Depends(require_roles("admin"))


@router.get("/packages")
def packages(db: DbSession, user: User = AdminUser) -> list[dict]:
    return [
        {
            "id": package.id,
            "code": package.code,
            "name": package.name,
            "start_m": package.start_m,
            "end_m": package.end_m,
        }
        for package in db.scalars(select(Package).order_by(Package.code)).all()
    ]


@router.post("/packages", status_code=status.HTTP_201_CREATED)
def create_package(payload: PackageIn, db: DbSession, user: User = AdminUser) -> dict:
    if payload.start_m >= payload.end_m:
        raise ValidationFailed("INVALID_RANGE", "Package end must be after start")
    if db.scalar(select(Package).where(Package.code == payload.code.upper())):
        raise Conflict("DUPLICATE_CODE", f"Package {payload.code} already exists")
    package = Package(
        code=payload.code.upper(),
        name=payload.name,
        start_m=payload.start_m,
        end_m=payload.end_m,
    )
    db.add(package)
    db.flush()
    write_audit(
        db,
        actor_id=user.id,
        entity="package",
        entity_id=package.id,
        action="CREATE",
        new_value={"code": package.code, "name": package.name, "start_m": package.start_m, "end_m": package.end_m},
    )
    db.commit()
    return {"id": package.id, "code": package.code, "name": package.name, "start_m": package.start_m, "end_m": package.end_m}


@router.patch("/packages/{package_id}")
def update_package(package_id: int, payload: PackageUpdate, db: DbSession, user: User = AdminUser) -> dict:
    package = db.get(Package, package_id)
    if package is None:
        raise NotFound("Package not found")
    old = {"code": package.code, "name": package.name, "start_m": package.start_m, "end_m": package.end_m}
    for field in ("code", "name", "start_m", "end_m"):
        value = getattr(payload, field)
        if value is not None:
            setattr(package, field, value.upper() if field == "code" else value)
    if package.start_m >= package.end_m:
        raise ValidationFailed("INVALID_RANGE", "Package end must be after start")
    write_audit(
        db,
        actor_id=user.id,
        entity="package",
        entity_id=package.id,
        action="UPDATE",
        old_value=old,
        new_value={"code": package.code, "name": package.name, "start_m": package.start_m, "end_m": package.end_m},
    )
    db.commit()
    return {"id": package.id, "code": package.code, "name": package.name, "start_m": package.start_m, "end_m": package.end_m}


@router.delete("/packages/{package_id}")
def delete_package(package_id: int, db: DbSession, user: User = AdminUser) -> dict:
    package = db.get(Package, package_id)
    if package is None:
        raise NotFound("Package not found")
    write_audit(
        db,
        actor_id=user.id,
        entity="package",
        entity_id=package.id,
        action="DELETE",
        old_value={"code": package.code, "name": package.name},
    )
    db.delete(package)
    db.commit()
    return {"deleted": True}


@router.get("/layers")
def layers(db: DbSession, user: User = AdminUser) -> list[dict]:
    return [
        {"id": layer.id, "code": layer.code, "name": layer.name, "order_no": layer.order_no}
        for layer in db.scalars(select(Layer).order_by(Layer.order_no)).all()
    ]


@router.post("/layers", status_code=status.HTTP_201_CREATED)
def create_layer(payload: LayerIn, db: DbSession, user: User = AdminUser) -> dict:
    if db.scalar(select(Layer).where(Layer.order_no == payload.order_no)):
        raise Conflict("DUPLICATE_ORDER", f"Layer order {payload.order_no} is already used")
    layer = Layer(code=payload.code.upper(), name=payload.name, order_no=payload.order_no)
    db.add(layer)
    db.flush()
    write_audit(
        db,
        actor_id=user.id,
        entity="layer",
        entity_id=layer.id,
        action="CREATE",
        new_value={"code": layer.code, "name": layer.name, "order_no": layer.order_no},
    )
    db.commit()
    return {"id": layer.id, "code": layer.code, "name": layer.name, "order_no": layer.order_no}


@router.patch("/layers/{layer_id}")
def update_layer(layer_id: int, payload: LayerUpdate, db: DbSession, user: User = AdminUser) -> dict:
    layer = db.get(Layer, layer_id)
    if layer is None:
        raise NotFound("Layer not found")
    old = {"code": layer.code, "name": layer.name, "order_no": layer.order_no}
    for field in ("code", "name", "order_no"):
        value = getattr(payload, field)
        if value is not None:
            setattr(layer, field, value.upper() if field == "code" else value)
    write_audit(
        db,
        actor_id=user.id,
        entity="layer",
        entity_id=layer.id,
        action="UPDATE",
        old_value=old,
        new_value={"code": layer.code, "name": layer.name, "order_no": layer.order_no},
    )
    db.commit()
    return {"id": layer.id, "code": layer.code, "name": layer.name, "order_no": layer.order_no}


@router.get("/users")
def users(db: DbSession, user: User = AdminUser) -> list[dict]:
    return [user_out(row) for row in db.scalars(select(User).order_by(User.id)).all()]


@router.post("/users", status_code=status.HTTP_201_CREATED)
def create_user(payload: UserIn, db: DbSession, user: User = AdminUser) -> dict:
    email = payload.email.lower()
    if db.scalar(select(User).where(User.email == email)):
        raise Conflict("DUPLICATE_EMAIL", "A user with that email already exists")
    row = User(
        name=payload.name,
        email=email,
        password_hash=hash_password(payload.password),
        role=payload.role,
        package_id=payload.package_id,
        contractor_id=payload.contractor_id,
    )
    db.add(row)
    db.flush()
    write_audit(
        db,
        actor_id=user.id,
        entity="user",
        entity_id=row.id,
        action="CREATE",
        new_value={"email": row.email, "role": row.role, "package_id": row.package_id},
    )
    db.commit()
    return user_out(row)


@router.patch("/users/{user_id}")
def update_user(user_id: int, payload: UserUpdate, db: DbSession, user: User = AdminUser) -> dict:
    row = db.get(User, user_id)
    if row is None:
        raise NotFound("User not found")
    old = user_out(row)
    if payload.name is not None:
        row.name = payload.name
    if payload.password:
        row.password_hash = hash_password(payload.password)
    if payload.role is not None:
        row.role = payload.role
    if payload.package_id is not None:
        row.package_id = payload.package_id
    if payload.contractor_id is not None:
        row.contractor_id = payload.contractor_id
    if payload.active is not None:
        row.active = payload.active
    write_audit(
        db,
        actor_id=user.id,
        entity="user",
        entity_id=row.id,
        action="UPDATE",
        old_value=old,
        new_value=user_out(row),
    )
    db.commit()
    return user_out(row)
