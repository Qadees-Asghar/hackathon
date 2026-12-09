# SyncGuard Database (schema v1)

PostgreSQL 16+ (local Docker uses 17). Defined by
`backend/src/migrations/1765300000000-InitialSchema.ts`; TypeORM `synchronize` is off.
**Never edit an applied migration** - add a new one, and tell the team first.

## Diagram

```mermaid
erDiagram
  clients ||--o{ operations : submits
  clients ||--o{ conflicts : "caused by"
  records ||--o{ record_versions : "history of"
  records ||--o{ conflicts : "on"
  operations ||--o| conflicts : "triggered"
  operations ||--o| record_versions : "produced"

  clients {
    uuid id PK
    varchar name
    varchar api_key_hash UK
    varchar api_key_prefix
    int priority
    bigint last_pull_cursor
    timestamptz last_pull_at
    timestamptz last_push_at
  }
  records {
    uuid id PK
    varchar collection
    jsonb data
    int version
    bool deleted
    bigint change_seq UK
  }
  record_versions {
    uuid record_id PK
    int version PK
    jsonb data
    bool deleted
    enum op_type
    uuid operation_ref FK
    bigint change_seq
  }
  operations {
    uuid id PK
    uuid client_id FK
    varchar operation_id
    uuid record_id
    enum op_type
    int base_version
    varchar strategy
    enum outcome
    int result_version
    jsonb response
  }
  conflicts {
    uuid id PK
    uuid operation_ref FK
    uuid record_id FK
    uuid client_id FK
    varchar strategy
    int base_version
    int server_version
    int result_version
    jsonb field_decisions
  }
```

## Tables

| Table | Purpose | Requirement |
|---|---|---|
| `clients` | Registered devices; API key hash; `priority` for FIELD_PRIORITY; `last_pull_cursor` = the client's last synchronization point | 2 (client sync state) |
| `records` | Current state of each record; `version` for conflict detection; `change_seq` for the change feed; `deleted` tombstone | 1, 2, 5 |
| `record_versions` | Immutable snapshot of every accepted version; supplies the base for three-way merge and the record history | 2, 4, 6 |
| `operations` | Every submitted operation and its outcome; unique `(client_id, operation_id)` makes retries safe; stored `response` is replayed on duplicates | 6, idempotency |
| `conflicts` | One row per stale-base operation: all three sides, strategy, per-field decisions | 3, 4, 6 |

## Key mechanisms

- **Version check**: inside one transaction the server takes `SELECT ... FOR UPDATE` on the record
  row, then compares `base_version` with `version`. Two requests on the same record cannot both see
  the same version.
- **Change feed**: `record_change_seq` (bigint sequence). Every accepted change sets
  `records.change_seq = nextval(...)`. Pull = `WHERE change_seq > :since ORDER BY change_seq`.
  The unique index guarantees one record per position.
- **No skipped changes**: sequence values are allocated while holding
  `pg_advisory_xact_lock(74201001)`, which serialises the commit order of writers so a lower
  `change_seq` can never become visible after a higher one (PLAN.md D4).
- **Idempotency**: `uq_operations_client_operation`. The same `operation_id` from two different
  clients is two different operations.

## Constraints worth knowing

- `records.version >= 1`; `records.data` must be a JSON object.
- `operations.strategy` / `conflicts.strategy` limited to `FIELD_MERGE_LWW`, `FIELD_PRIORITY`, `REJECT`.
- `operations.record_id` has no foreign key on purpose: an `invalid` operation may name a record that
  does not exist, and it must still be audited.
- Deleting a client cascades its operations and conflicts; records keep existing (author set to null).

## Local setup

```
docker compose up -d                  # Postgres with databases syncguard + syncguard_test
cd backend && npm run migration:run   # apply schema to the dev database
```
