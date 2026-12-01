from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.domain import chainage


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=200)


class RefreshRequest(BaseModel):
    refresh_token: str


class TokenPair(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int


class RangeIn(BaseModel):
    from_ch: str | int
    to_ch: str | int

    @field_validator("from_ch", "to_ch")
    @classmethod
    def parse_value(cls, value: str | int) -> int:
        try:
            return chainage.parse_chainage(value)
        except chainage.ChainageError as exc:
            raise ValueError(str(exc)) from exc

    def as_tuple(self) -> tuple[int, int]:
        if self.from_ch >= self.to_ch:
            raise ValueError("Range start must be before end")
        return int(self.from_ch), int(self.to_ch)


class RFICreate(BaseModel):
    package_id: int
    layer_id: int
    from_ch: str | int
    to_ch: str | int
    description: str = Field(default="", max_length=4000)
    assigned_engineer: int | None = None

    @field_validator("from_ch", "to_ch")
    @classmethod
    def parse_value(cls, value: str | int) -> int:
        try:
            return chainage.parse_chainage(value)
        except chainage.ChainageError as exc:
            raise ValueError(str(exc)) from exc


class RFIUpdate(BaseModel):
    from_ch: str | int | None = None
    to_ch: str | int | None = None
    description: str | None = Field(default=None, max_length=4000)

    @field_validator("from_ch", "to_ch")
    @classmethod
    def parse_value(cls, value: str | int | None) -> int | None:
        if value is None:
            return None
        try:
            return chainage.parse_chainage(value)
        except chainage.ChainageError as exc:
            raise ValueError(str(exc)) from exc


class ActionRequest(BaseModel):
    expected_version: int | None = Field(default=None, ge=0)


class ScheduleRequest(ActionRequest):
    scheduled_for: datetime


class InspectRequest(ActionRequest):
    notes: str = Field(default="", max_length=2000)


class DecisionRequest(ActionRequest):
    decision: Literal["approve", "reject", "partial"]
    reason: str = Field(default="", max_length=4000)
    approved_ranges: list[RangeIn] = Field(default_factory=list)


class RevokeRequest(BaseModel):
    reason: str = Field(min_length=1, max_length=4000)
    expected_version: int | None = Field(default=None, ge=0)


class PackageIn(BaseModel):
    code: str = Field(min_length=1, max_length=32)
    name: str = Field(min_length=1, max_length=200)
    start_m: int = Field(default=0, ge=0)
    end_m: int = Field(default=20000, gt=0)


class LayerIn(BaseModel):
    code: str = Field(min_length=1, max_length=20)
    name: str = Field(min_length=1, max_length=80)
    order_no: int = Field(ge=1, le=50)


class UserIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=200)
    role: Literal["contractor", "engineer", "pm", "admin"]
    package_id: int | None = None
    contractor_id: int | None = None


class UserUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    password: str | None = Field(default=None, min_length=8, max_length=200)
    role: Literal["contractor", "engineer", "pm", "admin"] | None = None
    package_id: int | None = None
    contractor_id: int | None = None
    active: bool | None = None


class PackageUpdate(BaseModel):
    code: str | None = Field(default=None, min_length=1, max_length=32)
    name: str | None = Field(default=None, min_length=1, max_length=200)
    start_m: int | None = Field(default=None, ge=0)
    end_m: int | None = Field(default=None, gt=0)


class LayerUpdate(BaseModel):
    code: str | None = Field(default=None, min_length=1, max_length=20)
    name: str | None = Field(default=None, min_length=1, max_length=80)
    order_no: int | None = Field(default=None, ge=1, le=50)
