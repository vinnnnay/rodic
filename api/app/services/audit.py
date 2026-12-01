from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.models import AuditLog

AUDIT_CHAIN_LOCK = 7_146_509_013


def canonical_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)


def _payload(row: AuditLog) -> dict[str, Any]:
    return {
        "at": row.at.astimezone(timezone.utc).isoformat() if row.at.tzinfo else row.at.isoformat(),
        "actor_id": row.actor_id,
        "entity": row.entity,
        "entity_id": row.entity_id,
        "action": row.action,
        "old_value": row.old_value,
        "new_value": row.new_value,
    }


def hash_row(row: AuditLog) -> str:
    material = (row.prev_hash or "") + canonical_json(_payload(row))
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


def write_audit(
    session: Session,
    *,
    actor_id: int | None,
    entity: str,
    entity_id: str | int,
    action: str,
    old_value: dict | None = None,
    new_value: dict | None = None,
) -> AuditLog:
    """Append an audit row inside the caller's transaction.

    A transaction-scoped advisory lock keeps the hash chain linear even when
    two requests finish at the same instant.  The DB trigger (see migration)
    independently rejects UPDATE/DELETE on the table.
    """
    session.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": AUDIT_CHAIN_LOCK})
    previous = session.execute(text("SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1")).scalar_one_or_none()
    row = AuditLog(
        at=datetime.now(timezone.utc),
        actor_id=actor_id,
        entity=entity,
        entity_id=str(entity_id),
        action=action,
        old_value=old_value,
        new_value=new_value,
        prev_hash=previous,
    )
    row.hash = hash_row(row)
    session.add(row)
    session.flush()
    return row


def verify_chain(session: Session) -> dict[str, Any]:
    rows = session.execute(text("SELECT * FROM audit_log ORDER BY id")).mappings().all()
    previous: str | None = None
    for raw in rows:
        row = AuditLog(
            id=raw["id"],
            at=raw["at"],
            actor_id=raw["actor_id"],
            entity=raw["entity"],
            entity_id=raw["entity_id"],
            action=raw["action"],
            old_value=raw["old_value"],
            new_value=raw["new_value"],
            prev_hash=raw["prev_hash"],
            hash=raw["hash"],
        )
        if row.prev_hash != previous or hash_row(row) != row.hash:
            return {
                "intact": False,
                "rows": len(rows),
                "broken_row_id": row.id,
                "expected_prev_hash": previous,
                "actual_prev_hash": row.prev_hash,
            }
        previous = row.hash
    return {"intact": True, "rows": len(rows), "head": previous}
