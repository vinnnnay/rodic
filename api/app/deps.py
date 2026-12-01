from __future__ import annotations

from collections.abc import Callable
from typing import Annotated

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.db import get_db
from app.errors import Forbidden, Unauthorized
from app.models import RFI, User
from app.security import decode_token

bearer = HTTPBearer(auto_error=False)
DbSession = Annotated[Session, Depends(get_db)]


def get_current_user(
    db: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> User:
    if credentials is None:
        raise Unauthorized()
    payload = decode_token(credentials.credentials, "access")
    try:
        user_id = int(payload["sub"])
    except (KeyError, TypeError, ValueError) as exc:
        raise Unauthorized("Malformed authentication token") from exc
    user = db.get(User, user_id)
    if user is None or not user.active:
        raise Unauthorized("User no longer exists or is inactive")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def require_roles(*roles: str) -> Callable[[User], User]:
    def dependency(user: CurrentUser) -> User:
        if user.role not in roles and user.role != "admin":
            raise Forbidden(
                f"Role {user.role!r} cannot access this resource. Required: {', '.join(roles)}."
            )
        return user

    return dependency


def ensure_package_access(user: User, package_id: int) -> None:
    if user.role in {"pm", "admin"}:
        return
    if user.package_id is not None and user.package_id != package_id:
        raise Forbidden("You can only access your assigned package")


def ensure_rfi_access(user: User, rfi: RFI) -> None:
    if user.role in {"pm", "admin"}:
        return
    if user.package_id is not None and user.package_id != rfi.package_id:
        raise Forbidden("You can only access RFIs in your assigned package")
