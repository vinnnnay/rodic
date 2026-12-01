# Implementation notes

This document maps the implementation plan to the code that delivers it, records the decisions taken where the plan left room for interpretation, and lists how each behaviour is verified.

---

## 1. Delivery summary

| Plan area | Implementation |
| --- | --- |
| PostgreSQL 16 schema | `api/app/models.py`, migration `api/alembic/versions/0001_initial.py` |
| Integer-metre chainage and ranges | `api/app/domain/chainage.py`, `api/app/range_utils.py` |
| RFI state machine | `api/app/domain/state_machine.py` |
| Layer-order rule | `_assert_layer_rule` in `api/app/services/rfi_service.py` |
| Partial approval and revisions | `decide_rfi` and `_next_revision` in `rfi_service.py` |
| Overlap safety | GiST `ExcludeConstraint` (`no_overlap_active`) + advisory locks + `FOR UPDATE` |
| As-on progress | `api/app/services/progress_service.py` |
| Strip view | `progress_service.build_strip`, rendered in `web/app/(app)/strip/page.tsx` |
| Stretch explainer | `api/app/services/explain_service.py`, panel in the strip page |
| Eligible stretches | `explain_service.eligible_stretches`, `web/app/(app)/eligible/page.tsx` |
| Planned vs actual | `api/app/services/dashboard_service.py`, `web/app/(app)/dashboard/page.tsx` |
| Stuck report | `dashboard_service.stuck_report`, `web/app/(app)/stuck/page.tsx` |
| Audit hash chain | `api/app/services/audit.py`, triggers in the migration, `web/app/(app)/audit/page.tsx` |
| Seed demo | `api/seed/seed.py` |
| Backend tests | `api/tests/unit`, `api/tests/integration` |
| Frontend checks | `npm run typecheck`, `npm run build` |
| CI | `.github/workflows/ci.yml` |
| Docs | `README.md`, `docs/architecture.md`, `docs/erd.md` |

---

## 2. Domain model decisions

### Chainage

- Stored as `INTEGER` metres. Input accepts `12+300` or `12300`; output always uses `12+300`.
- All ranges are half-open `[start, end)`. Adjacent intervals (`0–500`, `500–1000`) normalize to `0–1000` and do not overlap.
- PostgreSQL `int4range` is created with `'[)'` bounds through `range_utils.pg_range`.
- Range helpers (`normalize`, `subtract`, `intersect`, `overlaps`, `is_subset`, `total_length`) are pure and covered by Hypothesis properties.

### Layers

- Layers are global (`layers.package_id` is nullable) with a unique `order_no`. The physical order is `EMB=1 … BC=6`.
- The rule is exactly `order_no - 1`, not "any lower layer". This is what makes a missing layer produce a precise error.
- Both submit and approve/partial run `_assert_layer_rule`; a later revocation is what can invalidate an upper layer, which is surfaced through the `at_risk` flag rather than by rewriting history.

### RFIs and revisions

- `number` is unique and formatted `PKG1/GSB/0001`; revisions append `/R1`, `/R2`.
- `requested_span` is the envelope of the request. `requested_ranges` is a JSONB list because after a partial approval the rejected remainder can be disjoint.
- `parent_rfi_id` links a revision to its parent.
- Status values: `DRAFT`, `SUBMITTED`, `SCHEDULED`, `INSPECTED`, `APPROVED`, `REJECTED`, `PARTLY_APPROVED`.

### Segments as the ledger

- Each submitted range becomes an `OPEN` segment.
- `APPROVED` adds to progress.
- `REJECTED` stays visible in the strip and triggers a revision.
- `REVOKED` remains in the ledger with a timestamp so historical `as_on` views are correct.
- `at_risk` is set on an upper-layer approved segment when a lower-layer approval underneath it is revoked.

---

## 3. Workflow behaviour

Transition table (state, action → target, allowed roles):

| State | Action | Target | Roles |
| --- | --- | --- | --- |
| DRAFT | SUBMIT | SUBMITTED | contractor |
| DRAFT | EDIT | DRAFT | contractor |
| SUBMITTED | SCHEDULE | SCHEDULED | engineer |
| SCHEDULED | INSPECT | INSPECTED | engineer |
| INSPECTED | APPROVE | APPROVED | engineer |
| INSPECTED | REJECT | REJECTED | engineer |
| INSPECTED | PARTIAL | PARTLY_APPROVED | engineer |
| REJECTED | RESUBMIT | DRAFT | contractor |
| PARTLY_APPROVED | RESUBMIT | DRAFT | contractor |

Implementation details:

- Invalid action for the state → `409 INVALID_TRANSITION` naming the state and allowed actions.
- Valid action by the wrong role → `403 FORBIDDEN` naming the allowed roles.
- `expected_version` is optional but the UI always sends it. A stale value → `409 VERSION_CONFLICT` with expected/current versions.
- Row locking uses `SELECT … FOR UPDATE` with `populate_existing=True` so a waiting transaction re-reads the winner's committed version instead of a stale identity-map object. This is what makes the concurrency test deterministic.

### Submit

1. Scope check (`user.package_id`).
2. Layer advisory lock.
3. Lock the RFI row and check version.
4. State transition check.
5. Validate each requested range inside the package.
6. Layer rule: subtract approved lower-layer ranges from the request; any remainder is reported by chainage.
7. Overlap check against other active segments on the same package/layer.
8. Create `OPEN` segments, bump version, write audit, commit.

Typical error for the panel scenario:

```json
{
  "code": "LAYER_NOT_APPROVED",
  "message": "GSB not approved on 10+500 to 10+700",
  "details": { "missing": [[10500, 10700]] }
}
```

### Decision

- `approve`: all open segments become `APPROVED`.
- `reject`: all open segments become `REJECTED`; rejected ranges create a revision.
- `partial`: approved ranges must be a subset of the open ranges; open segments are deleted and recreated as `APPROVED`/`REJECTED` pieces; the rejected remainder creates a revision.
- The parent becomes `PARTLY_APPROVED`/`REJECTED`, a decision row records the reason and approved ranges, and the audit row records both sides.

### Revocation (optional variant)

`POST /segments/{id}/revoke` marks an approved segment `REVOKED`, appends a decision, writes audit, and sets `at_risk=true` on approved segments in the directly dependent upper layer that overlap the revoked stretch. This is implemented even though no specific variant was assigned; it exercises the same invariants without deleting history.

---

## 4. Concurrency and integrity

Three independent mechanisms:

1. **Transaction advisory lock** per package+layer on submit, and a fixed lock for the audit chain. Writers for the same layer serialize.
2. **`SELECT … FOR UPDATE`** on the RFI row before any decision, so two engineers racing on one RFI cannot both act; the loser gets `VERSION_CONFLICT`.
3. **GiST exclusion constraint**:

```sql
EXCLUDE USING gist (package_id WITH =, layer_id WITH =, span WITH &&)
WHERE (state IN ('OPEN','APPROVED'))
```

The API check produces a friendly `409 OVERLAP`; the database constraint is the backstop and is tested with a direct SQL insert.

The audit chain uses `pg_advisory_xact_lock` and hashes `prev_hash || canonical_json(payload)` with SHA-256, so concurrent writers cannot fork the chain.

---

## 5. Read models

### Progress

`approved_ranges_at(db, package_id, layer_id, at)` selects non-revoked approved segments whose `approved_at <= at` (and, if revoked, ignores those revoked before `at`). Progress is the normalized union length in km. No submitted/scheduled/inspected RFI can affect it.

### Strip

For each layer, the strip returns the base package range partitioned into state ranges, including `NOT_STARTED` gaps. An `as_on` date travels through the same filter, so scrubbing back before an approval makes the interval disappear.

### Explainer

`explain_stretch` partitions the requested range at:

- the range ends,
- every lower-layer approved boundary,
- every current segment boundary.

For each sub-range it returns the highest-priority reason: done, at risk, awaiting inspection, rejected/needs resubmit, ready but not requested, or lower layer not approved. Adjacent sub-ranges with the same reason are merged.

### Eligible

`eligible = approved(lower) − (OPEN ∪ APPROVED)(this layer)` for an ordered layer, or the whole package for the bottom layer. This is exactly the set the submit endpoint will accept (absent a concurrent writer, which the advisory lock handles).

### Dashboard

- Plan rows are monthly km; cumulative planned is interpolated linearly inside each month.
- Actual cumulative uses the approved-segment ledger per day.
- `days_behind` is today minus the first date the plan reached today's actual quantity.
- Plan upload is two-phase: `dry_run=true` validates and previews, then a second request saves; any validation error aborts the whole upload.

### Stuck report

- Layer hand-off: approved lower-layer intervals older than `STUCK_LAYER_DAYS` (default 30) with no active upper-layer RFI overlapping them.
- Inspection ageing: RFIs in `SUBMITTED`/`SCHEDULED` older than `SLOW_RFI_HOURS` (default 48).

---

## 6. Security and scoping

- Passwords are hashed with Argon2 through `pwdlib`.
- Access and refresh JWTs are signed HS256; the frontend stores the pair and refreshes on expiry.
- `require_roles` guards admin/PM endpoints.
- Contractors and engineers are restricted to their `package_id` on list, detail, create, edit, submit, decision and plan upload.
- A cross-package detail request returns `403 FORBIDDEN`; lists are filtered rather than rejected.
- Audit reads and plan uploads are PM/admin; administration is admin-only.

---

## 7. Verification

Backend (`api/tests`):

- `unit/test_chainage.py`: parsing/formatting, gaps, normalization, overlap, subset, subtraction, two Hypothesis properties (`normalize` idempotence/length bound, subtraction partitioning).
- `unit/test_state_machine.py`: explicit transitions plus the full state × action × role matrix; human-readable errors.
- `integration/test_workflow.py`:
  - panel scenario end-to-end (refused submit names the gap; partial approval yields 0.3 km and revision R1),
  - API overlap refusal plus direct database constraint violation,
  - two simultaneous approvals: one 200, one conflict,
  - audit verify, trigger rejection of UPDATE/DELETE, tamper detection after disabling triggers,
  - contractor package scoping,
  - eligible intervals exclude the gap,
  - explainer returns `BELOW_NOT_APPROVED` exactly on `10+500–10+700`,
  - `as_on=today` equals live; historical strip shows zero GSB 40 days ago.

Result: **248 passed** against PostgreSQL 16 in Docker.

Frontend: `npm run typecheck` clean, `npm run build` produces 13 routes (including `not-found`) in standalone mode.

Smoke test: compose stack healthy, login works, PKG1 progress is EMB 12.0 km, SG 12.0 km, GSB 0.8 km, WMM 0.0 km; audit chain intact; `/login` returns HTTP 200.

---

## 8. Assumptions and deliberate choices

- "Layer below" means exactly `order_no - 1`; layers are a global ordered catalogue.
- Chainage is integer metres; no chainage-to-station rounding is applied to lengths.
- Partial approval is restricted to a single subset of the current open ranges; multiple disjoint approvals are supported because ranges are normalized.
- The revision is created for the union of all rejected ranges, not one revision per gap.
- Revocation is additive: the segment stays in history with `REVOKED` and `revoked_at`, and dependants are flagged rather than silently unapproved.
- Plans are stored per package/layer/month; uploading the same key updates the value.
- The seed is idempotent and skips if `PKG1` exists. Reseeding requires dropping the volume.
- `Idempotency-Key` is supported on submit and decision but optional; the primary safety net is optimistic versioning plus row locks.
- The demo frontend uses client-side token storage for simplicity; a production deployment should move to httpOnly cookies and CSRF protection.
