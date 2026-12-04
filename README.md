<div align="center">

# RFI Workflow

**Approved work is the only progress.**

A full-stack reference implementation of a highway **Request For Inspection (RFI)** workflow with chainage × layer tracking, PostgreSQL overlap exclusion, time-travel replay, and a tamper-evident SHA-256 audit ledger.

[![CI](https://github.com/vinnnnay/rodic/actions/workflows/ci.yml/badge.svg)](https://github.com/vinnnnay/rodic/actions/workflows/ci.yml)
![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=next.js)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688?logo=fastapi&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose_v2-2496ED?logo=docker&logoColor=white)

[Quick Start](#quick-start) · [Demo Scenario](#try-the-panel-scenario) · [Features](#feature-map) · [Architecture](#architecture) · [API](#api-map) · [Deploy](#deployment) · [Testing](#testing)

</div>

---

> [!IMPORTANT]
> **Core Invariant:** An RFI cannot be submitted unless the layer physically below it is already approved on the same stretch, and two active RFIs cannot overlap on the same layer.
>
> Everything else—the strip view, mini-map brush, rejection heatmap, cross-section stack, time machine, planned-vs-actual curves, stuck-stretch reports, and explanation panel—is derived directly from the segment ledger.

---

## Quick Start

**Requirement:** Docker Desktop with Compose v2. Nothing else.

```bash
git clone https://github.com/vinnnnay/rodic.git rfi-workflow
cd rfi-workflow
docker compose up --build
```

The stack starts PostgreSQL 16, applies Alembic migrations, seeds demo data, and serves:

| Service | URL | Notes |
| --- | --- | --- |
| **Web App** | http://localhost:3000 | Next.js 15 UI with one-click persona logins |
| **API** | http://localhost:8000 | FastAPI service |
| **OpenAPI Docs** | http://localhost:8000/docs | Interactive Swagger UI |
| **PostgreSQL** | `localhost:5432` | User `rfi` / Password `rfi` / DB `rfi` |

> [!NOTE]
> The `seed` container exits with code `0` after loading demo data—this is expected. To reset the database and re-seed from scratch:
>
> ```bash
> docker compose down -v
> docker compose up --build
> ```

### Demo Accounts

| Role | Email | Password | Scope |
| --- | --- | --- | --- |
| **Admin** | `admin@roadline.dev` | `Admin123!` | All packages |
| **PM** | `pm@roadline.dev` | `Pm123456!` | All packages |
| **Engineer** | `engineer@roadline.dev` | `Engineer123!` | `PKG1` |
| **Contractor** | `contractor@roadline.dev` | `Contractor123!` | `PKG1` |
| **Engineer** | `engineer2@roadline.dev` | `Engineer123!` | `PKG2` |
| **Contractor** | `contractor2@roadline.dev` | `Contractor123!` | `PKG2` |

---

## What Is Seeded

- **Two highway packages:** `PKG1` (20 km) and `PKG2` (18 km).
- **Six ordered layers:** `EMB → SG → GSB → WMM → DBM → BC`.
- **`PKG1` progress & deliberate gap:** Approved Embankment and Subgrade across `0+000–12+000`; GSB approved at `10+000–10+500` and `10+700–11+000`, leaving a **200 m gap** at `10+500–10+700`.
- **`PKG1` rejection hotspot:** A GSB resubmission at `11+000–11+500`, repeated rejected GSB trials around `11+300–11+800`, and a rejected WMM trial at `11+000–11+500` (peaking at **3 rejections per 100 m bucket** in the heatmap, with `11+200` showing approved, under-inspection, rejected, and not-started layers together in the cross-section).
- **`PKG2` overdue inspection:** Approved work up to GSB on `0+000–5+000`, plus an overdue WMM inspection submitted more than 48 hours ago.
- **Monthly plan quantities:** Six months of planned quantities per layer powering the planned-vs-actual dashboard.

### Try the Panel Scenario

<details>
<summary>7-step interactive walkthrough of layer gating, partial approval, time travel, and audit verification</summary>

1. Sign in as **`contractor@roadline.dev`**.
2. Open **Ready to request** and choose layer **WMM**. Eligible intervals are `10+000–10+500` and `10+700–11+000` (the `10+500–10+700` gap is excluded).
3. Raise an RFI for `10+000–11+000` and submit it. The API refuses with `LAYER_NOT_APPROVED` (`GSB not approved on 10+500 to 10+700`).
4. Raise `10+000–10+500`, submit it, then sign in as the **Engineer**, schedule, and inspect it.
5. Approve only `10+000–10+300`. The RFI transitions to `PARTLY_APPROVED`, segments split, and revision `…/R1` is created automatically for the rejected remainder.
6. WMM progress is now **0.3 km**. Open **Strip view** and scrub the time machine back before the approval to watch it disappear.
7. Open **Audit trail** and verify the SHA-256 hash chain.

</details>

---

## Feature Map

| Area | Capability |
| --- | --- |
| **RFI Lifecycle** | `DRAFT → SUBMITTED → SCHEDULED → INSPECTED → APPROVED / REJECTED / PARTLY_APPROVED`, with `RESUBMIT` back to `DRAFT` |
| **Layer Gating** | Submit and approval validate that the immediately lower layer is approved across the entire requested stretch |
| **Overlap Exclusion** | PostgreSQL GiST exclusion constraint prevents overlapping `OPEN`/`APPROVED` segments on the same package + layer, serialized via advisory locks |
| **Partial Approval** | Approved and rejected spans materialize as separate segments; a revision RFI is generated automatically for rejected remainders |
| **Strip View** | Chainage × layer SVG renderer with state colours, `at_risk` hatching, zoom, and PNG export |
| **Mini-Map Brush** | Whole-package overview bar with a draggable/resizable pointer window to pan and zoom (minimum 500 m window) |
| **Rejection Heatmap** | Optional SQL-aggregated `REJECTED` segment density overlay (50 / 100 / 250 / 500 m buckets) with tooltips and click-to-explain |
| **Layer Cross-Section** | Six-layer vertical status stack at any chainage point (`11+200`) showing RFI number, timestamp, and lower-layer block reason |
| **Time Machine** | Historical road replay via `as_on` filtering on segment approval and revocation timestamps |
| **Stretch Explainer** | Partitions any clicked range at segment boundaries with per-sub-range reasons |
| **Eligible Stretches** | Computes `approved(layer below) − (open + approved)(this layer)` to prefill new RFIs |
| **Plan vs Actual** | Monthly CSV plan upload with dry-run validation, cumulative S-curves, and days-behind tracking |
| **Stuck Report** | Flags approved lower-layer work ageing > 30 days without upper-layer RFIs and inspections waiting > 48 hours |
| **Tamper-Evident Audit** | Append-only table protected by DB triggers, SHA-256 hash-chained with transaction advisory locks, verifiable via API and UI |
| **Revocation & Idempotency** | Engineer/admin approval revocation flagging dependants `at_risk`; replay-safe `Idempotency-Key` support |
| **Role & Package Scoping** | Server-side RBAC: contractors/engineers scoped to assigned packages; PM/admin have global visibility |

---

## Architecture

```mermaid
flowchart LR
    Web["Next.js 15 App Router<br/>TypeScript · Tailwind · SVG Strip"] -->|HTTP + JWT| API["FastAPI + SQLAlchemy 2.0<br/>Services · Pydantic · Alembic"]
    API -->|SQL| DB[("PostgreSQL 16<br/>int4range · GiST · Triggers")]
```

### RFI State Machine

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> SUBMITTED: SUBMIT (contractor)
    SUBMITTED --> SCHEDULED: SCHEDULE (engineer)
    SCHEDULED --> INSPECTED: INSPECT (engineer)
    INSPECTED --> APPROVED: APPROVE (engineer)
    INSPECTED --> REJECTED: REJECT (engineer)
    INSPECTED --> PARTLY_APPROVED: PARTIAL (engineer)
    REJECTED --> DRAFT: RESUBMIT (contractor)
    PARTLY_APPROVED --> DRAFT: RESUBMIT (contractor)
```

- **Integer metres, half-open intervals `[start, end)`:** Maps cleanly to PostgreSQL `int4range` with zero floating-point drift; pure range arithmetic lives in [`app/domain/chainage.py`](api/app/domain/chainage.py) (property-tested with Hypothesis).
- **Data-driven state machine:** All transitions and role checks live in [`app/domain/state_machine.py`](api/app/domain/state_machine.py).
- **Database as final arbiter:** API rules emit structured domain errors, while PostgreSQL GiST exclusion constraints and append-only triggers enforce integrity under concurrency.

> Further reading: [`docs/architecture.md`](docs/architecture.md) · [`docs/erd.md`](docs/erd.md) · [`IMPLEMENTATION.md`](IMPLEMENTATION.md)

---

## API Map

All routes except `/health`, `/`, `/auth/login`, and `/auth/refresh` require `Authorization: Bearer <token>`.

<details>
<summary>View all API endpoints & structured error format</summary>

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `POST` | `/auth/login` | public | Email/password login |
| `POST` | `/auth/refresh` | public | Refresh access token |
| `GET` | `/auth/me` | any | Current user profile |
| `GET` | `/packages` | any | Scoped package list with layers |
| `GET` | `/packages/{id}` | any | Package detail |
| `GET` | `/packages/{id}/progress?as_on=` | any | As-on progress |
| `GET` | `/packages/{id}/strip?as_on=` | any | As-on strip ledger |
| `GET` | `/packages/{id}/heatmap?layer=&bucket_m=&as_on=` | any | Rejection counts per chainage bucket and layer |
| `GET` | `/packages/{id}/cross-section?chainage=&as_on=` | any | Six-layer status stack at one chainage point |
| `GET` | `/packages/{id}/stretch?layer=&from_ch=&to_ch=` | any | RFIs touching a stretch |
| `GET` | `/packages/{id}/stretch/explain?layer=&from_ch=&to_ch=&as_on=` | any | Reason-per-sub-range explainer |
| `GET` | `/packages/{id}/eligible?layer=` | any | Ready-to-request intervals |
| `GET` | `/rfis` | any | Filtered, scoped RFI list |
| `POST` | `/rfis` | contractor / admin | Create draft |
| `GET` | `/rfis/{id}` | any | Detail with segments, decisions, revisions |
| `PATCH` | `/rfis/{id}` | contractor / admin | Edit draft |
| `POST` | `/rfis/{id}/submit` | contractor | Validate layers/overlap and open segments |
| `POST` | `/rfis/{id}/schedule` | engineer | Book inspection slot |
| `POST` | `/rfis/{id}/inspect` | engineer | Mark inspected |
| `POST` | `/rfis/{id}/decision` | engineer | `approve` / `reject` / `partial` |
| `POST` | `/rfis/{id}/resubmit` | contractor | Move rejected remainder back to draft |
| `POST` | `/segments/{id}/revoke` | engineer / admin | Revoke an approval, flag dependants `at_risk` |
| `GET` | `/progress` | any | Package progress summary |
| `GET` | `/dashboard/{package_id}` | any | Planned-vs-actual series |
| `GET` | `/stuck?package=` | any | Stuck stretches + slow inspections |
| `GET` | `/plans?package_id=` | pm / admin | Stored monthly plan |
| `POST` | `/plans/upload?dry_run=` | pm / admin | CSV validation / upsert |
| `GET` | `/audit?limit=&entity=` | pm / admin | Audit log entries |
| `GET` | `/audit/verify` | pm / admin | Verify SHA-256 hash chain |
| `GET/POST/PATCH/DELETE` | `/admin/*` | admin | Users, packages, layers |

**Structured Error Payload:**

```json
{
  "code": "LAYER_NOT_APPROVED",
  "message": "GSB not approved on 10+500 to 10+700",
  "details": { "missing": [[10500, 10700]] }
}
```

</details>

---

## Deployment

The repository is configured for split cloud deployment with **Render** (Docker Web Service for `api/`) and **Vercel** (Next.js App Router for `web/`), backed by PostgreSQL 16 (Render Postgres or Neon):

1. **Database:** Provision a PostgreSQL 16 database (`postgres://` and `postgresql://` URLs are normalized automatically to `postgresql+psycopg://`).
2. **Backend (Render):** Use [`render.yaml`](render.yaml) as a Blueprint (or create a Docker Web Service with Root Directory `api` and Health Check Path `/health`), setting `DATABASE_URL`, `JWT_SECRET`, and `CORS_ORIGINS`.
3. **Frontend (Vercel):** Import the repository with Root Directory `web` and set build-time environment variable `NEXT_PUBLIC_API_URL` to your Render API URL (then add the deployed Vercel origin to `CORS_ORIGINS` on Render).

<details>
<summary>Environment Variables Reference</summary>

| Variable | Default | Used By |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql+psycopg://rfi:rfi@localhost:5432/rfi` | API |
| `JWT_SECRET` | development placeholder | API |
| `ACCESS_TOKEN_MINUTES` | `30` | API |
| `REFRESH_TOKEN_DAYS` | `7` | API |
| `CORS_ORIGINS` | `http://localhost:3000` | API |
| `CORS_ORIGIN_REGEX` | `None` | API |
| `SLOW_RFI_HOURS` | `48` | Stuck report |
| `STUCK_LAYER_DAYS` | `30` | Stuck report |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | Web (build-time) |

Copy [`.env.example`](.env.example) to `.env` to override local Compose defaults.

</details>

---

## Testing

### Backend (**253 passing tests**)

```bash
# Builds test image with dev dependencies and runs pytest against throwaway Postgres 16
docker compose -f docker-compose.test.yml run --rm api-test
```

Or run directly against a reachable PostgreSQL 16 instance (role needs `CREATEDB`):

```bash
cd api
pip install -r requirements-dev.txt
export TEST_DATABASE_URL=postgresql+psycopg://rfi:rfi@localhost:5432/rfi_test
export TEST_DATABASE_ADMIN_URL=postgresql+psycopg://rfi:rfi@localhost:5432/postgres
pytest -q
```

### Frontend (**6 passing unit tests** + typecheck + production build)

```bash
cd web
npm ci
npm run typecheck
npm test
npm run build
```

---

<details>
<summary>Repository Layout</summary>

```text
api/
  app/
    domain/            chainage + state machine (pure Python)
    routes/            FastAPI routers
    services/          workflow, progress, visuals, explain, dashboard, audit, idempotency
    models.py          SQLAlchemy 2.0 models, ranges, exclusion constraint
    schemas.py         Pydantic request/response models
  alembic/             migration with schema + audit triggers
  seed/                idempotent demo data
  tests/               unit + integration suites
web/
  app/(app)/           authenticated App Router pages
  components/          shell, auth, toast, UI primitives
  lib/                 typed API client, types, utilities, mini-map maths
docs/
  architecture.md      invariants, transactions, concurrency
  erd.md               Mermaid ERD
  sample-plan.csv      valid plan upload example
render.yaml            Render Blueprint for API service
docker-compose.yml
docker-compose.test.yml
```

</details>
