# RFI Workflow — approved work is the only progress

A full-stack reference implementation of a highway RFI (Request For Inspection) workflow. Contractors raise an RFI for a chainage × layer stretch, engineers inspect and approve/reject/partially approve it, and **only approved segments count as progress**. Every write is hash-chained into an append-only audit log.

The application is built around one invariant:

> An RFI cannot be submitted unless the layer physically below it is already approved on the same stretch, and two active RFIs cannot overlap on the same layer.

Everything else — the strip view, the time machine, planned-vs-actual curves, stuck-stretch reports and the explanation panel — is derived from that segment ledger.

---

## Quick start

Requirements: Docker Desktop with Compose v2. Nothing else.

```bash
git clone <repo-url> rfi-workflow
cd rfi-workflow
docker compose up --build
```

The stack starts, applies Alembic migrations, seeds the demo data and serves:

| Service | URL |
| --- | --- |
| Web app | http://localhost:3000 |
| API | http://localhost:8000 |
| OpenAPI docs | http://localhost:8000/docs |
| PostgreSQL | `localhost:5432` (`rfi` / `rfi`, database `rfi`) |

The seed container exits after loading data; that is expected. To start over from a clean database:

```bash
docker compose down -v
docker compose up --build
```

### Demo accounts

| Role | Email | Password | Scope |
| --- | --- | --- | --- |
| Admin | `admin@roadline.dev` | `Admin123!` | All packages |
| PM | `pm@roadline.dev` | `Pm123456!` | All packages |
| Engineer | `engineer@roadline.dev` | `Engineer123!` | PKG1 |
| Contractor | `contractor@roadline.dev` | `Contractor123!` | PKG1 |
| Engineer | `engineer2@roadline.dev` | `Engineer123!` | PKG2 |
| Contractor | `contractor2@roadline.dev` | `Contractor123!` | PKG2 |

The login page has one-click buttons for the four main personas.

---

## What is seeded

- Two packages: `PKG1` (20 km) and `PKG2` (18 km).
- Six ordered layers: `EMB → SG → GSB → WMM → DBM → BC`.
- PKG1 has approved Embankment and Subgrade from `0+000` to `12+000`.
- GSB is approved at `10+000–10+500` and `10+700–11+000`, leaving a deliberate **200 m gap** at `10+500–10+700`.
- PKG1 also has a GSB resubmission at `11+000–11+500`, repeated rejected GSB trials around `11+300–11+800`, and a rejected WMM trial at `11+000–11+500`. This creates a heatmap hot spot peaking at **3 rejections per 100 m bucket** and makes `11+200` a chainage where the cross-section shows approved, under-inspection, rejected and not-started layers together.
- PKG2 has approved work up to GSB on `0+000–5+000`, plus an **overdue WMM inspection** submitted more than 48 hours ago.
- Six months of plan quantities per layer, used by the planned-vs-actual dashboard.

### Try the panel scenario

1. Sign in as **contractor@roadline.dev**.
2. Open **Ready to request**, choose layer **WMM**. The eligible intervals are exactly `10+000–10+500` and `10+700–11+000`; the gap is excluded.
3. Raise an RFI for `10+000–11+000` and submit it. The API refuses with `LAYER_NOT_APPROVED` and names `GSB not approved on 10+500 to 10+700`.
4. Raise `10+000–10+500`, submit it, then sign in as the engineer, schedule and inspect it.
5. Approve only `10+000–10+300`. The RFI becomes `PARTLY_APPROVED`, segments are split, and revision `…/R1` is created automatically for the rejected remainder.
6. The WMM progress is now exactly **0.3 km**. Open **Strip view** and scrub the time machine back before the approval to watch it disappear.
7. Open **Audit trail** and verify the SHA-256 chain.

---

## Feature map

| Area | What it does |
| --- | --- |
| RFI lifecycle | `DRAFT → SUBMITTED → SCHEDULED → INSPECTED → APPROVED / REJECTED / PARTLY_APPROVED`, with `RESUBMIT` back to `DRAFT`. |
| Layer rule | Submit and approval validate that the immediately lower layer is approved on the whole requested stretch. |
| No overlap | A PostgreSQL GiST exclusion constraint guarantees no two `OPEN`/`APPROVED` segments overlap on the same package + layer. Advisory locks serialize writers. |
| Partial approval | Approved and rejected pieces are materialised as separate segments; a revision RFI is created for the rejected remainder only. |
| Progress | As-on cumulative km per layer, computed only from `APPROVED` segments. |
| Strip view | Chainage × layer SVG renderer with state colours, at-risk hatching, zoom and PNG export. |
| Mini-map brush | A thin whole-package overview above the strip. One row per layer, plus a draggable/resizable window that pans or zooms the main strip. Mouse and touch use the same pointer handlers. |
| Rejection heatmap | Optional overlay that counts `REJECTED` segments per chainage bucket and layer in SQL, then colours cells from light to dark red. Off by default; the status colours are untouched when off. |
| Layer cross-section | Click the strip (or type `10+600`) to see all six layers at that exact chainage, bottom to top, with status, RFI number, timestamp and the lower-layer reason when the layer cannot start. |
| Time machine | Replays the road on any historical date by filtering approvals/revocations by timestamp. |
| Stretch explainer | Partitions a clicked range at every boundary and returns a reason per sub-range: lower layer missing, ready but not requested, awaiting inspection, rejected/resubmit, at risk, or done. |
| Eligible stretches | `approved(layer below) − (open + approved)(this layer)`, ready to prefill a new RFI. |
| Plan vs actual | Monthly plan upload with dry-run validation; cumulative curves and days-behind per layer. |
| Stuck report | Approved lower-layer work ageing > 30 days without an upper-layer RFI; inspections waiting > 48 hours. |
| Audit | Append-only table protected by triggers, hash-chained with a transaction advisory lock, verifiable via API and UI. |
| Revocation | Optional engineer/admin endpoint to revoke an approval; dependent upper-layer segments are flagged `at_risk`. |
| Idempotency | Optional `Idempotency-Key` header on submit and decision; replay-safe. |
| Scoping | Contractors and engineers only see their package; PM/admin see everything; role checks are enforced server-side. |

---

## Visual features

### 1. Rejection heatmap

`GET /packages/{id}/heatmap?layer=&bucket_m=100&as_on=` splits the package into buckets with PostgreSQL `generate_series` and tests `rfi_segments.span && int4range(bucket_start, bucket_end, '[)')`. It returns one row per bucket and layer plus `max_rejections` for scaling. Allowed bucket widths are 50, 100, 250 and 500 m. Only `REJECTED` segments with `rejected_at <= as_on` are counted, and the usual package scoping applies.

**Screenshot description:** the strip page with **Heatmap** enabled. The rows are washed light red where there are no rejections, and the GSB row around 11+300–11+800 turns through progressively darker red as overlapping failed trials stack up. A legend reads “Rejections per 100 m bucket” from 0 to the maximum. Hovering a cell shows a native tooltip such as “3 rejections on GSB, 11+500 to 11+600”; clicking it opens the existing stretch explainer for that bucket.

### 2. Layer cross-section

`GET /packages/{id}/cross-section?chainage=<metres>&as_on=` returns all six layers at one point, ordered bottom to top. Statuses are derived from the same `strip_for_package` function used by the strip view, then mapped to `APPROVED`, `UNDER_INSPECTION`, `REJECTED`, `NOT_STARTED` or `AT_RISK`. Each entry carries the RFI number, the state timestamp and a `blocked_reason` when the layer below is not approved at that point.

**Screenshot description:** the right-hand **Layer cross-section** card at chainage `11+200`. Six stacked rectangles run from Embankment at the bottom to Bituminous Concrete at the top: Embankment and Subgrade are green, GSB is amber under inspection, WMM is rose rejected, and DBM/BC are grey with “WMM not approved here” and “DBM not approved here”. Each rectangle shows the layer name, status and RFI number. The chainage input and **Inspect** button sit above the stack, and a dashed blue cursor marks the same point on the strip and mini-map.

### 3. Mini-map overview bar

The mini-map is frontend-only and uses the existing `GET /packages/{id}/strip` response. It draws one thin, unlabelled row per layer for the whole package and overlays a brush window. Dragging the window pans the main strip; dragging either edge zooms it. Pointer events provide mouse and touch support, the minimum window is 500 m, and the window is shared with the heatmap and cross-section selection.

**Screenshot description:** the thin **Mini-map** card above the strip. Six dense rows show approved green, amber open, rose rejected and grey not-started work across 0+000–20+000. A translucent dark window with bold edge handles encloses the visible part of the main strip, a blue dashed line marks the cross-section point, and the header reads “Viewing 0+000 to 20+000”. A **Reset view** button restores the full package.

---

## Architecture

```text
┌──────────────────────┐        ┌──────────────────────┐        ┌──────────────────────┐
│  Next.js 15 (App R.) │  HTTP  │  FastAPI + SQLAlchemy │  SQL   │  PostgreSQL 16       │
│  TypeScript, Tailwind│ ─────► │  services + Pydantic  │ ─────► │  int4range + GiST    │
│  SVG strip + charts  │  JWT   │  Alembic migrations   │        │  exclusion + triggers│
└──────────────────────┘        └──────────────────────┘        └──────────────────────┘
```

- **Chainage** is stored as integer metres. Every interval is half-open `[start, end)`.
- **RFIs** hold the requested span plus a JSONB `requested_ranges` list because a revision can be a disjoint set of rejected gaps.
- **Segments** are the ledger. Only `APPROVED` segments contribute to progress; `OPEN` segments reserve the stretch for overlap checking.
- **Range logic** lives in `app/domain/chainage.py` (pure functions, property-tested with Hypothesis) rather than in SQL.
- **Workflow logic** is a data-driven transition table in `app/domain/state_machine.py`.
- Financial-year-style demo chainage is displayed as `12+300`, but all arithmetic is integer metres.

More detail: [`docs/architecture.md`](docs/architecture.md) and [`docs/erd.md`](docs/erd.md).

---

## API map

All routes except `/health`, `/`, `/auth/login` and `/auth/refresh` require `Authorization: Bearer <token>`.

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| POST | `/auth/login` | public | Email/password login |
| POST | `/auth/refresh` | public | Refresh access token |
| GET | `/auth/me` | any | Current user |
| GET | `/packages` | any | Scoped package list with layers |
| GET | `/packages/{id}` | any | Package detail |
| GET | `/packages/{id}/progress?as_on=` | any | As-on progress |
| GET | `/packages/{id}/strip?as_on=` | any | As-on strip ledger |
| GET | `/packages/{id}/heatmap?layer=&bucket_m=&as_on=` | any | Rejection counts per chainage bucket and layer |
| GET | `/packages/{id}/cross-section?chainage=&as_on=` | any | Six-layer status stack at one chainage point |
| GET | `/packages/{id}/stretch?layer=&from_ch=&to_ch=` | any | RFIs touching a stretch |
| GET | `/packages/{id}/stretch/explain?layer=&from_ch=&to_ch=&as_on=` | any | Reason-per-sub-range explainer |
| GET | `/packages/{id}/eligible?layer=` | any | Ready-to-request intervals |
| GET | `/rfis` | any | Filtered, scoped RFI list |
| POST | `/rfis` | contractor/admin | Create draft |
| GET | `/rfis/{id}` | any | Detail with segments, decisions, revisions |
| PATCH | `/rfis/{id}` | contractor/admin | Edit draft |
| POST | `/rfis/{id}/submit` | contractor | Validate layers/overlap and open segments |
| POST | `/rfis/{id}/schedule` | engineer | Book inspection slot |
| POST | `/rfis/{id}/inspect` | engineer | Mark inspected |
| POST | `/rfis/{id}/decision` | engineer | `approve` / `reject` / `partial` |
| POST | `/rfis/{id}/resubmit` | contractor | Move rejected remainder back to draft |
| POST | `/segments/{id}/revoke` | engineer/admin | Revoke an approval, flag dependants at risk |
| GET | `/progress` | any | Package progress summary |
| GET | `/dashboard/{package_id}` | any | Planned-vs-actual series |
| GET | `/stuck?package=` | any | Stuck stretches + slow inspections |
| GET | `/plans?package_id=` | pm/admin | Stored monthly plan |
| POST | `/plans/upload?dry_run=` | pm/admin | CSV validation / upsert |
| GET | `/audit?limit=&entity=` | pm/admin | Audit rows |
| GET | `/audit/verify` | pm/admin | Verify hash chain |
| GET/POST/PATCH/DELETE | `/admin/*` | admin | Users, packages, layers |

Errors have a stable shape:

```json
{ "code": "LAYER_NOT_APPROVED", "message": "GSB not approved on 10+500 to 10+700", "details": { "missing": [[10500, 10700]] } }
```

---

## Testing

The backend suite covers chainage arithmetic (including Hypothesis properties), the complete transition matrix, layer enforcement, overlap refusal at API and database level, the partial-approval panel scenario, concurrency, audit tampering, package scoping, heatmap bucket counts and as-on cut-offs, and cross-section statuses/boundaries.

```bash
# builds an image with dev dependencies and runs pytest against a throwaway Postgres
docker compose -f docker-compose.test.yml run --rm api-test
```

You can also run it directly against any reachable PostgreSQL 16 instance:

```bash
cd api
pip install -r requirements-dev.txt
export TEST_DATABASE_URL=postgresql+psycopg://rfi:rfi@localhost:5432/rfi_test
export TEST_DATABASE_ADMIN_URL=postgresql+psycopg://rfi:rfi@localhost:5432/postgres
pytest -q
```

The test fixtures create/drop `rfi_test` themselves, so the role needs `CREATEDB`.

Frontend checks:

```bash
cd web
npm ci
npm run typecheck
npm test          # mini-map pixel/window maths, including clamping and the 500 m minimum
npm run build
```

The backend suite currently reports **251 passing tests**. The frontend mini-map suite reports **6 passing tests**.

---

## Repository layout

```text
api/
  app/
    domain/            chainage + state machine (pure Python)
    routes/            FastAPI routers
    services/          workflow, progress, explain, dashboard, audit, idempotency
    models.py          SQLAlchemy 2.0 models, ranges, exclusion constraint
    schemas.py         Pydantic request/response models
  alembic/             migration with schema + audit triggers
  seed/                idempotent demo data
  tests/               unit + integration
web/
  app/(app)/           authenticated App Router pages
  components/          shell, auth, toast, UI primitives
  lib/                 typed API client, types, utilities, mini-map maths
docs/
  architecture.md      invariants, transactions, concurrency
  erd.md               Mermaid ERD
  sample-plan.csv      valid plan upload example
docker-compose.yml
docker-compose.test.yml
```

---

## Environment variables

| Variable | Default | Used by |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql+psycopg://rfi:rfi@localhost:5432/rfi` | API |
| `JWT_SECRET` | development placeholder | API |
| `ACCESS_TOKEN_MINUTES` | `30` | API |
| `REFRESH_TOKEN_DAYS` | `7` | API |
| `CORS_ORIGINS` | `http://localhost:3000` | API |
| `SLOW_RFI_HOURS` | `48` | Stuck report |
| `STUCK_LAYER_DAYS` | `30` | Stuck report |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | Web (build-time) |

Copy `.env.example` if you want to override the compose defaults.

---

## Design notes and trade-offs

- **Integer metres, half-open intervals.** No floating point in the ledger; `[start, end)` makes adjacency unambiguous and maps directly to PostgreSQL `int4range`.
- **The database is the final arbiter.** The API checks rules to produce good error messages, but a GiST exclusion constraint independently rejects overlapping active segments. Both paths are tested.
- **Partial approval is destructive by design.** Open segments for the RFI are replaced by approved/rejected pieces, and the revision points at the rejected ranges. History is preserved in the audit log and decision rows.
- **Only approvals move the needle.** Submitted, scheduled and inspected RFIs are visible in workflow counts but add zero km to progress and curves.
- **Time travel is a filter, not a snapshot table.** `as_on` filters segment approval and revocation timestamps, so historical queries stay consistent without duplicating state.
- **Audit tamper detection is explicit.** Triggers block normal mutation; if a superuser disables them, `GET /audit/verify` reports the first row whose hash or previous-hash link is wrong.
- **Seed is idempotent.** It skips when `PKG1` exists; use `docker compose down -v` for a truly clean reseed.

See [`IMPLEMENTATION.md`](IMPLEMENTATION.md) for the feature-by-feature mapping to the implementation plan.
#   r o d i c  
 