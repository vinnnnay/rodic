# Architecture

The system is a small, deliberately explicit three-tier application:

```text
Next.js 15 App Router (web)
        │  JSON over HTTPS, JWT bearer
        ▼
FastAPI 0.115 + SQLAlchemy 2.0 (api)
        │  psycopg 3
        ▼
PostgreSQL 16 (db)
```

The important design property is not the tier split; it is that **the database and the domain module agree on the same interval algebra**, and every progress number can be reconstructed from the segment ledger.

---

## 1. Component view

```mermaid
flowchart LR
  Browser[Next.js UI]
  API[FastAPI routes]
  SVC[Domain services]
  DB[(PostgreSQL 16)]
  AUD[audit_log]

  Browser -->|JWT| API
  API --> SVC
  SVC --> DB
  SVC --> AUD
  DB --- AUD
```

- `app/routes/*` handles HTTP, auth dependencies, status codes and idempotency.
- `app/services/*` owns transactions and workflow rules.
- `app/domain/*` is pure Python with no database imports, which is what makes the property tests fast and meaningful.
- `app/models.py` owns constraints, ranges and relationships.

---

## 2. The interval model

- Chainage is an `INTEGER` number of metres.
- Every interval is half-open: `[start, end)`.
- A package has `start_m` and `end_m`.
- `rfi_segments.span` is `INT4RANGE` created with `'[)'`.

Consequences:

- `10+000–10+500` and `10+500–10+700` are adjacent, not overlapping.
- Length is always `end - start`; no rounding drift.
- PostgreSQL GiST can index `&&` (overlap) directly.

`app/domain/chainage.py` provides `normalize`, `subtract`, `intersect`, `overlaps`, `is_subset` and `total_length`. The same operations are used for submission validation, eligibility, progress and the explainer, so the UI cannot disagree with the write path.

---

## 3. Write path: submit

```mermaid
sequenceDiagram
  participant C as Contractor
  participant A as API
  participant L as Layer lock
  participant R as RFI row
  participant P as Postgres

  C->>A: POST /rfis/{id}/submit {expected_version}
  A->>L: pg_advisory_xact_lock(package, layer)
  A->>R: SELECT ... FOR UPDATE (populate_existing)
  A->>A: version + transition + package scope
  A->>P: lower-layer approved ranges
  A->>A: subtract -> missing chainages
  A->>P: active segment overlap query
  A->>P: INSERT OPEN segments, UPDATE version
  A->>P: INSERT audit row (hash chain)
  A->>P: COMMIT
  A-->>C: 200 RFI with segments
```

Failure modes:

| Condition | Status | Code |
| --- | --- | --- |
| Stale version | 409 | `VERSION_CONFLICT` |
| Illegal state/action | 409 | `INVALID_TRANSITION` |
| Wrong role | 403 | `FORBIDDEN` |
| Range outside package | 422 | `OUT_OF_BOUNDS` |
| Lower layer incomplete | 409 | `LAYER_NOT_APPROVED` |
| Active overlap | 409 | `OVERLAP` |
| Database exclusion violation | 409 | `OVERLAP` |

The advisory lock is transaction-scoped, so it is released automatically on commit or rollback. It removes the check-then-insert race that a plain overlap `SELECT` would leave open.

---

## 4. Write path: decision

```mermaid
sequenceDiagram
  participant E as Engineer
  participant A as API
  participant R as RFI row
  participant P as Postgres

  E->>A: POST /rfis/{id}/decision
  A->>R: SELECT ... FOR UPDATE
  A->>A: version + role + state
  alt approve
    A->>P: OPEN -> APPROVED
  else reject
    A->>P: OPEN -> REJECTED
  else partial
    A->>P: DELETE open, INSERT approved + rejected pieces
  end
  A->>P: INSERT decision row
  A->>P: INSERT revision for rejected remainder
  A->>P: UPDATE parent status/version
  A->>P: INSERT audit row
  A->>P: COMMIT
```

Partial approval algorithm:

1. Normalize the requested approved ranges.
2. Reject them unless they are a subset of the RFI's open ranges.
3. `rejected = open − approved`.
4. Delete the open segments and recreate approved and rejected pieces.
5. Set parent status `PARTLY_APPROVED`.
6. Create one child revision with `requested_ranges = rejected`.

This keeps the invariant that, at any moment, the union of the segments belonging to an RFI equals its currently requested ranges in a state appropriate to its status.

### Concurrency

`SELECT … FOR UPDATE` alone is not sufficient if the ORM identity map still holds the pre-lock object. The lock query uses `populate_existing=True` and eager-loads segments/decisions/revisions, so the transaction that waited on the lock observes the winner's committed version and returns `VERSION_CONFLICT` (or `NO_OPEN_SEGMENT`, if the winner already consumed the segment, depending on the interleaving). The test asserts exactly one 200 and one 409.

---

## 5. Database constraints

```sql
-- segment ranges must be non-empty
CHECK (lower(span) < upper(span))

-- no two active segments on the same package+layer may overlap
ALTER TABLE rfi_segments
  ADD CONSTRAINT no_overlap_active
  EXCLUDE USING gist (package_id WITH =, layer_id WITH =, span WITH &&)
  WHERE (state IN ('OPEN','APPROVED'));

-- append-only audit
CREATE TRIGGER audit_log_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_audit_mutation();

CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_mutation();
```

`btree_gist` is required for the equality columns and is created by the migration.

---

## 6. Read path: as-on semantics

All historical reads take an optional `as_on` date.

```text
approved_at <= as_on
AND (revoked_at IS NULL OR revoked_at > as_on)
```

This is applied to segments, not snapshots. Therefore:

- Live and `as_on=today` return identical layers.
- A date before a segment's approval excludes it.
- A date after revocation excludes it from then on.
- No write is required to "open" a historical view.

Progress, strip and the explainer share `approved_ranges_at`, so they cannot drift from each other.

---

## 7. Audit chain

Each `audit_log` row has:

- canonical payload: `at`, `actor_id`, `entity`, `entity_id`, `action`, `old_value`, `new_value`;
- `prev_hash`: previous row's hash (or null for genesis);
- `hash = sha256(prev_hash + canonical_json(payload))`.

`write_audit` takes a transaction advisory lock before reading the head hash, so concurrent transactions append linearly. `verify_chain` walks rows in id order and reports the first row where either the recomputed hash or the previous-hash link fails.

Triggers prevent `UPDATE`, `DELETE` and `TRUNCATE` in normal operation. The integration test additionally disables triggers as a superuser to prove that tampering is *detected*, not merely prevented.

---

## 8. Authorization model

| Role | Scope | Main capabilities |
| --- | --- | --- |
| contractor | own package | create/edit/submit/resubmit, read package views |
| engineer | own package | schedule/inspect/decide, read package views, revoke |
| pm | all packages | read everything, upload plans, read audit |
| admin | all packages | admin CRUD, audit, plan upload, revoke |

Scoping is checked in services, not only in route dependencies, so a service called from another route cannot bypass it. JWTs carry `sub` (user id) and `role`; the user row is re-read on every request so deactivation takes effect immediately.

---

## 9. Frontend structure

```text
app/login                    public login with demo persona buttons
app/(app)/layout.tsx         auth guard + shell
app/(app)/page.tsx           overview
app/(app)/rfis               list, create, detail/workflow
app/(app)/inbox              engineer inspection queue (oldest first)
app/(app)/eligible           contractor ready-to-request intervals
app/(app)/strip              SVG strip + time machine + explainer
app/(app)/dashboard          plan vs actual + plan upload
app/(app)/stuck              stuck stretches + slow inspections
app/(app)/audit              audit list + chain verification
app/(app)/admin              users/packages/layers
```

- `lib/api.ts` is the single typed HTTP client; it attaches the access token, retries once after a refresh on 401, and normalizes `ApiError`.
- `components/ui.tsx` contains the shared primitives (`Card`, `PageHeader`, `StatCard`, `StatusBadge`, `Chainage`, `Skeleton`, `EmptyState`).
- The strip is a plain SVG with a fixed viewBox; zoom changes its CSS width, and PNG export serializes the live SVG to canvas.
- The time machine is local state + `as_on` requests, with a play timer and event ticks.

---

## 10. Failure injection and testing

The integration suite runs against a real PostgreSQL 16 container, not SQLite, because the guarantees being tested are PostgreSQL-specific:

- `int4range` and GiST exclusion,
- advisory locks,
- `FOR UPDATE` blocking,
- triggers,
- `WITH (FORCE)` database reset.

Tests use FastAPI `TestClient` for synchronous flows and `httpx.ASGITransport` with `asyncio.gather` for the concurrent approval race.
