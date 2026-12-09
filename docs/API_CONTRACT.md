# SyncGuard API Contract v1

Status: **FROZEN** for Phase 2 onward. Changing anything here (paths, field names, status codes,
outcome values) needs agreement from the whole team and a note in the "Changelog" at the bottom.
Adding a new optional field to a response is not a breaking change.

Implementation status per endpoint is tracked in the table in section 2. "Planned" means the
shape is agreed but the code does not exist yet - frontend and tests may build against it.

Base URL: `http://localhost:4000/api` (local). All bodies are JSON.

---

## 1. Conventions

### 1.1 Authentication

Every endpoint except `GET /health` and `POST /clients` requires the client's API key:

```
Authorization: Bearer sg_3f9c0d...   (key returned once by POST /clients)
```

Missing, malformed or unknown key -> `401 UNAUTHORIZED`. The key identifies the client; there are
no user accounts. A client is a device or service (for example "Laptop A", "Phone B").

### 1.2 Envelope

Success:

```json
{ "success": true, "data": { } }
```

Error:

```json
{ "success": false, "error": { "code": "VALIDATION_FAILED", "message": "Validation failed", "details": { } } }
```

| HTTP | code | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Request does not match the schema; `details` holds field errors |
| 400 | `MALFORMED_JSON` | Body is not valid JSON |
| 401 | `UNAUTHORIZED` | Missing or invalid API key (or admin token on `POST /clients`) |
| 404 | `NOT_FOUND` | Unknown route or record |
| 409 | `CONFLICT` | Only from single-op endpoints when the operation was `rejected` (REJECT strategy) |
| 413 | `PAYLOAD_TOO_LARGE` | Body above `MAX_JSON_BODY_SIZE` (default 256kb) |
| 429 | `RATE_LIMITED` | Too many requests |
| 500 | `INTERNAL_ERROR` | Bug; message hidden in production |

Conflicts are **not errors**. A push whose base version is stale still returns `200` with a
per-operation `outcome` explaining what happened.

### 1.3 Types

**Record**

```json
{
  "id": "6f1c2a8e-0b7d-4c3e-9a51-2d1f0e9b7c44",
  "collection": "tasks",
  "data": { "title": "Buy milk", "status": "open", "priority": 2, "assignee": null },
  "version": 3,
  "deleted": false,
  "changeSeq": 57,
  "createdByClientId": "…uuid…",
  "updatedByClientId": "…uuid…",
  "createdAt": "2026-12-09T10:00:00.000Z",
  "updatedAt": "2026-12-09T10:05:00.000Z"
}
```

- `id`: UUID. Clients may generate it themselves (offline create).
- `collection`: 1-64 chars, `[a-z][a-z0-9_-]*`.
- `data`: **flat** object. Keys match `^[A-Za-z_][A-Za-z0-9_]{0,63}$`, at most 50 keys.
  Values are string (max 10,000 chars), number, boolean or null. No nested objects or arrays -
  this keeps field-level conflict handling exact.
- `version`: integer, 1 on create, +1 on every accepted change.
- `deleted`: tombstone flag. Deleted records still appear in pull so clients can remove them.
- `changeSeq`: global position of this record's latest change. Clients do not need it for
  conflict handling; it exists for debugging and ordering.

**Strategy**: `"FIELD_MERGE_LWW"` (server default) | `"FIELD_PRIORITY"` | `"REJECT"`.
Rules are in docs/PLAN.md decision D6 and docs/CONFLICT_RESOLUTION.md.

**Operation** (what a client submits)

```json
{
  "operationId": "a-unique-client-generated-id",
  "type": "update",
  "recordId": "6f1c2a8e-0b7d-4c3e-9a51-2d1f0e9b7c44",
  "collection": "tasks",
  "baseVersion": 1,
  "data": { "title": "Buy oat milk" },
  "strategy": "FIELD_MERGE_LWW"
}
```

| Field | create | update | delete |
|---|---|---|---|
| `operationId` (8-64 chars, unique per client) | required | required | required |
| `type` | `"create"` | `"update"` | `"delete"` |
| `recordId` (UUID) | optional; server generates if absent | required | required |
| `collection` | required | ignored | ignored |
| `baseVersion` | must be absent or 0 | required, >= 1 | required, >= 1 |
| `data` | required, full initial fields | required, **only the fields this client changed** (patch) | must be absent |
| `strategy` | optional | optional | optional |

Update is a **patch**: fields not listed are untouched. Setting a field to `null` stores `null`;
removing a field from a record is not supported in v1.

**OperationResult** (what the server returns per operation)

```json
{
  "operationId": "a-unique-client-generated-id",
  "outcome": "conflict_resolved",
  "recordId": "6f1c2a8e-0b7d-4c3e-9a51-2d1f0e9b7c44",
  "version": 3,
  "record": { "...": "Record after the operation (null when outcome is invalid)" },
  "conflict": {
    "conflictId": "…uuid…",
    "strategy": "FIELD_MERGE_LWW",
    "baseVersion": 1,
    "serverVersion": 2,
    "fieldDecisions": [
      { "field": "title", "base": "Buy milk", "server": "Buy bread", "incoming": "Buy oat milk",
        "result": "Buy oat milk", "winner": "incoming", "reason": "same field changed on both sides; later arrival wins" },
      { "field": "priority", "base": 2, "server": 2, "incoming": 5,
        "result": 5, "winner": "merged", "reason": "changed only by incoming" }
    ]
  },
  "error": null
}
```

| `outcome` | Meaning | `version` | `conflict` |
|---|---|---|---|
| `applied` | Base version was current; change applied as sent | new version | null |
| `merged` | Base was stale, but no field changed on both sides; merged cleanly | new version | present |
| `conflict_resolved` | Base was stale and at least one field collided; strategy decided | new version | present |
| `rejected` | Base was stale and strategy is `REJECT`; **nothing written** | current version | present, `result` = server value |
| `duplicate` | `operationId` already processed for this client; nothing written | version from the original result | as originally returned |
| `invalid` | Cannot apply (unknown record, create on a different collection, update of a tombstone with current base, ...) | null | null; `error` = `{code, message}` |

On `duplicate`, the body is the stored original result with `outcome` changed to `"duplicate"` and an
extra field `"originalOutcome"` holding the first outcome.

Field decision `winner` values: `incoming` (client value kept), `server` (server value kept),
`merged` (only one side changed the field), `same` (both sides set the same value).

Delete rules (D7): stale delete vs concurrent update -> delete wins, outcome `conflict_resolved`,
the update's fields recorded in the conflict. Delete of an already-deleted record -> `applied`
with no new version if the base is current, otherwise `merged` (idempotent, no new version).

---

## 2. Endpoints

| Method | Path | Auth | Phase | Status |
|---|---|---|---|---|
| GET | `/health` | none | 1 | Implemented |
| POST | `/clients` | admin token if `ADMIN_TOKEN` set | 2 | Implemented |
| GET | `/clients/me` | key | 2 | Implemented |
| GET | `/records` | key | 2 | Implemented |
| GET | `/records/:id` | key | 2 | Implemented |
| GET | `/records/:id/history` | key | 3 | Implemented |
| POST | `/records` | key | 2 | Implemented |
| PUT | `/records/:id` | key | 2 | Implemented |
| DELETE | `/records/:id` | key | 2 | Implemented |
| POST | `/sync/push` | key | 2 | Implemented |
| GET | `/sync/pull` | key | 2 | Implemented |
| GET | `/audit` | key | 3 | Implemented |
| GET | `/conflicts` | key | 3 | Implemented |

All three strategies are implemented. Rules and examples: [CONFLICT_RESOLUTION.md](CONFLICT_RESOLUTION.md).

Codes used in `OperationResult.error` for `invalid` outcomes:

| code | Meaning | Single-op HTTP |
|---|---|---|
| `NOT_FOUND` | update/delete of a record id that never existed | 404 |
| `VERSION_AHEAD` | `baseVersion` higher than the server version | 400 |
| `RECORD_DELETED` | update of a deleted record based on its current version | 400 |
| `COLLECTION_MISMATCH` | create reuses an id that belongs to another collection | 400 |

### GET /health

`200 { status: "ok", db: "ok", time }`, or `503` with `success:false, data.status: "degraded", db: "down"`.

### POST /clients

Register a client. Request:

```json
{ "name": "Laptop A", "priority": 10 }
```

`name` 1-100 chars, `priority` integer 0-1000 (default 0). If the server has `ADMIN_TOKEN`
configured, header `X-Admin-Token` must match.

`201`:

```json
{ "clientId": "…uuid…", "name": "Laptop A", "priority": 10, "apiKey": "sg_…", "createdAt": "…" }
```

The `apiKey` is shown **only here**; the server stores a SHA-256 hash.

### GET /clients/me

This client's synchronization state.

```json
{
  "clientId": "…", "name": "Laptop A", "priority": 10,
  "lastPullCursor": 42, "lastPullAt": "…", "lastPushAt": "…",
  "serverCursor": 57, "changesBehind": 15
}
```

`changesBehind` = number of records with `changeSeq > lastPullCursor`.

### GET /records

Query: `collection` (optional), `includeDeleted` (`true|false`, default `false`),
`limit` (1-500, default 100), `offset` (default 0).
`200 { items: Record[], total: number }`, ordered by `changeSeq` ascending.

### GET /records/:id

`200 Record` (including tombstones). `404` if the id never existed.

### GET /records/:id/history

`200 { recordId, versions: [{ version, data, deleted, opType, clientId, operationId, changeSeq, createdAt }] }`
ascending by version. `404` if unknown.

### POST /records, PUT /records/:id, DELETE /records/:id

Single-operation conveniences. They run the exact same logic as `/sync/push` with one operation.

- `POST /records` body: `{ "id"?: uuid, "collection", "data", "strategy"? }` -> op type `create`
- `PUT /records/:id` body: `{ "baseVersion", "data", "strategy"? }` -> op type `update`
- `DELETE /records/:id?baseVersion=N&strategy=` -> op type `delete`

Header `Idempotency-Key` (8-64 chars) is used as the `operationId`; if absent the server generates
one (then the call is not retry-safe).

Response: `OperationResult`. Status: `201` for create `applied`, `200` for other success outcomes
(including `duplicate`), `409 CONFLICT` with the OperationResult in `error.details` for `rejected`,
`404` for update/delete of an unknown record, `400` for other `invalid` outcomes.

### POST /sync/push

Submit a batch of offline operations.

```json
{
  "operations": [ Operation, Operation ],
  "strategy": "FIELD_PRIORITY"
}
```

- 1 to `MAX_OPERATIONS_PER_PUSH` (default 100) operations.
- Top-level `strategy` is the default for this batch; a per-operation `strategy` overrides it;
  otherwise the server's `DEFAULT_STRATEGY` applies.
- Operations are processed **in array order**, each in its own transaction. One invalid operation
  does not undo the others. Two operations in one batch may target the same record; the second sees
  the result of the first.

`200`:

```json
{ "results": [ OperationResult, OperationResult ], "serverCursor": 61 }
```

Updates `lastPushAt` for the client. Never returns 409 - conflicts are reported per operation.

### GET /sync/pull

"Give me everything that changed since my last synchronization point."

Query: `since` (integer >= 0, optional - defaults to this client's stored `lastPullCursor`),
`limit` (1-`MAX_PULL_LIMIT`, default 100), `collection` (optional).

```json
{
  "changes": [ Record, Record ],
  "nextCursor": 61,
  "hasMore": false,
  "serverCursor": 61
}
```

- `changes`: current state of every record whose `changeSeq > since`, ascending by `changeSeq`,
  including tombstones. One entry per record (latest state), not one per version.
- `nextCursor`: `changeSeq` of the last item returned, or `since` if none. Pass it as `since` next
  time. The server also stores it as the client's `lastPullCursor` (only ever moves forward).
- `hasMore`: true when more changes exist beyond `limit`; call again with `nextCursor`.
- A pull filtered by `collection` does **not** update the stored `lastPullCursor` (it has not seen
  the other collections); it only updates `lastPullAt`.
- Guarantee: no committed change is ever skipped (see PLAN.md D4).
- New client: call without `since` (stored cursor is 0) to receive the full current dataset.

### GET /audit

Operation history - every submitted operation, whatever its outcome.

Query: `recordId`, `clientId`, `outcome`, `limit` (1-200, default 50), `before` (ISO timestamp,
for paging backwards).

```json
{
  "items": [
    {
      "id": "…", "clientId": "…", "clientName": "Phone B", "operationId": "…",
      "recordId": "…", "type": "update", "baseVersion": 1, "resultVersion": 3,
      "strategy": "FIELD_MERGE_LWW", "outcome": "conflict_resolved",
      "conflictId": "…or null", "payload": { "title": "Buy oat milk" }, "createdAt": "…"
    }
  ]
}
```

Newest first.

### GET /conflicts

Query: `recordId`, `clientId`, `limit` (1-200, default 50).

```json
{
  "items": [
    {
      "id": "…", "recordId": "…", "clientId": "…", "clientName": "Phone B", "operationId": "…",
      "strategy": "FIELD_MERGE_LWW", "baseVersion": 1, "serverVersion": 2, "resultVersion": 3,
      "baseData": {}, "serverData": {}, "incomingData": {}, "resultData": {},
      "fieldDecisions": [ ], "createdAt": "…"
    }
  ]
}
```

Newest first.

---

## 3. Worked example (the demo flow)

1. `POST /clients {name:"Laptop A"}` and `{name:"Phone B"}` -> two API keys.
2. A: `POST /records {collection:"tasks", data:{title:"Buy milk", priority:2}}` -> version 1.
3. B: `GET /sync/pull` -> receives the task at version 1. Both go offline.
4. A edits title; B edits title and priority.
5. A: `POST /sync/push` `{type:"update", baseVersion:1, data:{title:"Buy bread"}}` -> `applied`, v2.
6. B: `POST /sync/push` `{type:"update", baseVersion:1, data:{title:"Buy oat milk", priority:5}}`
   -> `conflict_resolved`, v3: `priority` merged (only B changed it), `title` collided and B arrived
   later so B wins under FIELD_MERGE_LWW. Both values are kept in the conflict record.
7. A: `GET /sync/pull` -> receives v3. Both clients now hold identical data.
8. `GET /conflicts?recordId=…` and `GET /records/:id/history` show the full story.

---

## Changelog

- v1 (2026-12-09): initial frozen contract.
- v1.1 (2026-12-09, non-breaking clarifications from Phase 2): listed the `invalid` error codes;
  collection-filtered pull does not move the stored cursor; a duplicate submission is not logged as
  a second audit row (the unique key forbids it), the original row stands.
- v1.2 (2026-12-09, non-breaking, Phase 3): a stale change whose resolved result equals the current
  record writes no new version; it reports `merged`/`conflict_resolved` with `version` = current
  version, and its conflict row has `resultVersion` = that version. Delete decisions appear in
  `fieldDecisions` under the pseudo-field `_deleted`.
