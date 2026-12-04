from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError

from app.db import engine
from app.main import app


def _package(client, headers, code="PKG1"):
    rows = client.get("/packages", headers=headers).json()
    return next(row for row in rows if row["code"] == code)


def _layer(package, code):
    return next(layer for layer in package["layers"] if layer["code"] == code)


def _create(client, headers, package, layer, start, end, description="Test stretch"):
    response = client.post(
        "/rfis",
        headers=headers,
        json={
            "package_id": package["id"],
            "layer_id": layer["id"],
            "from_ch": start,
            "to_ch": end,
            "description": description,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def _submit(client, headers, rfi, expected=200):
    response = client.post(f"/rfis/{rfi['id']}/submit", headers=headers, json={"expected_version": rfi["version"]})
    assert response.status_code == expected, response.text
    return response.json()


def _inspect(client, contractor_headers, engineer_headers, rfi):
    scheduled = client.post(
        f"/rfis/{rfi['id']}/schedule",
        headers=engineer_headers,
        json={
            "scheduled_for": (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat(),
            "expected_version": rfi["version"],
        },
    )
    assert scheduled.status_code == 200, scheduled.text
    inspected = client.post(
        f"/rfis/{rfi['id']}/inspect",
        headers=engineer_headers,
        json={"expected_version": scheduled.json()["version"]},
    )
    assert inspected.status_code == 200, inspected.text
    return inspected.json()


def test_panel_scenario_end_to_end(seeded, login):
    contractor = login("contractor@roadline.dev", "Contractor123!")
    engineer = login("engineer@roadline.dev", "Engineer123!")
    package = _package(seeded, contractor)
    gsb = _layer(package, "GSB")
    wmm = _layer(package, "WMM")

    assert gsb["order_no"] < wmm["order_no"]

    full = _create(seeded, contractor, package, wmm, "10+000", "11+000")
    refused = _submit(seeded, contractor, full, expected=409)
    assert refused["code"] == "LAYER_NOT_APPROVED"
    assert "GSB not approved on 10+500 to 10+700" in refused["message"]
    assert refused["details"]["missing"] == [[10500, 10700]]

    eligible_rfi = _create(seeded, contractor, package, wmm, "10+000", "10+500")
    submitted = _submit(seeded, contractor, eligible_rfi)
    inspected = _inspect(seeded, contractor, engineer, submitted)

    decision = seeded.post(
        f"/rfis/{eligible_rfi['id']}/decision",
        headers=engineer,
        json={
            "decision": "partial",
            "reason": "Only the first 300 m passed density.",
            "approved_ranges": [{"from_ch": "10+000", "to_ch": "10+300"}],
            "expected_version": inspected["version"],
        },
    )
    assert decision.status_code == 200, decision.text
    payload = decision.json()
    assert payload["rfi"]["status"] == "PARTLY_APPROVED"
    assert payload["revision"]["revision"] == 1
    assert payload["revision"]["number"].endswith("/R1")
    assert payload["revision"]["seq_no"] == payload["rfi"]["seq_no"]
    assert payload["revision"]["requested_ranges"][0]["from_ch"] == "10+300"

    progress = seeded.get(f"/packages/{package['id']}/progress", headers=contractor)
    assert progress.status_code == 200, progress.text
    wmm_row = next(row for row in progress.json()["layers"] if row["code"] == "WMM")
    assert wmm_row["km_done"] == 0.3
    gsb_row = next(row for row in progress.json()["layers"] if row["code"] == "GSB")
    assert gsb_row["km_done"] == 0.8


def test_overlap_is_refused_by_api_and_database(seeded, login, db):
    contractor = login("contractor@roadline.dev", "Contractor123!")
    package = _package(seeded, contractor)
    gsb = _layer(package, "GSB")

    first = _submit(seeded, contractor, _create(seeded, contractor, package, gsb, "1+000", "1+500"))
    second = _create(seeded, contractor, package, gsb, "1+200", "1+700")
    refused = _submit(seeded, contractor, second, expected=409)
    assert refused["code"] == "OVERLAP"

    with pytest.raises(IntegrityError):
        db.execute(
            text(
                """
                INSERT INTO rfi_segments (rfi_id, package_id, layer_id, span, state)
                VALUES (:rfi_id, :package_id, :layer_id, int4range(1200, 1250, '[)'), 'OPEN')
                """
            ),
            {"rfi_id": first["id"], "package_id": package["id"], "layer_id": gsb["id"]},
        )
        db.commit()
    db.rollback()


def test_two_simultaneous_approvals_one_wins(seeded, login):
    contractor = login("contractor@roadline.dev", "Contractor123!")
    engineer = login("engineer@roadline.dev", "Engineer123!")
    package = _package(seeded, contractor)
    wmm = _layer(package, "WMM")
    rfi = _submit(seeded, contractor, _create(seeded, contractor, package, wmm, "10+000", "10+500"))
    inspected = _inspect(seeded, contractor, engineer, rfi)
    token = engineer["Authorization"]

    async def approve() -> httpx.Response:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.post(
                f"/rfis/{rfi['id']}/decision",
                headers={"Authorization": token},
                json={
                    "decision": "approve",
                    "reason": "Concurrent approval test",
                    "approved_ranges": [],
                    "expected_version": inspected["version"],
                },
            )

    async def run_both():
        return await asyncio.gather(approve(), approve())

    first, second = asyncio.run(run_both())
    codes = sorted([first.status_code, second.status_code])
    assert codes == [200, 409], (first.text, second.text)
    conflict = first if first.status_code == 409 else second
    assert conflict.json()["code"] == "VERSION_CONFLICT"


def test_audit_chain_and_append_only_triggers(seeded, login, db):
    admin = login("admin@roadline.dev", "Admin123!")
    verified = seeded.get("/audit/verify", headers=admin)
    assert verified.status_code == 200, verified.text
    assert verified.json()["intact"] is True
    assert verified.json()["rows"] > 0

    with pytest.raises(DBAPIError, match="append-only"):
        db.execute(text("UPDATE audit_log SET action = 'HACKED' WHERE id = 1"))
        db.commit()
    db.rollback()

    with pytest.raises(DBAPIError, match="append-only"):
        db.execute(text("DELETE FROM audit_log WHERE id = 1"))
        db.commit()
    db.rollback()

    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE audit_log DISABLE TRIGGER USER"))
        conn.execute(text("UPDATE audit_log SET action = 'HACKED' WHERE id = 1"))
        conn.execute(text("ALTER TABLE audit_log ENABLE TRIGGER USER"))

    broken = seeded.get("/audit/verify", headers=admin)
    assert broken.status_code == 200
    assert broken.json()["intact"] is False
    assert broken.json()["broken_row_id"] == 1


def test_contractor_is_scoped_to_own_package(seeded, login, db):
    pkg1_contractor = login("contractor@roadline.dev", "Contractor123!")
    pkg2_contractor = login("contractor2@roadline.dev", "Contractor123!")
    rfi_id = db.execute(
        text("SELECT r.id FROM rfis r JOIN packages p ON p.id = r.package_id WHERE p.code = 'PKG1' LIMIT 1")
    ).scalar_one()

    response = seeded.get(f"/rfis/{rfi_id}", headers=pkg2_contractor)
    assert response.status_code == 403
    assert response.json()["code"] == "FORBIDDEN"

    rows = seeded.get("/rfis", headers=pkg2_contractor).json()
    assert rows
    assert all(row["package_id"] != 1 for row in rows)


def test_ready_and_explain_for_panel(seeded, login):
    contractor = login("contractor@roadline.dev", "Contractor123!")
    package = _package(seeded, contractor)

    eligible = seeded.get(f"/packages/{package['id']}/eligible?layer=WMM", headers=contractor)
    assert eligible.status_code == 200, eligible.text
    ranges = [(row["start_m"], row["end_m"]) for row in eligible.json()["ranges"]]
    assert ranges == [(10000, 10500), (10700, 11000)]
    assert (10500, 10700) not in ranges

    explain = seeded.get(
        f"/packages/{package['id']}/stretch/explain?layer=WMM&from_ch=10%2B000&to_ch=11%2B000",
        headers=contractor,
    )
    assert explain.status_code == 200, explain.text
    segments = explain.json()["segments"]
    assert any(segment["reason"] == "BELOW_NOT_APPROVED" for segment in segments)
    assert any(segment["reason"] == "READY_NOT_REQUESTED" for segment in segments)
    missing = [
        (segment["from_m"], segment["to_m"])
        for segment in segments
        if segment["reason"] == "BELOW_NOT_APPROVED"
    ]
    assert missing == [(10500, 10700)]


def test_as_on_equals_live_and_historical_strip(seeded, login):
    contractor = login("contractor@roadline.dev", "Contractor123!")
    engineer = login("engineer@roadline.dev", "Engineer123!")
    package = _package(seeded, contractor)
    today = datetime.now(timezone.utc).date().isoformat()
    forty_days_ago = (datetime.now(timezone.utc) - timedelta(days=40)).date().isoformat()

    live = seeded.get(f"/packages/{package['id']}/strip", headers=contractor)
    as_on_today = seeded.get(f"/packages/{package['id']}/strip?as_on={today}", headers=contractor)
    assert live.status_code == 200 and as_on_today.status_code == 200
    assert live.json()["layers"] == as_on_today.json()["layers"]
    assert all(layer["id"] == layer["layer_id"] for layer in live.json()["layers"])

    progress = seeded.get(f"/packages/{package['id']}/progress", headers=contractor)
    assert progress.status_code == 200
    assert all(layer["id"] == layer["layer_id"] for layer in progress.json()["layers"])

    dashboard = seeded.get(f"/dashboard/{package['id']}", headers=engineer)
    assert dashboard.status_code == 200
    assert all(layer["id"] == layer["layer_id"] for layer in dashboard.json()["layers"])

    historic = seeded.get(f"/packages/{package['id']}/strip?as_on={forty_days_ago}", headers=contractor)
    assert historic.status_code == 200
    gsb = next(layer for layer in historic.json()["layers"] if layer["code"] == "GSB")
    assert gsb["km_done"] == 0
