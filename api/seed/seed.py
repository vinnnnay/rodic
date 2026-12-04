from __future__ import annotations

from datetime import datetime, time, timedelta, timezone
from decimal import Decimal

from sqlalchemy import select

from app.db import SessionLocal
from app.models import Layer, Package, Plan, RFI, RFIDecision, RFISegment, User
from app.range_utils import pg_range
from app.security import hash_password
from app.services.audit import write_audit


def _at(days_ago: float) -> datetime:
    return datetime.now(timezone.utc) - timedelta(days=days_ago)


def _approved_rfi(
    db,
    *,
    package: Package,
    layer: Layer,
    seq: int,
    start: int,
    end: int,
    contractor: User,
    engineer: User,
    approved_days_ago: float,
    description: str,
) -> RFI:
    submitted = _at(approved_days_ago + 2)
    decided = _at(approved_days_ago)
    number = f"{package.code}/{layer.code}/{seq:04d}"
    rfi = RFI(
        package_id=package.id,
        layer_id=layer.id,
        seq_no=seq,
        revision=0,
        number=number,
        status="APPROVED",
        raised_by=contractor.id,
        assigned_engineer=engineer.id,
        requested_span=pg_range(start, end),
        requested_ranges=[[start, end]],
        description=description,
        submitted_at=submitted,
        scheduled_for=submitted + timedelta(hours=8),
        inspected_at=submitted + timedelta(hours=20),
        decided_at=decided,
        version=3,
    )
    db.add(rfi)
    db.flush()
    db.add(
        RFISegment(
            rfi_id=rfi.id,
            package_id=package.id,
            layer_id=layer.id,
            span=pg_range(start, end),
            state="APPROVED",
            approved_at=decided,
        )
    )
    db.add(
        RFIDecision(
            rfi_id=rfi.id,
            decided_by=engineer.id,
            decision="approve",
            reason="Seeded inspection record",
            approved_ranges=[[start, end]],
            decided_at=decided,
        )
    )
    write_audit(
        db,
        actor_id=engineer.id,
        entity="rfi",
        entity_id=rfi.id,
        action="APPROVE",
        new_value={"number": rfi.number, "status": "APPROVED", "span": [start, end]},
    )
    return rfi


def _open_rfi(
    db,
    *,
    package: Package,
    layer: Layer,
    seq: int,
    start: int,
    end: int,
    contractor: User,
    engineer: User,
    submitted_days_ago: float,
    description: str,
) -> RFI:
    submitted = _at(submitted_days_ago)
    number = f"{package.code}/{layer.code}/{seq:04d}"
    rfi = RFI(
        package_id=package.id,
        layer_id=layer.id,
        seq_no=seq,
        revision=0,
        number=number,
        status="SUBMITTED",
        raised_by=contractor.id,
        assigned_engineer=engineer.id,
        requested_span=pg_range(start, end),
        requested_ranges=[[start, end]],
        description=description,
        submitted_at=submitted,
        version=1,
    )
    db.add(rfi)
    db.flush()
    db.add(
        RFISegment(
            rfi_id=rfi.id,
            package_id=package.id,
            layer_id=layer.id,
            span=pg_range(start, end),
            state="OPEN",
        )
    )
    write_audit(
        db,
        actor_id=contractor.id,
        entity="rfi",
        entity_id=rfi.id,
        action="SUBMIT",
        new_value={"number": rfi.number, "status": "SUBMITTED", "span": [start, end]},
    )
    return rfi


def _rejected_rfi(
    db,
    *,
    package: Package,
    layer: Layer,
    seq: int,
    start: int,
    end: int,
    contractor: User,
    engineer: User,
    rejected_days_ago: float,
    description: str,
) -> RFI:
    submitted = _at(rejected_days_ago + 2)
    decided = _at(rejected_days_ago)
    number = f"{package.code}/{layer.code}/{seq:04d}"
    rfi = RFI(
        package_id=package.id,
        layer_id=layer.id,
        seq_no=seq,
        revision=0,
        number=number,
        status="REJECTED",
        raised_by=contractor.id,
        assigned_engineer=engineer.id,
        requested_span=pg_range(start, end),
        requested_ranges=[[start, end]],
        description=description,
        submitted_at=submitted,
        scheduled_for=submitted + timedelta(hours=8),
        inspected_at=submitted + timedelta(hours=20),
        decided_at=decided,
        version=3,
    )
    db.add(rfi)
    db.flush()
    db.add(
        RFISegment(
            rfi_id=rfi.id,
            package_id=package.id,
            layer_id=layer.id,
            span=pg_range(start, end),
            state="REJECTED",
            rejected_at=decided,
        )
    )
    db.add(
        RFIDecision(
            rfi_id=rfi.id,
            decided_by=engineer.id,
            decision="reject",
            reason="Seeded failed inspection",
            approved_ranges=[],
            decided_at=decided,
        )
    )
    write_audit(
        db,
        actor_id=engineer.id,
        entity="rfi",
        entity_id=rfi.id,
        action="REJECT",
        new_value={"number": rfi.number, "status": "REJECTED", "span": [start, end]},
    )
    return rfi


def seed() -> None:
    db = SessionLocal()
    try:
        if db.scalar(select(Package).where(Package.code == "PKG1")):
            print("Seed data already present; skipping.")
            return

        pkg1 = Package(code="PKG1", name="NH-48 Package 1", start_m=0, end_m=20000)
        pkg2 = Package(code="PKG2", name="NH-48 Package 2", start_m=0, end_m=18000)
        db.add_all([pkg1, pkg2])
        db.flush()

        layers = {}
        for code, name, order_no in [
            ("EMB", "Embankment", 1),
            ("SG", "Subgrade", 2),
            ("GSB", "Granular Sub-Base", 3),
            ("WMM", "Wet Mix Macadam", 4),
            ("DBM", "Dense Bituminous Macadam", 5),
            ("BC", "Bituminous Concrete", 6),
        ]:
            layer = Layer(code=code, name=name, order_no=order_no)
            db.add(layer)
            layers[code] = layer
        db.flush()

        users = [
            User(name="Asha Rao", email="admin@roadline.dev", password_hash=hash_password("Admin123!"), role="admin"),
            User(name="Meera Shah", email="pm@roadline.dev", password_hash=hash_password("Pm123456!"), role="pm"),
            User(
                name="Ravi Iyer",
                email="engineer@roadline.dev",
                password_hash=hash_password("Engineer123!"),
                role="engineer",
                package_id=pkg1.id,
            ),
            User(
                name="Neha Kulkarni",
                email="engineer2@roadline.dev",
                password_hash=hash_password("Engineer123!"),
                role="engineer",
                package_id=pkg2.id,
            ),
            User(
                name="Vikram Singh",
                email="contractor@roadline.dev",
                password_hash=hash_password("Contractor123!"),
                role="contractor",
                package_id=pkg1.id,
                contractor_id=101,
            ),
            User(
                name="Sanjay Patil",
                email="contractor2@roadline.dev",
                password_hash=hash_password("Contractor123!"),
                role="contractor",
                package_id=pkg2.id,
                contractor_id=202,
            ),
        ]
        db.add_all(users)
        db.flush()
        admin, pm, engineer1, engineer2, contractor1, contractor2 = users

        _approved_rfi(
            db,
            package=pkg1,
            layer=layers["EMB"],
            seq=1,
            start=0,
            end=12000,
            contractor=contractor1,
            engineer=engineer1,
            approved_days_ago=70,
            description="Embankment in 300 mm layers, 0 to 12 km.",
        )
        _approved_rfi(
            db,
            package=pkg1,
            layer=layers["SG"],
            seq=1,
            start=0,
            end=12000,
            contractor=contractor1,
            engineer=engineer1,
            approved_days_ago=60,
            description="Subgrade preparation and proof rolling, 0 to 12 km.",
        )
        # Panel scenario: two approved GSB stretches with a deliberate gap.
        _approved_rfi(
            db,
            package=pkg1,
            layer=layers["GSB"],
            seq=1,
            start=10000,
            end=10500,
            contractor=contractor1,
            engineer=engineer1,
            approved_days_ago=35,
            description="GSB 150 mm compacted, chainage 10+000 to 10+500.",
        )
        _approved_rfi(
            db,
            package=pkg1,
            layer=layers["GSB"],
            seq=2,
            start=10700,
            end=11000,
            contractor=contractor1,
            engineer=engineer1,
            approved_days_ago=34,
            description="GSB 150 mm compacted, chainage 10+700 to 11+000.",
        )
        # Rejection hotspots and a chainage that shows every cross-section status.
        _open_rfi(
            db,
            package=pkg1,
            layer=layers["GSB"],
            seq=3,
            start=11000,
            end=11500,
            contractor=contractor1,
            engineer=engineer1,
            submitted_days_ago=2.0,
            description="GSB resubmission after the joint was reworked.",
        )
        _rejected_rfi(
            db,
            package=pkg1,
            layer=layers["GSB"],
            seq=4,
            start=11300,
            end=11600,
            contractor=contractor1,
            engineer=engineer1,
            rejected_days_ago=1.2,
            description="GSB density failed at 11+300 to 11+600.",
        )
        _rejected_rfi(
            db,
            package=pkg1,
            layer=layers["GSB"],
            seq=5,
            start=11350,
            end=11650,
            contractor=contractor1,
            engineer=engineer1,
            rejected_days_ago=0.9,
            description="GSB level failed on the overlapping trial stretch.",
        )
        _rejected_rfi(
            db,
            package=pkg1,
            layer=layers["GSB"],
            seq=6,
            start=11500,
            end=11800,
            contractor=contractor1,
            engineer=engineer1,
            rejected_days_ago=0.6,
            description="GSB compaction failed at 11+500 to 11+800.",
        )
        _rejected_rfi(
            db,
            package=pkg1,
            layer=layers["WMM"],
            seq=1,
            start=11000,
            end=11500,
            contractor=contractor1,
            engineer=engineer1,
            rejected_days_ago=1.0,
            description="WMM trial rejected; GSB below was later resubmitted.",
        )

        # Package 2 has an overdue RFI waiting for inspection.
        _approved_rfi(
            db,
            package=pkg2,
            layer=layers["EMB"],
            seq=1,
            start=0,
            end=5000,
            contractor=contractor2,
            engineer=engineer2,
            approved_days_ago=40,
            description="Embankment package 2.",
        )
        _approved_rfi(
            db,
            package=pkg2,
            layer=layers["SG"],
            seq=1,
            start=0,
            end=5000,
            contractor=contractor2,
            engineer=engineer2,
            approved_days_ago=35,
            description="Subgrade package 2.",
        )
        _approved_rfi(
            db,
            package=pkg2,
            layer=layers["GSB"],
            seq=1,
            start=0,
            end=5000,
            contractor=contractor2,
            engineer=engineer2,
            approved_days_ago=30,
            description="GSB package 2.",
        )
        submitted = _at(3.2)
        overdue = RFI(
            package_id=pkg2.id,
            layer_id=layers["WMM"].id,
            seq_no=1,
            revision=0,
            number="PKG2/WMM/0001",
            status="SUBMITTED",
            raised_by=contractor2.id,
            assigned_engineer=engineer2.id,
            requested_span=pg_range(2000, 2500),
            requested_ranges=[[2000, 2500]],
            description="WMM trial stretch; inspection is overdue.",
            submitted_at=submitted,
            version=1,
        )
        db.add(overdue)
        db.flush()
        db.add(
            RFISegment(
                rfi_id=overdue.id,
                package_id=pkg2.id,
                layer_id=layers["WMM"].id,
                span=pg_range(2000, 2500),
                state="OPEN",
            )
        )
        write_audit(
            db,
            actor_id=contractor2.id,
            entity="rfi",
            entity_id=overdue.id,
            action="SUBMIT",
            new_value={"number": overdue.number, "status": "SUBMITTED", "span": [2000, 2500]},
        )

        today = datetime.now(timezone.utc).date()
        month = today.replace(day=1)
        months = []
        for offset in range(-2, 4):
            year = month.year
            month_no = month.month + offset
            while month_no < 1:
                month_no += 12
                year -= 1
            while month_no > 12:
                month_no -= 12
                year += 1
            months.append(today.replace(year=year, month=month_no, day=1))
        plans = {
            "EMB": [0.9, 0.8, 0.7, 0.6, 0.5, 0.4],
            "SG": [0.8, 0.8, 0.7, 0.6, 0.5, 0.4],
            "GSB": [0.5, 0.5, 0.5, 0.4, 0.4, 0.3],
            "WMM": [0.3, 0.4, 0.4, 0.4, 0.3, 0.3],
            "DBM": [0.2, 0.3, 0.3, 0.3, 0.3, 0.2],
            "BC": [0.2, 0.2, 0.2, 0.2, 0.2, 0.2],
        }
        for layer_code, values in plans.items():
            for month_date, amount in zip(months, values, strict=False):
                db.add(
                    Plan(
                        package_id=pkg1.id,
                        layer_id=layers[layer_code].id,
                        month=month_date,
                        planned_km=Decimal(str(amount)),
                    )
                )

        write_audit(
            db,
            actor_id=admin.id,
            entity="seed",
            entity_id="PKG1/PKG2",
            action="LOAD",
            new_value={"packages": ["PKG1", "PKG2"], "layers": len(layers), "users": len(users)},
        )
        db.commit()
        print("Seeded PKG1, PKG2, six layers, demo users and six months of plan data.")
    finally:
        db.close()


if __name__ == "__main__":
    seed()
