from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import ExcludeConstraint, INT4RANGE, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql import func

from app.db import Base


class Package(Base):
    __tablename__ = "packages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    start_m: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    end_m: Mapped[int] = mapped_column(Integer, nullable=False, default=20000, server_default="20000")

    layers: Mapped[list[Layer]] = relationship(back_populates="package_rel", cascade="all, delete-orphan")


class Layer(Base):
    __tablename__ = "layers"
    __table_args__ = (UniqueConstraint("order_no", name="uq_layers_order_no"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    package_id: Mapped[int | None] = mapped_column(ForeignKey("packages.id", ondelete="CASCADE"), nullable=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    code: Mapped[str] = mapped_column(String(20), nullable=False)
    order_no: Mapped[int] = mapped_column(Integer, nullable=False)

    package_rel: Mapped[Package | None] = relationship(back_populates="layers")


class User(Base):
    __tablename__ = "users"
    __table_args__ = (CheckConstraint("role IN ('contractor','engineer','pm','admin')", name="role_valid"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    package_id: Mapped[int | None] = mapped_column(ForeignKey("packages.id", ondelete="SET NULL"), nullable=True)
    contractor_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class RFI(Base):
    __tablename__ = "rfis"
    __table_args__ = (
        UniqueConstraint("package_id", "layer_id", "seq_no", "revision", name="uq_rfis_number_revision"),
        CheckConstraint("revision >= 0", name="revision_non_negative"),
        CheckConstraint("version >= 0", name="version_non_negative"),
        CheckConstraint(
            "status IN ('DRAFT','SUBMITTED','SCHEDULED','INSPECTED','APPROVED','REJECTED','PARTLY_APPROVED')",
            name="status_valid",
        ),
        Index("ix_rfis_status_submitted", "status", "submitted_at"),
        Index("ix_rfis_package_layer", "package_id", "layer_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    package_id: Mapped[int] = mapped_column(ForeignKey("packages.id", ondelete="RESTRICT"), nullable=False)
    layer_id: Mapped[int] = mapped_column(ForeignKey("layers.id", ondelete="RESTRICT"), nullable=False)
    seq_no: Mapped[int] = mapped_column(Integer, nullable=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    number: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    parent_rfi_id: Mapped[int | None] = mapped_column(ForeignKey("rfis.id", ondelete="SET NULL"), nullable=True)
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="DRAFT")
    raised_by: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    assigned_engineer: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    requested_span: Mapped[Any] = mapped_column(INT4RANGE, nullable=False)
    requested_ranges: Mapped[list | None] = mapped_column(JSONB, nullable=True)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    scheduled_for: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    inspected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    segments: Mapped[list[RFISegment]] = relationship(
        back_populates="rfi", cascade="all, delete-orphan", order_by="RFISegment.id"
    )
    decisions: Mapped[list[RFIDecision]] = relationship(
        back_populates="rfi", cascade="all, delete-orphan", order_by="RFIDecision.id"
    )
    package: Mapped[Package] = relationship()
    layer: Mapped[Layer] = relationship()
    parent: Mapped[RFI | None] = relationship(remote_side=[id], back_populates="revisions")
    revisions: Mapped[list[RFI]] = relationship(back_populates="parent")


class RFISegment(Base):
    __tablename__ = "rfi_segments"
    __table_args__ = (
        CheckConstraint("state IN ('OPEN','APPROVED','REJECTED','REVOKED')", name="segment_state_valid"),
        CheckConstraint("lower(span) < upper(span)", name="span_non_empty"),
        ExcludeConstraint(
            ("package_id", "="),
            ("layer_id", "="),
            ("span", "&&"),
            using="gist",
            where=text("state IN ('OPEN','APPROVED')"),
            name="no_overlap_active",
        ),
        Index("ix_rfi_segments_lookup", "package_id", "layer_id", "span", postgresql_using="gist"),
        Index("ix_rfi_segments_state", "state", "package_id", "layer_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    rfi_id: Mapped[int] = mapped_column(ForeignKey("rfis.id", ondelete="CASCADE"), nullable=False, index=True)
    package_id: Mapped[int] = mapped_column(ForeignKey("packages.id", ondelete="RESTRICT"), nullable=False)
    layer_id: Mapped[int] = mapped_column(ForeignKey("layers.id", ondelete="RESTRICT"), nullable=False)
    span: Mapped[Any] = mapped_column(INT4RANGE, nullable=False)
    state: Mapped[str] = mapped_column(String(20), nullable=False)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    rejected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    at_risk: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="false")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    rfi: Mapped[RFI] = relationship(back_populates="segments")
    package: Mapped[Package] = relationship()
    layer: Mapped[Layer] = relationship()


class RFIDecision(Base):
    __tablename__ = "rfi_decisions"
    __table_args__ = (CheckConstraint("decision IN ('approve','reject','partial','revoke')", name="decision_valid"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    rfi_id: Mapped[int] = mapped_column(ForeignKey("rfis.id", ondelete="CASCADE"), nullable=False, index=True)
    decided_by: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    decision: Mapped[str] = mapped_column(String(20), nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    approved_ranges: Mapped[list | None] = mapped_column(JSONB, nullable=True)
    decided_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    rfi: Mapped[RFI] = relationship(back_populates="decisions")
    user: Mapped[User] = relationship()


class Plan(Base):
    __tablename__ = "plans"
    __table_args__ = (
        UniqueConstraint("package_id", "layer_id", "month", name="uq_plans_package_layer_month"),
        CheckConstraint("planned_km >= 0", name="planned_positive"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    package_id: Mapped[int] = mapped_column(ForeignKey("packages.id", ondelete="CASCADE"), nullable=False)
    layer_id: Mapped[int] = mapped_column(ForeignKey("layers.id", ondelete="CASCADE"), nullable=False)
    month: Mapped[date] = mapped_column(Date, nullable=False)
    planned_km: Mapped[Decimal] = mapped_column(Numeric(8, 3), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    package: Mapped[Package] = relationship()
    layer: Mapped[Layer] = relationship()


class AuditLog(Base):
    __tablename__ = "audit_log"
    __table_args__ = (
        Index("ix_audit_entity", "entity", "entity_id"),
        Index("ix_audit_at", "at"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    actor_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    entity: Mapped[str] = mapped_column(String(60), nullable=False)
    entity_id: Mapped[str] = mapped_column(String(80), nullable=False)
    action: Mapped[str] = mapped_column(String(60), nullable=False)
    old_value: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    new_value: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    prev_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    hash: Mapped[str] = mapped_column(String(64), nullable=False)


class IdempotencyKey(Base):
    __tablename__ = "idempotency_keys"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    key: Mapped[str] = mapped_column(String(120), nullable=False)
    endpoint: Mapped[str] = mapped_column(String(120), nullable=False)
    status_code: Mapped[int] = mapped_column(Integer, nullable=False, default=200)
    response: Mapped[dict] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    __table_args__ = (UniqueConstraint("user_id", "key", "endpoint", name="uq_idempotency_user_key_endpoint"),)
