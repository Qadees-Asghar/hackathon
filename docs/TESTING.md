# SyncGuard - Test Scenario Catalogue

> Written before the implementation. The scenarios are automated in `backend/tests/` (90 tests against
> real PostgreSQL, run in CI); where this catalogue says TBD, the behaviour is now defined by the code and
> documented in [CONFLICT_RESOLUTION.md](CONFLICT_RESOLUTION.md) section 5.

Status: DRAFT. Written before the API contract and schema are frozen. Nothing in this file has been
implemented or run yet. Source of truth: `docs/PLAN.md` (sections 2, 4, 5, 6).

## 1. Purpose and scope

This file is the specification for the SyncGuard integration tests. Each row in section 3 becomes
one or more Jest test cases.

- Integration tests: Jest + Supertest against a real PostgreSQL test database (PLAN section 6).
  They go in `backend/tests/integration/`.
- Unit tests: the pure conflict engine (`backend/src/modules/conflict/`). Scenarios marked
  "unit + integration" also get unit tests, using the fixtures in `docs/CONFLICT_RESOLUTION.md`.
- Anything not yet decided in PLAN.md is written as `TBD`. Endpoint paths and field names are taken
  only from PLAN sections 4 and 5.

## 2. Conventions

### 2.1 Fixtures

| Name | Definition |
|---|---|
| Client A | Registered via `POST /api/clients`, name "Laptop A", client `priority` = 1 |
| Client B | Registered via `POST /api/clients`, name "Phone B", client `priority` = 5 |
| Client C | Registered via `POST /api/clients`, name "Tablet C", client `priority` = 0. Used only as a fresh client |
| R1 | Record in collection `tasks`, id `R1` (a client-generated UUID in the real test), data `{title:"Write spec", status:"todo", priority:"medium", assignee:"alice"}`, `version` 1, `deleted` false. Created by Client A |
| R2 | Same as R1 but id `R2`, title "Book room" |

Note: `priority` appears twice and means different things. Client `priority` is the integer on the
`clients` table that FIELD_PRIORITY uses. The task field `priority` is plain record data
(`"low" | "medium" | "high"`).

How clients get their priority is TBD: PLAN does not say whether `POST /api/clients` accepts it.

### 2.2 Notation

- `push(A, [op...])` means `POST /api/sync/push` with Client A's API key and body
  `{operations:[...]}`.
- An op is written `{opId, type, recordId, baseVersion, data}`, where `opId` is the `operationId`
  field. `collection` is always `tasks`.
- `pull(A, since=n, limit=m)` means `GET /api/sync/pull?since=n&limit=m` with Client A's key.
- Default strategy is FIELD_MERGE_LWW unless a row states otherwise.
- "LWW" means the write that reaches the server later wins. Device clocks are never compared.
- Push result per op (PLAN section 5): `{operationId, outcome, recordId, version, record, conflict?}`.
- Outcomes (PLAN section 4): `applied`, `merged`, `conflict_resolved`, `rejected`, `duplicate`, `invalid`.

### 2.3 HTTP status codes

PLAN section 5 says 409 is used only for the REJECT strategy. A push that hits a conflict under
FIELD_MERGE_LWW or FIELD_PRIORITY is therefore expected to return 200, with the result inside the
per-op `outcome`. The exact success code for single-op `POST /api/records` (200 or 201) is TBD.

### 2.4 Audit tables checked

| Table | What a test checks |
|---|---|
| `operations` | One row per push attempt: `outcome`, `base_version`, `result_version`, `strategy` |
| `conflicts` | One row per detected conflict: `base_version`, `server_version`, `result_version`, `strategy`, `field_decisions` |
| `record_versions` | One row per accepted version, `(record_id, version)` contiguous from 1 |
| `clients` | `last_pull_cursor`, `last_push_at`, `last_pull_at` |

Tests should check these through `GET /api/audit`, `GET /api/conflicts` and
`GET /api/records/:id/history`. Direct SQL is allowed only for checks the API cannot express,
such as version contiguity.

## 3. Scenario catalogue

| ID | Scenario | Initial state | Request(s) in order | Expected HTTP status and outcome | Expected final record | Expected audit / conflict rows |
|---|---|---|---|---|---|---|
| T01 | Create | Clients A and B exist. No records | 1. `push(A, [{opId:"op-1", type:create, recordId:R1, baseVersion:0, data:R1.data}])`<br>2. Repeat via single-op `POST /api/records` for R2 with an `Idempotency-Key` header | 1. 200, outcome `applied`, version 1<br>2. 2xx (TBD), version 1 | R1 = R1.data, v1, `deleted` false. R2 likewise, v1. Both have a `change_seq` > 0 | `operations`: 2 rows, outcome `applied`, `result_version` 1<br>`record_versions`: `(R1,1)`, `(R2,1)`, op_type create<br>`conflicts`: none |
| T02 | Update (fast-forward) | R1 at v1 | `push(A, [{opId:"op-2", type:update, recordId:R1, baseVersion:1, data:{status:"in_progress"}}])` | 200, outcome `applied`, version 2 | R1 = `{title:"Write spec", status:"in_progress", priority:"medium", assignee:"alice"}`, v2. `change_seq` greater than at v1 | `operations`: 1 row `applied`, base 1, result 2<br>`record_versions`: `(R1,2)`<br>`conflicts`: none<br>Whether `data` on update is a partial patch or the full object: TBD |
| T03 | Delete (tombstone) | R1 at v1 | `push(A, [{opId:"op-3", type:delete, recordId:R1, baseVersion:1}])` then `GET /api/records/R1` and `pull(B, since=0)` | Push: 200, outcome `applied`, version 2. GET: TBD (404 or tombstone) | R1 row still exists: `deleted` true, v2, data unchanged. Pull includes R1 as a tombstone | `operations`: 1 row `applied`, op_type delete<br>`record_versions`: `(R1,2)` with `deleted` true<br>`conflicts`: none |
| T04 | New client initial sync (cursor 0) | R1 at v2 and R2 at v1 (one of them deleted), written by A. Client C freshly registered | 1. `GET /api/clients/me/sync-state` as C<br>2. `pull(C, since=0)`<br>3. `GET /api/clients/me/sync-state` as C | 1. 200, cursor 0<br>2. 200, `changes` contains R1 and R2 (including the tombstone), `hasMore` false<br>3. 200, cursor = `nextCursor` from step 2 | No change to records | `clients` row for C: `last_pull_cursor` = `nextCursor`, `last_pull_at` set<br>No `operations` or `conflicts` rows (pull is a read) |
| T05 | Changes since last sync, with pagination | 5 records created by A (seq s1 < ... < s5). Client C at cursor 0 | 1. `pull(C, since=0, limit=2)`<br>2. `pull(C, since=<nextCursor>, limit=2)`<br>3. `pull(C, since=<nextCursor>, limit=2)`<br>4. A updates record 2<br>5. `pull(C, since=<nextCursor>, limit=2)` | 1. 2 changes, `hasMore` true<br>2. 2 changes, `hasMore` true<br>3. 1 change, `hasMore` false<br>5. 1 change (record 2 at v2), `hasMore` false | Records unchanged except record 2 at v2 | Each change appears exactly once across pages 1-3. Changes are ordered by `change_seq` ascending. C's `last_pull_cursor` advances after each call<br>Default and maximum `limit`: TBD |
| T06 | Same record, different fields: clean merge | R1 at v1. A and B have both pulled v1 | 1. `push(A, [{opId:"a1", type:update, recordId:R1, baseVersion:1, data:{status:"in_progress"}}])`<br>2. `push(B, [{opId:"b1", type:update, recordId:R1, baseVersion:1, data:{assignee:"bob"}}])` | 1. 200, `applied`, v2<br>2. 200, outcome `merged` (TBD, see Q2), v3 | R1 = `{title:"Write spec", status:"in_progress", priority:"medium", assignee:"bob"}`, v3. Same result under both strategies | `operations`: a1 `applied` (1 to 2), b1 `merged` (base 1, result 3)<br>`conflicts`: TBD whether a row is written when no field collided (Q2). If written: base 1, server 2, result 3, `field_decisions` = status from server, assignee from incoming |
| T07 | Same record, same field: strategy decides | R1 at v1. Pulled by A (client priority 1) and B (client priority 5) | Run (a) LWW: B pushes `{opId:"b2", baseVersion:1, data:{title:"Spec v2 (B)"}}` first, then A pushes `{opId:"a2", baseVersion:1, data:{title:"Spec v2 (A)"}}`<br>Run (b) FIELD_PRIORITY: same order on a fresh R1, with `strategy:"FIELD_PRIORITY"` on A's op | First push: `applied`, v2<br>Second push: `conflict_resolved`, v3 in both runs (if a no-op version is not created, see Q5) | (a) LWW: title "Spec v2 (A)" (A arrived later), v3<br>(b) PRIORITY: title "Spec v2 (B)" (B priority 5 > A priority 1). Whether v3 is created when the result equals the server state: TBD (Q5) | `conflicts`: 1 row per run. `strategy` = FIELD_MERGE_LWW / FIELD_PRIORITY. `field_decisions` = `[{field:"title", server:"Spec v2 (B)", incoming:"Spec v2 (A)", winner:incoming/server, reason:...}]`<br>The losing value is stored in the row |
| T08 | Different records: no conflict | R1 and R2 at v1 | `push(A, [{opId:"a3", recordId:R1, baseVersion:1, data:{status:"done"}}])` and `push(B, [{opId:"b3", recordId:R2, baseVersion:1, data:{status:"done"}}])`, sent in parallel | Both 200, `applied` | R1 v2 status "done", R2 v2 status "done" | 2 `operations` rows, both `applied`<br>`conflicts`: none |
| T09 | Stale base version | R1 at v3 (two accepted updates by A after v1: status, then title). B last pulled at v1 | `push(B, [{opId:"b4", type:update, recordId:R1, baseVersion:1, data:{priority:"high"}}])` | 200. Conflict detected because base 1 is not equal to current 3. Outcome `merged` (TBD, Q2), v4 | R1 = A's v3 data + `priority:"high"`, v4 | `operations`: b4 base 1, result 4<br>`conflicts`: TBD per Q2. If written: `base_version` 1, `server_version` 3. The three-way merge must use the v1 data from `record_versions`, not v2 |
| T10 | Duplicate submission | R1 at v1 | 1. `push(A, [{opId:"dup-1", baseVersion:1, data:{status:"done"}}])`<br>2. Send the identical request again<br>3. B updates R1, then A sends `dup-1` a third time | 1. 200, `applied`, v2<br>2. 200, response body identical to step 1 (same outcome field and version 2)<br>3. Still identical to step 1, not the current v3 (fixes plan bug B7) | R1 v2 after step 2, v3 after B's update. The retries change nothing | Exactly one `operations` row for `(A, "dup-1")`. How retries are logged is TBD (Q3, Q4)<br>`record_versions`: no extra row from the retries |
| T11 | Simultaneous requests (concurrency) | R1 at v1. Clients A and B registered | 20 pushes fired together with `Promise.all` (not in sequence). Each is `{opId:"c-<i>", type:update, recordId:R1, baseVersion:1, data:{title:"T-<i>"}}`, i = 1..20, split between A and B. Default strategy | All 20 return 200. Exactly 1 outcome `applied`, exactly 19 outcomes `conflict_resolved` | R1 at v21. Under LWW the final title equals the title of the push with the highest `result_version` | `record_versions` for R1: versions 1..21, contiguous, no gaps or duplicates<br>`operations`: 20 rows, `result_version` values are exactly {2..21}<br>`conflicts`: 19 rows<br>Nothing lost: every "T-i" appears either in a `record_versions` row or as `incoming_data` in a `conflicts` row. See 4.1 |
| T12 | Pull never skips a commit under parallel writers | Empty `tasks` collection. Client C at cursor 0 | Writer loop: N clients push creates/updates in parallel on different records (for example 5 clients x 40 ops). Reader loop: C repeatedly calls `pull(C, since=<last nextCursor>)` while the writers run, then once more after they finish | All pushes 200 `applied`. All pulls 200 | No record changes from the reader | The union of record ids C received equals the set of ids written. For each record, the last version C saw equals its final version. `change_seq` values in each response are strictly increasing. The final pull returns 0 changes. See 4.2 |
| T13 | Audit rows for every attempt | Clean DB | Run a mixed sequence: applied (T02), merged (T06), conflict_resolved (T07), duplicate (T10), invalid op (T16), REJECT strategy if implemented (TBD), then `GET /api/audit` and `GET /api/conflicts` | Each push has the outcome given in its source row. Audit endpoints return 200 | Same as the source rows | Every attempt has an `operations` row with the matching `outcome`, filterable by `recordId`, `clientId` and `outcome`. Every conflict has a `conflicts` row linked to its operation. Logging for duplicate and invalid attempts: TBD (Q3, Q4) |
| T14 | Client reconnects after an offline period | R1 at v1. A and B pulled v1; B's cursor = c0. B goes offline (simply stops calling the API) | 1. A pushes 3 updates to R1 (v2, v3, v4) and creates R2<br>2. B "offline": no requests. Locally edits R1 `assignee:"bob"`<br>3. B reconnects: `push(B, [{opId:"b5", recordId:R1, baseVersion:1, data:{assignee:"bob"}}])`<br>4. `pull(B, since=c0)`<br>5. `GET /api/clients/me/sync-state` as B | 3. 200, `merged` or `conflict_resolved` depending on A's edits (A must not touch `assignee` for a clean merge), v5<br>4. 200: R1 at v5 and R2 at v1<br>5. 200 | R1 = A's v4 data + `assignee:"bob"`, v5. R2 v1 | `operations`: b5 base 1, result 5<br>`clients` row for B: `last_push_at` and `last_pull_at` updated, `last_pull_cursor` = `nextCursor` from step 4<br>Whether sync-state counts "pending conflicts": TBD |
| T15 | Update vs delete; delete vs delete | (a) R1 at v1, pulled by A and B<br>(b) Fresh R1 at v1, pulled by A and B | (a1) A: `delete R1 base 1`, then B: `update R1 base 1 {title:"X"}`<br>(a2) Reverse order on a fresh R1: B updates first, then A deletes with base 1<br>(b) A: `delete R1 base 1`, then B: `delete R1 base 1` | (a1) A `applied` v2; B conflict, outcome `conflict_resolved` (TBD), delete wins<br>(a2) B `applied` v2; A conflict, delete wins<br>(b) A `applied` v2; B: outcome and version TBD (Q6) | (a1) R1 `deleted` true, title not "X". Version TBD (Q5)<br>(a2) R1 `deleted` true, v3<br>(b) R1 `deleted` true, v2 if delete-vs-delete does not bump (Q6) | (a1, a2) `conflicts`: 1 row, losing update in `incoming_data` or `server_data`, `field_decisions`/reason shows delete won<br>(b) No new `record_versions` row for B's delete if idempotent. Whether a `conflicts` row is written: TBD |
| T16 | Invalid payloads; missing or wrong API key | R1 at v1. Client A exists | Invalid payloads:<br>(1) nested object in `data`, e.g. `{title:{x:1}}`<br>(2) missing `operationId`<br>(3) unknown `type`, e.g. "upsert"<br>(4) negative or non-integer `baseVersion`<br>(5) `operations` not an array / empty<br>(6) body over the size limit<br>(7) update on an unknown recordId<br>Auth:<br>(8) no `Authorization` header<br>(9) wrong API key<br>(10) valid key for a different client used with another client's `clientId` (TBD whether any route accepts a clientId) | (1)-(5) 400 with `{success:false, error:{code, message, details}}`, or a per-op outcome `invalid` inside a 200 batch (TBD, Q7)<br>(6) 413<br>(7) 404 or per-op `invalid` (TBD)<br>(8), (9) 401 | R1 unchanged at v1 | No `record_versions` or `conflicts` rows<br>`operations` rows with outcome `invalid`: TBD (Q4, Q7)<br>401 requests: no `operations` rows (no authenticated client) |

## 4. Detail notes for the concurrency tests

### 4.1 T11 - 20 parallel pushes on the same base

Requirements for the test to be meaningful:

1. Requests must really overlap. Build all 20 Supertest requests first, then `await Promise.all(...)`.
   A `for` loop with `await` inside is sequential and does not test the row lock.
2. The DB pool size must be large enough for real parallelism (at least 20 connections or close to
   it). Pool configuration: TBD.
3. Each push uses a unique `operationId`, so idempotency does not collapse them.

Assertions:

1. `outcome` counts: `applied` = 1, `conflict_resolved` = 19, everything else = 0.
2. `SELECT version FROM record_versions WHERE record_id = R1 ORDER BY version` returns exactly 1..21.
3. The set of `result_version` across the 20 responses is exactly {2, ..., 21}.
4. `records.version` for R1 = 21.
5. For each i in 1..20, "T-i" is found in at least one of: `record_versions.data.title`,
   `conflicts.incoming_data.title`, `conflicts.server_data.title`.
6. `conflicts` has 19 rows for R1, each with `base_version` 1.
7. Under FIELD_MERGE_LWW, the final title equals the `title` sent by the op whose
   `result_version` is 21.

Repeat the test at least 3 times in CI to catch flaky ordering. The repeat count is TBD.

### 4.2 T12 - change feed under parallel writers

This test targets the out-of-order commit trap described in PLAN D4: transaction with seq 11 commits
before transaction with seq 10, a reader stores cursor 11 and never sees 10.

Procedure:

1. Start W writer tasks (for example W = 5, 40 ops each) pushing to distinct records, without
   awaiting each other.
2. Concurrently, a reader loop calls `pull(C, since=cursor)`, stores `nextCursor`, and records every
   `(recordId, version, change_seq)` it receives. It continues until all writers finish, then does
   one final pull.
3. Assertions:
   - The set of record ids received equals the set of ids the writers created.
   - For each record, the highest version received equals `records.version`.
   - Within each response, `change_seq` is strictly increasing.
   - No `change_seq` returned is less than or equal to the cursor that was sent.
   - The final pull returns 0 changes and `hasMore` false.

A green run does not prove the absence of the bug. To check that the test can detect it, run it once
with the advisory lock disabled (a test-only flag, TBD) and confirm it fails at least sometimes.

## 5. Traceability to the six requirements

| Requirement (PLAN section 0) | Scenarios |
|---|---|
| 1. CREATE, UPDATE, DELETE from multiple clients | T01, T02, T03, T08 |
| 2. Version per record and per-client sync state | T02, T04, T05, T11, T14 |
| 3. Conflict detection | T06, T07, T09, T11, T15 |
| 4. Conflict resolution strategy | T06, T07, T15 (both strategies in T07) |
| 5. Sync API, changes since last sync | T04, T05, T12, T14 |
| 6. Audit history of updates and conflicts | T11, T13, T15 |
| Nice to have: idempotency | T10 |
| Security / validation | T16 |

## 6. Open questions

These are gaps in PLAN.md that affect expected results. Each must be answered before the
corresponding test is written.

| # | Question | Affects |
|---|---|---|
| Q1 | PLAN section 6 lists 15 rows but refers to "16 scenarios". This catalogue splits auth into T16 with invalid payloads and counts update-vs-delete and delete-vs-delete as one row (T15). Is that the intended split? | All |
| Q2 | What is the difference between outcomes `merged` and `conflict_resolved`? Assumption used here: `merged` = base was stale but no field collided; `conflict_resolved` = at least one field was decided by the strategy. Is a `conflicts` row written for a `merged` push? | T06, T09, T14 |
| Q3 | Duplicate retry: D9 says the stored response is returned verbatim (so it still says `applied`), but the outcome enum also has `duplicate`. Which one does the client see? | T10, T13 |
| Q4 | `operations` has `unique (client_id, operation_id)`, so a retry cannot insert a second row with the same id. Where is a duplicate attempt logged, if at all? Same question for invalid ops that never pass validation. | T10, T13, T16 |
| Q5 | If conflict resolution produces data equal to the current server state (server side wins every collision), is a new version created? PLAN B3 calls phantom versions a bug, but T11 expects versions 1..21. | T07(b), T15(a1) |
| Q6 | Delete vs delete: does the second delete return `applied`, `duplicate` or another outcome, and does it bump the version? | T15(b) |
| Q7 | Is an invalid op inside a push batch a 400 for the whole request, or a per-op `invalid` outcome while valid ops in the same batch still apply? | T16 |
| Q8 | Is update `data` a partial patch (only changed fields) or the full field set? This changes how "changed on one side" is computed in the merge. | T02, T06, T09 |
| Q9 | Update on a record that is already deleted, with a current baseVersion: is it rejected, a conflict where delete wins, or an undelete? | T15 |
| Q10 | What does `GET /api/records/:id` return for a tombstone: 404, or 200 with `deleted` true? | T03 |
| Q11 | How is a client's `priority` set (registration body, admin call, seed only)? | T07, fixtures |
| Q12 | Default and maximum `limit` for pull, and the request body size limit for 413. | T05, T16 |
| Q13 | Is the strategy chosen per op, per push request, or only by server env in the tests? | T07 |
