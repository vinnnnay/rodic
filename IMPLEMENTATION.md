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
| Strip view | `progress_service.strip_for_package`, rendered in `web/app/(app)/strip/page.tsx` |
| Rejection heatmap | `api/app/services/visual_service.py::heatmap_for_package`, `GET /packages/{id}/heatmap` |
| Layer cross-section | `visual_service.py::cross_section_for_package`, `GET /packages/{id}/cross-section` |
| Mini-map brush | `web/lib/minimap.ts`, `MiniMap` in `web/app/(app)/strip/page.tsx` |
| Stretch explainer | `api/app/services/explain_service.py`, panel in the strip page |
| Eligible stretches | `explain_service.eligible_stretches`, `web/app/(app)/eligible/page.tsx` |
| Planned vs actual | `api/app/services/dashboard_service.py`, `web/app/(app)/dashboard/page.tsx` |
| Stuck report | `dashboard_service.stuck_report`, `web/app/(app)/stuck/page.tsx` |
| Audit hash chain | `api/app/services/audit.py`, triggers in the migration, `web/app/(app)/audit/page.tsx` |
| Seed demo | `api/seed/seed.py` |
| Backend tests | `api/tests/unit`, `api/tests/integration` |
| Frontend checks | `npm run typecheck`, `npm test`, `npm run build` |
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

For each layer, the strip returns the base package range partitioned into state ranges, including `NOT_STARTED` gaps. An `as_on` date travels through the same filter, so scrubbing back before an approval makes the interval disappear. Each merged range also carries a `since` timestamp (submitted, approved, rejected or revoked) so the cross-section can display it without re-deriving state.

### Rejection heatmap

`heatmap_for_package` keeps bucketing and overlap counting in PostgreSQL:

```sql
WITH buckets AS (
  SELECT gs AS from_m, LEAST(gs + :bucket_m, :end_m) AS to_m
  FROM generate_series(:start_m, :end_m - 1, :bucket_m) AS gs
)
...
JOIN rfi_segments s
  ON s.package_id = :package_id
 AND s.state = 'REJECTED'
 AND s.rejected_at <= :as_on
 AND s.span && int4range(b.from_m, b.to_m, '[)')
```

The query cross-joins the ordered layer catalogue and left-joins the counts, so zero cells are returned too. `bucket_m` is restricted to 50, 100, 250 or 500; anything else is `422 INVALID_BUCKET`. The optional `layer` filter accepts a code or id, and `as_on` defaults to the current instant. `max_rejections` is the maximum bucket count for client-side scaling.

### Layer cross-section

`cross_section_for_package` calls `strip_for_package` once, then finds the range covering the point with the half-open test `start_m <= point < end_m`. This reuses the strip's state priority and `as_on` handling instead of duplicating it. Strip states map to cross-section labels as follows:

| Strip state | Cross-section status |
| --- | --- |
| `APPROVED` | `APPROVED` (or `AT_RISK` when the segment is flagged) |
| `OPEN` | `UNDER_INSPECTION` |
| `REJECTED` | `REJECTED` |
| `REVOKED` | `AT_RISK` |
| `NOT_STARTED` | `NOT_STARTED` |

Entries are returned in ascending `order_no` (Embankment first, BC last). A not-started layer whose immediately lower layer is not `APPROVED`/`AT_RISK` gets `blocked_reason = "<LOWER> not approved here"`. The root response carries `chainage` in metres and `chainage_label` in road format. A point equal to a segment's upper bound is deliberately not covered.

### Mini-map

The mini-map is a frontend-only view of the same strip response. `web/lib/minimap.ts` holds the pure pixel maths:

- `windowFromPixels(fromPx, toPx, trackWidth, bounds)` converts a drag rectangle to chainage and clamps to the package.
- `normalizeWindow` enforces the 500 m minimum window and shifts it back inside the bounds.
- `panWindow` and `resizeWindow` implement the brush interactions, also clamped and limited.
- `formatChainage` / `parseChainageInput` convert between `10+600` and `10600`.

The strip page owns one `view: {start_m, end_m}` state. The mini-map updates it, the main SVG maps chainage through it, and the heatmap only draws buckets intersecting it. Clicking the strip maps the click through the same window to the cross-section point; typing a chainage outside the window recentres a 2 km window around it.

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
- `integration/test_visuals.py`:
  - heatmap fixture with two overlapping BC rejections produces `1, 1, 2, 1` counts for the 100 m buckets covering `10+000–10+400`, `max_rejections == 2`, and zero counts when `as_on` predates both rejections,
  - a PKG2 contractor gets `403 FORBIDDEN` from the PKG1 heatmap,
  - cross-section at `10+600` with GSB approved, WMM open and DBM empty returns `APPROVED`, `UNDER_INSPECTION`, `NOT_STARTED` and the reason `WMM not approved here`,
  - chainage `10+650` (the WMM segment's upper bound) is not covered by the WMM segment and returns `NOT_STARTED`.

Result: **251 passed** against PostgreSQL 16 in Docker.

Frontend: `npm run typecheck` clean; `npm test` runs 6 mini-map maths tests (clamping, minimum window, pan, resize, chainage parsing); `npm run build` produces 13 routes (including `not-found`) in standalone mode.

Smoke test: compose stack healthy, login works, PKG1 progress is EMB 12.0 km, SG 12.0 km, GSB 0.8 km, WMM 0.0 km; audit chain intact; `/login` returns HTTP 200. The PKG1 heatmap peaks at 3 rejections per 100 m bucket on GSB around `11+500–11+600`; the `11+200` cross-section returns `APPROVED, APPROVED, UNDER_INSPECTION, REJECTED, NOT_STARTED, NOT_STARTED`; the browser mini-map resized to `0+000–12+016`, panned to `3+629–15+645`, and the heatmap tooltip read `2 rejections on GSB, 11+300 to 11+400`.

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
