from __future__ import annotations

import time
from collections import defaultdict, deque

from fastapi import APIRouter, Request
from sqlalchemy import select

from app.deps import CurrentUser, DbSession
from app.errors import AppError, Unauthorized
from app.models import User
from app.schemas import LoginRequest, RefreshRequest, TokenPair
from app.security import create_token_pair, decode_token, verify_password
from app.serializers import user_out

router = APIRouter(prefix="/auth", tags=["auth"])

_ATTEMPTS: dict[str, deque[float]] = defaultdict(deque)
_WINDOW_SECONDS = 60
_MAX_ATTEMPTS = 8


def _rate_limit(key: str) -> None:
    now = time.time()
    attempts = _ATTEMPTS[key]
    while attempts and now - attempts[0] > _WINDOW_SECONDS:
        attempts.popleft()
    if len(attempts) >= _MAX_ATTEMPTS:
        raise AppError(429, "RATE_LIMITED", "Too many sign-in attempts. Please wait a minute and try again.")
    attempts.append(now)


@router.post("/login", response_model=TokenPair)
def login(payload: LoginRequest, request: Request, db: DbSession) -> dict:
    key = f"{request.client.host if request.client else 'unknown'}:{payload.email.lower()}"
    _rate_limit(key)
    user = db.scalar(select(User).where(User.email == payload.email.lower(), User.active.is_(True)))
    if user is None or not verify_password(payload.password, user.password_hash):
        raise Unauthorized("Incorrect email or password")
    _ATTEMPTS.pop(key, None)
    return create_token_pair(user.id, user.role)


@router.post("/refresh", response_model=TokenPair)
def refresh(payload: RefreshRequest, db: DbSession) -> dict:
    claims = decode_token(payload.refresh_token, "refresh")
    user = db.get(User, int(claims["sub"]))
    if user is None or not user.active:
        raise Unauthorized("User no longer exists")
    return create_token_pair(user.id, user.role)


@router.get("/me")
def me(user: CurrentUser) -> dict:
    return user_out(user)
