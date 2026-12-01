from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.errors import Conflict
from app.models import IdempotencyKey, User

PENDING = {"__pending__": True}


def begin(db: Session, user: User, key: str | None, endpoint: str) -> dict[str, Any] | None:
    """Reserve an idempotency key, returning a prior stored response if present."""
    if not key:
        return None
    existing = db.scalar(
        select(IdempotencyKey).where(
            IdempotencyKey.user_id == user.id,
            IdempotencyKey.key == key,
            IdempotencyKey.endpoint == endpoint,
        )
    )
    if existing is not None:
        if existing.response == PENDING:
            raise Conflict(
                "IDEMPOTENCY_IN_PROGRESS",
                "A request with this idempotency key is already being processed.",
            )
        return existing.response
    db.add(IdempotencyKey(user_id=user.id, key=key, endpoint=endpoint, status_code=200, response=PENDING))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = db.scalar(
            select(IdempotencyKey).where(
                IdempotencyKey.user_id == user.id,
                IdempotencyKey.key == key,
                IdempotencyKey.endpoint == endpoint,
            )
        )
        if existing and existing.response != PENDING:
            return existing.response
        raise Conflict("IDEMPOTENCY_IN_PROGRESS", "A request with this idempotency key is already being processed.")
    return None


def finish(db: Session, user: User, key: str | None, endpoint: str, response: dict[str, Any]) -> None:
    if not key:
        return
    row = db.scalar(
        select(IdempotencyKey).where(
            IdempotencyKey.user_id == user.id,
            IdempotencyKey.key == key,
            IdempotencyKey.endpoint == endpoint,
        )
    )
    if row is not None:
        row.response = response
        db.commit()


def abort(db: Session, user: User, key: str | None, endpoint: str) -> None:
    if not key:
        return
    row = db.scalar(
        select(IdempotencyKey).where(
            IdempotencyKey.user_id == user.id,
            IdempotencyKey.key == key,
            IdempotencyKey.endpoint == endpoint,
        )
    )
    if row is not None:
        db.delete(row)
        db.commit()
