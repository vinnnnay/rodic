# Entity-relationship diagram

```mermaid
erDiagram
    PACKAGES ||--o{ LAYERS : "optional catalogue scope"
    PACKAGES ||--o{ USERS : "assigned scope"
    PACKAGES ||--o{ RFIS : "contains"
    PACKAGES ||--o{ PLANS : "has monthly plan"

    LAYERS ||--o{ RFIS : "layer"
    LAYERS ||--o{ RFI_SEGMENTS : "layer"
    LAYERS ||--o{ PLANS : "layer"

    USERS ||--o{ RFIS : "raised_by / assigned_engineer"
    USERS ||--o{ RFI_DECISIONS : "decided_by"
    USERS ||--o{ IDEMPOTENCY_KEYS : "owns"

    RFIS ||--o{ RFI_SEGMENTS : "ledger"
    RFIS ||--o{ RFI_DECISIONS : "history"
    RFIS ||--o{ RFIS : "parent → revisions"

    PACKAGES {
        int id PK
        string code UK
        string name
        int start_m
        int end_m
    }

    LAYERS {
        int id PK
        int package_id FK "nullable"
        string code
        string name
        int order_no UK
    }

    USERS {
        int id PK
        string name
        string email UK
        string password_hash
        string role "contractor|engineer|pm|admin"
        int package_id FK "nullable = all"
        int contractor_id "nullable"
        bool active
        timestamptz created_at
    }

    RFIS {
        int id PK
        int package_id FK
        int layer_id FK
        int seq_no
        int revision
        string number UK
        int parent_rfi_id FK "revision parent"
        string status "DRAFT..PARTLY_APPROVED"
        int raised_by FK
        int assigned_engineer FK
        int4range requested_span
        jsonb requested_ranges
        text description
        timestamptz submitted_at
        timestamptz scheduled_for
        timestamptz inspected_at
        timestamptz decided_at
        int version "optimistic lock"
        timestamptz created_at
        timestamptz updated_at
    }

    RFI_SEGMENTS {
        int id PK
        int rfi_id FK
        int package_id FK
        int layer_id FK
        int4range span
        string state "OPEN|APPROVED|REJECTED|REVOKED"
        timestamptz approved_at
        timestamptz rejected_at
        timestamptz revoked_at
        bool at_risk
        timestamptz created_at
    }

    RFI_DECISIONS {
        int id PK
        int rfi_id FK
        int decided_by FK
        string decision "approve|reject|partial|revoke"
        text reason
        jsonb approved_ranges
        timestamptz decided_at
    }

    PLANS {
        int id PK
        int package_id FK
        int layer_id FK
        date month
        numeric planned_km
        timestamptz created_at
    }

    AUDIT_LOG {
        bigint id PK
        timestamptz at
        int actor_id "no FK: actor may be deleted"
        string entity
        string entity_id
        string action
        jsonb old_value
        jsonb new_value
        string prev_hash
        string hash
    }

    IDEMPOTENCY_KEYS {
        int id PK
        int user_id FK
        string key
        string endpoint
        int status_code
        jsonb response
        timestamptz created_at
    }
```

## Key constraints

| Constraint | Table | Meaning |
| --- | --- | --- |
| `no_overlap_active` | `rfi_segments` | GiST exclusion on `(package_id, layer_id, span)` where state is `OPEN` or `APPROVED` |
| `uq_rfis_number_revision` | `rfis` | `(package_id, layer_id, seq_no, revision)` is unique |
| `uq_plans_package_layer_month` | `plans` | one plan value per package/layer/month |
| `uq_idempotency_user_key_endpoint` | `idempotency_keys` | a retried request returns the stored response |
| `span_non_empty` | `rfi_segments` | `lower(span) < upper(span)` |
| `status_valid` | `rfis` | enum-like check on workflow status |
| `segment_state_valid` | `rfi_segments` | `OPEN`, `APPROVED`, `REJECTED`, `REVOKED` |
| `role_valid` | `users` | `contractor`, `engineer`, `pm`, `admin` |

## Why the ledger is separate from the RFI

An RFI is a *request* with one lifecycle and a version. A segment is a *fact about a stretch of road* with its own state and timestamps. Splitting them allows:

- partial approval to turn one open stretch into several approved/rejected pieces,
- progress to be a simple query over approved segments,
- historical views to filter by `approved_at`/`revoked_at`,
- the exclusion constraint to operate on the actual physical claim, not on a request envelope.

`requested_span` remains the envelope for display and for the revision record; `requested_ranges` preserves disjoint remains after a partial decision.
