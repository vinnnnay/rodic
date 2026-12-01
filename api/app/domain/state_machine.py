"""The RFI state machine is intentionally data, not scattered if-statements."""

from __future__ import annotations

from dataclasses import dataclass

from app.errors import Conflict, Forbidden

DRAFT = "DRAFT"
SUBMITTED = "SUBMITTED"
SCHEDULED = "SCHEDULED"
INSPECTED = "INSPECTED"
APPROVED = "APPROVED"
REJECTED = "REJECTED"
PARTLY_APPROVED = "PARTLY_APPROVED"


@dataclass(frozen=True)
class Transition:
    target: str
    roles: frozenset[str]


TRANSITIONS: dict[tuple[str, str], Transition] = {
    (DRAFT, "SUBMIT"): Transition(SUBMITTED, frozenset({"contractor"})),
    (DRAFT, "EDIT"): Transition(DRAFT, frozenset({"contractor"})),
    (SUBMITTED, "SCHEDULE"): Transition(SCHEDULED, frozenset({"engineer"})),
    (SCHEDULED, "INSPECT"): Transition(INSPECTED, frozenset({"engineer"})),
    (INSPECTED, "APPROVE"): Transition(APPROVED, frozenset({"engineer"})),
    (INSPECTED, "REJECT"): Transition(REJECTED, frozenset({"engineer"})),
    (INSPECTED, "PARTIAL"): Transition(PARTLY_APPROVED, frozenset({"engineer"})),
    (REJECTED, "RESUBMIT"): Transition(DRAFT, frozenset({"contractor"})),
    (PARTLY_APPROVED, "RESUBMIT"): Transition(DRAFT, frozenset({"contractor"})),
}

ACTION_ALIASES = {
    "approve": "APPROVE",
    "reject": "REJECT",
    "partial": "PARTIAL",
}


def action_for_decision(decision: str) -> str:
    try:
        return ACTION_ALIASES[decision]
    except KeyError as exc:
        raise Conflict("INVALID_DECISION", f"Unknown decision {decision!r}") from exc


def assert_transition(state: str, action: str, role: str) -> Transition:
    """Raise a precise, human error when a transition is not allowed."""
    key = (state, action)
    transition = TRANSITIONS.get(key)
    if transition is None:
        allowed = sorted(a for (s, a) in TRANSITIONS if s == state)
        raise Conflict(
            "INVALID_TRANSITION",
            f"RFI is {state}, cannot {action.lower().replace('_', ' ')}. "
            f"Allowed from {state}: {', '.join(allowed) if allowed else 'nothing'}.",
            {"state": state, "action": action, "allowed_actions": allowed},
        )
    if role not in transition.roles:
        raise Forbidden(
            f"Role {role!r} cannot {action.lower()}. "
            f"Only {', '.join(sorted(transition.roles))} may do that."
        )
    return transition


def can_transition(state: str, action: str, role: str) -> bool:
    transition = TRANSITIONS.get((state, action))
    return transition is not None and role in transition.roles
