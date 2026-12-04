from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.models import RFI, RFISegment, User
from app.range_utils import pg_range
from tests.integration.test_workflow import _create, _inspect, _layer, _package, _submit


def _insert_rejected(
    db,
    *,
    package: dict,
    layer: dict,
    seq: int,
    start: int,
    end: int,
    raised_by: int,
    rejected_at: datetime,
) -> None:
    rfi = RFI(
        package_id=package["id"],
        layer_id=layer["id"],
        seq_no=seq,
        revision=0,
        number=f"HEAT/{package['code']}/{layer['code']}/{seq}",
        status="REJECTED",
        raised_by=raised_by,
        requested_span=pg_range(start, end),
        requested_ranges=[[start, end]],
        description="Heatmap fixture",
        submitted_at=rejected_at - timedelta(days=1),
        decided_at=rejected_at,
        version=1,
    )
    db.add(rfi)
    db.flush()
    db.add(
        RFISegment(
            rfi_id=rfi.id,
            package_id=package["id"],
            layer_id=layer["id"],
            span=pg_range(start, end),
            state="REJECTED",
            rejected_at=rejected_at,
        )
    )
    db.commit()


def test_heatmap_bucket_counts_and_as_on(seeded, login, db):
    contractor = login("contractor@roadline.dev", "Contractor123!")
    package = _package(seeded, contractor)
    bc = _layer(package, "BC")
    raised_by = db.scalar(select(User.id).where(User.email == "contractor@roadline.dev"))

    now = datetime.now(timezone.utc)
    _insert_rejected(
        db,
        package=package,
        layer=bc,
        seq=1,
        start=10_000,
        end=10_300,
        raised_by=raised_by,
        rejected_at=now - timedelta(days=2),
    )
    _insert_rejected(
        db,
        package=package,
        layer=bc,
        seq=2,
        start=10_200,
        end=10_400,
        raised_by=raised_by,
        rejected_at=now - timedelta(days=1),
    )

    today = now.date().isoformat()
    response = seeded.get(
        f"/packages/{package['id']}/heatmap?layer=BC&bucket_m=100&as_on={today}",
        headers=contractor,
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["bucket_m"] == 100
    assert payload["max_rejections"] == 2
    by_start = {row["from_m"]: row["rejections"] for row in payload["buckets"]}
    assert by_start[10_000] == 1
    assert by_start[10_100] == 1
    assert by_start[10_200] == 2
    assert by_start[10_300] == 1
    assert by_start[10_400] == 0

    before = (now - timedelta(days=5)).date().isoformat()
    historic = seeded.get(
        f"/packages/{package['id']}/heatmap?layer=BC&bucket_m=100&as_on={before}",
        headers=contractor,
    )
    assert historic.status_code == 200, historic.text
    assert historic.json()["max_rejections"] == 0
    assert all(row["rejections"] == 0 for row in historic.json()["buckets"])


def test_heatmap_is_scoped_to_contractor_package(seeded, login):
    pkg2_contractor = login("contractor2@roadline.dev", "Contractor123!")
    response = seeded.get("/packages/1/heatmap?bucket_m=100", headers=pkg2_contractor)
    assert response.status_code == 403
    assert response.json()["code"] == "FORBIDDEN"


def test_cross_section_statuses_and_upper_bound_boundary(seeded, login):
    contractor = login("contractor@roadline.dev", "Contractor123!")
    engineer = login("engineer@roadline.dev", "Engineer123!")
    package = _package(seeded, contractor)
    gsb = _layer(package, "GSB")
    wmm = _layer(package, "WMM")

    gsb_rfi = _create(seeded, contractor, package, gsb, "10+500", "10+700")
    submitted = _submit(seeded, contractor, gsb_rfi)
    inspected = _inspect(seeded, contractor, engineer, submitted)
    approved = seeded.post(
        f"/rfis/{gsb_rfi['id']}/decision",
        headers=engineer,
        json={
            "decision": "approve",
            "reason": "Fills the GSB gap for cross-section coverage.",
            "approved_ranges": [],
            "expected_version": inspected["version"],
        },
    )
    assert approved.status_code == 200, approved.text

    wmm_rfi = _create(seeded, contractor, package, wmm, "10+600", "10+650")
    _submit(seeded, contractor, wmm_rfi)

    response = seeded.get(
        f"/packages/{package['id']}/cross-section?chainage=10600",
        headers=contractor,
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["chainage_label"] == "10+600"
    rows = payload["layers"]
    assert [row["layer"] for row in rows] == ["EMB", "SG", "GSB", "WMM", "DBM", "BC"]
    by_code = {row["layer"]: row for row in rows}
    assert by_code["EMB"]["status"] == "APPROVED"
    assert by_code["SG"]["status"] == "APPROVED"
    assert by_code["GSB"]["status"] == "APPROVED"
    assert by_code["WMM"]["status"] == "UNDER_INSPECTION"
    assert by_code["WMM"]["rfi_number"] == wmm_rfi["number"]
    assert by_code["DBM"]["status"] == "NOT_STARTED"
    assert by_code["DBM"]["rfi_number"] is None
    assert by_code["DBM"]["blocked_reason"] == "WMM not approved here"

    boundary = seeded.get(
        f"/packages/{package['id']}/cross-section?chainage=10650",
        headers=contractor,
    )
    assert boundary.status_code == 200, boundary.text
    boundary_wmm = next(row for row in boundary.json()["layers"] if row["layer"] == "WMM")
    assert boundary_wmm["status"] == "NOT_STARTED"
    assert boundary_wmm["rfi_number"] is None
