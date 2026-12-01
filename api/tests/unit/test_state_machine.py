from __future__ import annotations

import pytest

from app.domain import state_machine
from app.errors import Conflict, Forbidden

STATES = [
    "DRAFT",
    "SUBMITTED",
    "SCHEDULED",
    "INSPECTED",
    "APPROVED",
    "REJECTED",
    "PARTLY_APPROVED",
]
ACTIONS = ["SUBMIT", "EDIT", "SCHEDULE", "INSPECT", "APPROVE", "REJECT", "PARTIAL", "RESUBMIT"]
ROLES = ["contractor", "engineer", "pm", "admin"]


def test_transition_table_is_the_source_of_truth():
    assert state_machine.TRANSITIONS[("DRAFT", "SUBMIT")].target == "SUBMITTED"
    assert state_machine.TRANSITIONS[("INSPECTED", "APPROVE")].target == "APPROVED"
    assert state_machine.TRANSITIONS[("INSPECTED", "PARTIAL")].target == "PARTLY_APPROVED"
    assert state_machine.TRANSITIONS[("REJECTED", "RESUBMIT")].target == "DRAFT"


@pytest.mark.parametrize("state", STATES)
@pytest.mark.parametrize("action", ACTIONS)
@pytest.mark.parametrize("role", ROLES)
def test_full_matrix(state, action, role):
    allowed = (
        (state, action) in state_machine.TRANSITIONS
        and role in state_machine.TRANSITIONS[(state, action)].roles
    )
    try:
        state_machine.assert_transition(state, action, role)
    except (Conflict, Forbidden):
        assert not allowed
    else:
        assert allowed


def test_wrong_role_message_is_human():
    with pytest.raises(Forbidden, match="contractor"):
        state_machine.assert_transition("INSPECTED", "APPROVE", "contractor")


def test_wrong_state_message_names_state_and_action():
    with pytest.raises(Conflict, match="RFI is SUBMITTED"):
        state_machine.assert_transition("SUBMITTED", "APPROVE", "engineer")


def test_decision_alias():
    assert state_machine.action_for_decision("approve") == "APPROVE"
    assert state_machine.action_for_decision("reject") == "REJECT"
    assert state_machine.action_for_decision("partial") == "PARTIAL"
