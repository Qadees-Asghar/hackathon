# SyncGuard - Phase 1 Audit and Technical Plan

Status: APPROVED (2026-12-09) - recommendation B. No code has been written yet.
Target repository: `Qadees-Asghar/hackathon` (currently empty: LICENSE + README).
Audited repository: `Qadees-Asghar/collab-doc-editor` (fork of `vc-vishva/collab-doc-editor`, 23 commits).

---

## 0. What the judges actually asked for

Source: CloudForge Problem Statements PDF, page 7 (SyncGuard) and page 2 (format).

Mandatory:

1. Client updates - CREATE, UPDATE, DELETE from multiple clients.
2. Version tracking - version or timestamp per record, AND per-client sync state.
3. Conflict detection - two clients submitting changes based on the same older version.
4. Conflict resolution - at least one clear strategy (LWW or Field-Level Priority).
5. Sync API - clients request changes since their last synchronization point.
6. Audit history - history of updates AND conflict outcomes.

Nice to have: second strategy, idempotency keys, Swagger/Postman, unit tests + architecture design.

Submission (page 2): GitHub repo, README with build/run instructions, API examples with
cURL or Postman including setup/sample data. "Teams must be able to explain and
demonstrate their implementation." No judging-criteria rubric is printed in the PDF.

Observations that shape the plan:

- It is a **backend** challenge. The PDF never asks for a UI. A UI is a demo aid, not a requirement.
- "Real-time" is in the title only; no requirement demands push notifications. Pull-based
  sync fully satisfies the spec. Live notifications are a cheap optional extra.
- "Since their last synchronization point" implies a **cursor across all records**, not per record.
- "Track client sync state" means the server must store something per client, not just per record.

---

## 1. Repository audit (collab-doc-editor)

Verified by reading source and running it, not by reading the README.
Backend `npm ci` + `tsc --noEmit` pass; `jest` passes 9/9 tests (2 suites, both pure unit tests).
Frontend was not built (not needed for the decision).

### 1.1 Stack

| Area | What is there | Files |
|---|---|---|
| Backend | Express 4 + TypeScript, feature folders (dto/repository/service/controller/routes) | `backend/src/features/*` |
| DB | PostgreSQL 16 via TypeORM, hand-written migration, `synchronize=false` | `backend/src/migrations/1712000000000-InitialSchema.ts` |
| Validation | Zod on every route | `backend/src/middlewares/validate.ts`, `*.dto.ts` |
| Auth | JWT access + rotating refresh token, bcrypt, user accounts | `backend/src/features/auth/*` |
| AuthZ | Per-document roles owner/editor/viewer | `backend/src/features/documents/access.service.ts` |
| Realtime | Socket.IO rooms per document, relays ops, no persistence | `backend/src/realtime/socket-server.ts` |
| Frontend | Next.js 16, Tiptap rich-text editor, Dexie (IndexedDB) offline store, Zustand | `frontend/src/*` |
| AI | Groq/Gemini summarize/rewrite | `backend/src/features/ai/*`, `frontend/src/features/ai/*` |
| Tests | 9 unit tests (conflict resolver, diff util). No integration, no concurrency tests | `backend/tests/*` |
| Infra | docker-compose (Postgres only), backend Dockerfile, GitHub Actions CI | root |
| API docs | None (no Swagger, no Postman) | - |

### 1.2 Requirement-to-code comparison

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | CREATE/UPDATE/DELETE from multiple clients | PARTIALLY IMPLEMENTED | REST CRUD exists (`document.service.ts`). Sync push accepts a `create` type but cannot create: `lockDocument` throws NotFound for a new id (`sync.service.ts:148-157`). Only "documents" (title + rich-text JSON), not generic records. |
| 2a | Version per record | IMPLEMENTED | `documents.version` integer, incremented on every write (`sync.service.ts:125`, `document.service.ts:84`). |
| 2b | Per-client sync state | MISSING | No client/device concept at all; only users. Nothing stores a client's last sync point. |
| 3 | Conflict detection | PARTIALLY IMPLEMENTED | Sync push compares `baseVersion` to current version under a row lock (correct). REST `PATCH` compares outside any lock/transaction (race, see bug B6). |
| 4 | Conflict resolution | PARTIALLY IMPLEMENTED | Whole-document LWW (`conflict-resolver.ts`). Compares a client clock to the server DB clock and has a meaningless tie-break (bug B1). No field-level strategy: the whole Tiptap JSON is one value. |
| 5 | Sync API (changes since last sync) | PARTIALLY IMPLEMENTED | `GET /sync/:id/pull?sinceSequence=` exists but the sequence is **per document** (`sync.repository.ts:14-32`). A client cannot ask "what changed anywhere since I last synced". Returns raw incoming payloads, including ones that lost (bug B2). |
| 6 | Audit history | PARTIALLY IMPLEMENTED | `sync_operations` logs incoming ops; on conflict the loser is saved as a version snapshot with a text label (`sync.service.ts:109-121`). No structured conflict record: no strategy, no both-sides, no outcome field, nothing for rejected/duplicate attempts. |
| N1 | Second strategy | MISSING | - |
| N2 | Idempotency keys | IMPLEMENTED (with flaw) | Unique `operationId` + in-transaction check (`sync.service.ts:80-90`, migration line 129). Duplicate returns the *current* version, not the originally recorded result (B7). |
| N3 | Swagger/Postman | MISSING | - |
| N4 | Unit tests | PARTIALLY IMPLEMENTED | Resolver + diff only. |
| N5 | Architecture design | PARTIALLY IMPLEMENTED | README prose only, written for a different assignment ("House of Edtech"). |

### 1.3 Bugs and technical debt found

| ID | Problem | Where | Impact for SyncGuard |
|---|---|---|---|
| B1 | LWW compares `clientUpdatedAt` (client clock) with `doc.updatedAt` (server DB clock). Tie-break compares `operationId` to the string `"v<version>"`, which is arbitrary. | `conflict-resolver.ts:59-62, 89-91` | Outcome depends on clock skew between a laptop and the DB. Not explainable to judges. |
| B2 | When the server wins a conflict, the losing client's payload is still stored in `sync_operations` as if applied. `pull` returns these ops. | `sync.service.ts:128-138`, `sync.repository.ts:24` | A client replaying the op log would apply the losing change and diverge. |
| B3 | Version is bumped even when the server wins and nothing changes. DELETE sets `deleted` but conflict logic ignores deletes. | `sync.service.ts:123-126` | Phantom versions; undefined update-vs-delete behaviour. |
| B4 | Sync sequence is per document; no global change feed; no client cursor stored. | `sync.repository.ts:14-32` | Requirement 5 and 2b not met as written. |
| B5 | Sync cannot create records. | `sync.service.ts:148-157` | Offline-created records cannot sync. |
| B6 | REST update checks `baseVersion` then saves without a lock or transaction (check-then-act). | `document.service.ts:63-86` | Two simultaneous PATCHes with the same base both succeed: the exact lost update SyncGuard must prevent. |
| B7 | Duplicate op returns current version, not the stored original result. | `sync.service.ts:83-90` | Retried request gets a different answer than the first. |
| B8 | Frontend never advances `baseVersionRef` after a successful push. | `frontend/.../use-document-editor.ts:79-92` | Every later edit in the same session is sent with a stale base, so the client conflicts with itself; LWW hides it but the audit would be full of fake conflicts. |
| B9 | Conflict audit is a free-text label on a snapshot. | `sync.service.ts:110-120` | Cannot answer "show all conflicts, who, which strategy, result". |

Good patterns worth keeping: pessimistic row lock inside a transaction for push, unique-index idempotency,
Zod env validation that fails fast, central error handler with typed errors, thin controllers.

### 1.4 Features that are noise for this challenge

Tiptap editor, AI panel (Groq/Gemini), document sharing and roles, version-compare LCS diff,
refresh-token rotation, Next.js app shell. Roughly 60 to 70 percent of the code. Keeping it costs
setup time (Next 16, AI keys) and confuses the demo.

### 1.5 Recommendation: B - reuse selected components only

Build SyncGuard in the `hackathon` repo, copying the proven backend skeleton from the fork and
rewriting the sync core.

Why not A (use the fork as-is with modifications):
- The domain is a rich-text editor. Records are one opaque JSON blob, so field-level conflict
  handling - the most demonstrable part of this challenge - cannot be shown.
- Four of the six requirements are only partial, and the two central pieces (global change feed,
  per-client sync state) need schema redesign anyway.
- Several bugs (B1, B2, B6) sit exactly where judges will poke.

Why not C (from scratch):
- The Express/TypeORM/Zod skeleton, error handling, env validation, lock-in-transaction and
  idempotency patterns are good and already compile. Rewriting them is wasted hours.

License note: the upstream repo has no LICENSE file. Team decision (2026-12-09): reuse the code
from our fork; credit the original author (`vc-vishva/collab-doc-editor`) in the README.

What we copy (adapted, with attribution in README):
`config/env.ts`, `config/data-source.ts`, `common/errors/*`, `common/utils/*`,
`middlewares/validate.ts`, `middlewares/error-handler.ts`, `app.ts`/`server.ts` shape,
`docker-compose.yml`, `Dockerfile`, CI workflow, Jest config.

What we do NOT copy: auth (replace with simple client API keys), documents, versions, AI,
realtime (re-add later only if time allows), the whole frontend.

---

## 2. Brainstorm - decisions with options

These are the choices that matter. My recommendation is marked; push back on any of them.

### D1. What is a "client"?
- (a) A logged-in user (fork's model).
- **(b, recommended) A device/client registered with an id + API key.** The problem is about
  devices going offline. Per-client sync state then has an obvious home. Two browser tabs can be
  "Laptop A" and "Phone B" in the demo. Auth = `Authorization: Bearer <client api key>`.

### D2. What is a "record"?
- (a) Fixed schema (e.g. a `Task` with title/status/priority).
- (b) Free JSON.
- **(c, recommended) Generic record = `collection` + flat JSON object of fields**, validated as
  "flat object of string/number/boolean/null". Generic enough to be a real sync engine, flat enough
  that field-level merge is easy to reason about. Demo uses a `tasks` or `contacts` collection.

### D3. Versioning
- **Integer `version` per record, incremented on every accepted change** (needed for conflict
  detection), plus a **global monotonic `change_seq`** (Postgres sequence) stamped on the record
  at each change (needed for "changes since"). Timestamps alone are rejected as a version source:
  clock skew between devices makes them unsafe.

### D4. Change feed and the out-of-order-commit trap
`pull?since=cursor` returns records with `change_seq > cursor`. Trap: two transactions grab seq 10
and 11; 11 commits first; a client pulls, gets 11, stores cursor 11, and never sees 10.
Options:
- **(recommended) Serialise the commit section with `pg_advisory_xact_lock`** around seq
  allocation. Trivial, correct, fine at hackathon scale; document the throughput limit.
- Alternative: pull only up to a "safe watermark". More complex; mention as future work.
This is a strong talking point for judges because most teams will miss it.

### D5. Conflict detection
Inside one transaction: `SELECT ... FOR UPDATE` the record, compare `baseVersion` to `version`.
Equal -> fast-forward. Different -> conflict. The DB lock, not the frontend, guarantees that two
simultaneous requests with the same base cannot both fast-forward.

### D6. Resolution strategy (configurable, never mixed silently)
Store every version's data in `record_versions`, so the server knows what the client's base looked
like. That enables a **three-way merge**, which is the cleanest story:

- **Strategy 1 - FIELD_MERGE_LWW (recommended default).** Compare base -> server and base -> incoming
  per field. Fields changed on only one side merge automatically. Fields changed on both sides
  ("true collisions") are decided by latest write, where "latest" = **server arrival order**
  (the later-arriving write wins), with the losing value kept in the conflict record. Using arrival
  order avoids trusting device clocks; we document that limitation openly.
- **Strategy 2 - FIELD_PRIORITY.** Same merge, but true collisions are decided by client priority
  (each client has a `priority` integer, e.g. "admin console" beats "mobile"), optionally overridden
  per field via config (e.g. `status` owned by the manager client). Tie -> fall back to LWW.
- **Strategy 3 (optional, cheap) - REJECT.** Return 409 with server state; client must rebase.
  Useful to show the difference and as a baseline.

Strategy selected per request (`strategy` field) with a server default from env, and recorded in the
audit for every conflict.

### D7. Delete semantics
Soft delete (tombstone row, `deleted=true`, still versioned and still in the change feed, so offline
clients learn about it). Update-vs-delete conflict: **delete wins**, the losing edit is kept in the
conflict record. Delete-vs-delete: idempotent. Update on an already-deleted record with an old base:
conflict, delete still wins. Easy to explain; documented in CONFLICT_RESOLUTION.md.

### D8. Create semantics
Client generates the record UUID offline. Create on an id that already exists with the same
`operationId` -> duplicate (idempotent). Different operation -> treated as an update with base 0,
so it goes through conflict resolution instead of erroring.

### D9. Idempotency
`(client_id, operation_id)` unique. The stored result is returned verbatim on retry (fixes B7).
Single-op REST endpoints accept an `Idempotency-Key` header mapped to the same table.

### D10. Demo surface
- **Scripted demo (`npm run demo`)**: runs the A/B offline scenario over HTTP and prints each step.
  Reproducible, works even if the UI breaks on stage.
- **Small web UI**: two side-by-side client panels, each with its own local copy, an
  "offline" toggle, edit form, Push, Pull, plus a conflict/audit timeline. Built with Vite + React
  (no Next.js; nothing to server-render). Talks only to the public API.
- **Postman collection + cURL script** (explicit submission requirement).

### D11. Real-time
Optional. If time allows: after commit, broadcast `changes-available {cursor}` over Socket.IO or SSE;
clients react by pulling. Correctness never depends on it.

---

## 3. Proposed architecture

Modular monolith. One Node process, one Postgres.

```mermaid
flowchart LR
  A[Client A] -->|push / pull| API
  B[Client B] -->|push / pull| API
  UI[Demo UI] -->|same public API| API
  subgraph Server[SyncGuard - Express + TypeScript]
    API[Routes + Zod validation + client auth] --> SYNC[Sync service]
    SYNC --> ENG[Conflict engine - pure functions]
    SYNC --> REPO[(Repositories)]
    SYNC --> AUD[Audit writer]
  end
  REPO --> PG[(PostgreSQL)]
  AUD --> PG
```

Planned layout in `hackathon`:

```
backend/
  src/
    config/          env, data-source, constants          (copied + trimmed)
    common/          errors, api-response, async-handler   (copied)
    middlewares/     client-auth, validate, error-handler
    modules/
      clients/       register, auth, sync state
      records/       read endpoints, single-op write endpoints
      sync/          push, pull, status (orchestration, transactions)
      conflict/      merge.ts, strategies/*.ts  (PURE, no DB - easy to unit test)
      audit/         audit log + conflicts queries
    migrations/
    app.ts, server.ts
  tests/
    unit/            conflict engine
    integration/     API + real Postgres, incl. concurrency
  scripts/           demo.ts, seed.ts
frontend/            Vite + React demo UI
docs/                ARCHITECTURE, DATABASE, API_DOCUMENTATION, CONFLICT_RESOLUTION, TESTING ...
postman/             collection + environment
docker-compose.yml   postgres (+ optional api)
```

---

## 4. Database schema (draft)

```
clients
  id uuid pk, name text, api_key_hash text, priority int default 0,
  last_pull_cursor bigint default 0, last_push_at timestamptz, last_pull_at timestamptz,
  created_at timestamptz

records                         -- current state, one row per record
  id uuid pk (client-generated allowed), collection text,
  data jsonb, version int, deleted bool default false,
  change_seq bigint (global, indexed), updated_by_client_id fk clients,
  created_at, updated_at

record_versions                 -- full history, one row per accepted version
  record_id fk, version int, data jsonb, deleted bool, op_type,
  client_id fk, change_seq bigint, created_at
  pk (record_id, version)

operations                      -- every push attempt; idempotency + audit trail
  id uuid pk, client_id fk, operation_id text, record_id, op_type,
  base_version int, payload jsonb, strategy text,
  outcome enum(applied, merged, conflict_resolved, rejected, duplicate, invalid),
  result_version int, response jsonb, created_at
  unique (client_id, operation_id)

conflicts                       -- one row per detected conflict
  id uuid pk, operation_fk, record_id, client_id,
  base_version int, server_version int, result_version int, strategy text,
  base_data jsonb, server_data jsonb, incoming_data jsonb, result_data jsonb,
  field_decisions jsonb   -- [{field, server, incoming, winner, reason}]
  created_at
```

Audit history = `operations` + `conflicts` + `record_versions`. No separate audit table needed;
`GET /audit` joins them.

---

## 5. API plan (draft, freeze after review)

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/clients` | Register a client, returns `{clientId, apiKey}` once |
| GET | `/api/clients/me/sync-state` | This client's cursor, last push/pull, pending conflicts |
| GET | `/api/records?collection=` | List current records |
| GET | `/api/records/:id` | One record with version |
| GET | `/api/records/:id/history` | All versions of a record |
| POST | `/api/records` | Create (single op, `Idempotency-Key` header) |
| PUT | `/api/records/:id` | Update with `baseVersion` |
| DELETE | `/api/records/:id?baseVersion=` | Delete |
| POST | `/api/sync/push` | Batch of ops: `{operations:[{operationId, type, recordId, collection, baseVersion, data, strategy?}]}` |
| GET | `/api/sync/pull?since=&limit=` | `{changes:[record states incl. tombstones], nextCursor, hasMore}`; stores cursor for client |
| GET | `/api/audit?recordId=&clientId=&outcome=` | Operation history |
| GET | `/api/conflicts?recordId=` | Conflict records with per-field decisions |
| GET | `/health` | Liveness + DB check |
| GET | `/docs` | Swagger UI |

Single-op endpoints are thin wrappers over the same sync service as push (no duplicated logic).
Push result per op: `{operationId, outcome, recordId, version, record, conflict?}`.

Error model (from the fork): `{success:false, error:{code, message, details}}`; 400 validation,
401 bad key, 404 unknown record, 409 only for REJECT strategy, 413 oversized, 429 rate limit.

---

## 6. Testing and demonstration plan

Jest + Supertest against a real Postgres (separate test DB in docker-compose). Unit tests for the pure
conflict engine; integration tests for everything below. The 16 required scenarios map to:

| Scenario | Type |
|---|---|
| create / update / delete | integration |
| new client initial sync (cursor 0) | integration |
| changes since last sync, pagination | integration |
| same record, different fields -> clean merge | unit + integration |
| same record, same field -> strategy decides | unit + integration |
| different records -> no conflict | integration |
| stale base version | integration |
| duplicate submission (same operationId) returns identical response | integration |
| **simultaneous requests**: 20 parallel pushes on the same base -> exactly 1 fast-forward, 19 conflicts, versions contiguous 1..21, no lost data | integration (real parallelism via `Promise.all`, not sequential) |
| change feed never skips a commit under parallel writers | integration |
| audit rows for every attempt | integration |
| client reconnects after offline period | integration |
| update vs delete, delete vs delete | unit + integration |
| invalid payloads | integration |
| missing / wrong API key | integration |

Demo script (stage, about 3 minutes): register Laptop A and Phone B -> both pull record v1 -> both go
offline -> A edits `title`, B edits `title` and `priority` -> A reconnects, push accepted (v2) ->
B reconnects, push detected stale (base 1 vs 2) -> field merge: `priority` from B merges cleanly,
`title` collision resolved per strategy -> v3 -> A pulls and converges -> show conflict record and
history. Then rerun with FIELD_PRIORITY to show a different outcome from the same inputs.

---

## 7. Team split and parallel work

Ownership by folder, so nobody edits the same files at the same time.

| Dev | Owns | Folders |
|---|---|---|
| Dev 1 | Demo UI | `frontend/` |
| Dev 2 | API layer: clients, records endpoints, auth middleware, Swagger | `backend/src/modules/clients`, `records`, `middlewares`, `docs/API_DOCUMENTATION.md` |
| Dev 3 (Claude + lead) | Schema, migrations, sync service, conflict engine, audit | `backend/src/modules/sync`, `conflict`, `audit`, `migrations` |
| Dev 4 - **Huzefa** (`hozaifa-ali`) | Tests, Postman, demo script, docs, deployment | `backend/tests/integration`, `postman/`, `scripts/`, `docs/` (except PLAN.md), deploy config |

**Work a member can start right now, without waiting for any code:**

1. **Test scenario catalogue (Dev 4).** Write `docs/TESTING.md` as a table: scenario, setup,
   request, expected result, for all 16 cases above. Becomes the spec for the integration tests.
2. **Conflict examples (Dev 4 or Dev 2).** Hand-work 8 to 10 concrete before/after examples for
   both strategies (including update-vs-delete). Becomes `docs/CONFLICT_RESOLUTION.md` and doubles
   as unit-test fixtures.
3. **Environment setup on every laptop (everyone, 30 min).** Docker Desktop + Postgres from the
   fork's `docker-compose.yml`, Node 22. Kills "works on my machine" before it matters.
4. **Deployment spike (Dev 4).** Pick host (Render or Railway for the API, Neon for Postgres),
   deploy a hello-world Express app with a DB health check. Proves the pipeline early.
5. **Demo UI skeleton (Dev 1).** Vite + React, two client panels, offline toggle, local state per
   panel, against mocked responses shaped like the API table in section 5. Swap mocks for real calls
   after the contract is frozen.
6. **Pitch and demo narrative (anyone).** Slides: problem, architecture diagram, the D4 change-feed
   trap, live demo, test evidence. Judges score explanation explicitly.

### 7.1 Assigned now: Huzefa (Dev 4)

Huzefa starts immediately on items that need no backend code. Work on your own branch
(e.g. `docs/testing-catalogue`), open a PR to `main`, do not edit `backend/src/`.

1. **`docs/TESTING.md` - test scenario catalogue.** One row per scenario from section 6
   (all 16): name, setup state, request(s), expected status/outcome, expected record version,
   expected audit/conflict rows. Use the API shapes in section 5; mark anything unclear as
   `TBD` instead of guessing. This becomes the spec for the integration tests.
2. **`docs/CONFLICT_RESOLUTION.md` - worked examples.** 8 to 10 examples using a `tasks` record
   (title, status, priority, assignee): base state, Client A change, Client B change, result under
   FIELD_MERGE_LWW and under FIELD_PRIORITY. Must include: different fields, same field, both
   sides set the same value, update vs delete, delete vs delete, create with an existing id.
   These become unit-test fixtures.
3. **Deployment spike.** Free Postgres on Neon + API host on Render or Railway. Deploy a
   hello-world Express app with `GET /health` that runs `SELECT 1`. Write the steps and the
   env vars needed into `docs/DEPLOYMENT.md`. Never commit credentials; use `.env.example`.
4. After the contract is frozen: Postman collection in `postman/`, then integration tests.

Done means: PR open, files render on GitHub, Qadees/Claude reviewed.

**Blocking dependency:** API contract + DB schema (sections 4 and 5) must be frozen first. That is my
first deliverable after you approve this plan. After that, all four streams run in parallel.

Integration checkpoints:
- CP1: schema migrated, push/pull fast-forward path works via cURL.
- CP2: conflict detection + both strategies + audit, unit-tested.
- CP3: concurrency integration test green; UI wired to real API.
- CP4: docs, Postman, demo script, deployed URL; full rehearsal.

---

## 8. Roadmap (order follows the brief's priorities)

1. Scaffold `hackathon` repo from fork skeleton; docker-compose; CI. Freeze contract.
2. Clients + records + push/pull fast-forward path + global change feed + cursor.
3. Conflict detection + FIELD_MERGE_LWW + conflict records + audit endpoints.
4. Integration + concurrency tests.
5. Demo script, Postman, cURL examples, README.
6. UI wired to API.
7. FIELD_PRIORITY strategy, Swagger, Socket.IO/SSE notification, deploy.

Each step ends with: tests green, pushed on a feature branch, PR reviewed, merged to main.

---

## 9. Risks

| Risk | Mitigation |
|---|---|
| Time: unknown deadline | Strict priority order; mandatory six done before any UI polish. |
| Teammate laptops cannot run Docker | Fall back to a free hosted Postgres (Neon) per developer. |
| Out-of-order commits skip changes in pull | Advisory lock (D4) + a test that proves it. |
| Clock-skew LWW looks wrong on stage | Use server arrival order, document it (D6). |
| Merge conflicts between four devs | Folder ownership (section 7), small PRs, frozen contract. |
| Scope creep from the fork (AI, editor) | Not copied at all. |
| License of reused code | Check fork LICENSE before copying; credit original author in README. |
| Demo failure on stage | Scripted CLI demo + recorded backup video. |

---

## 10. Open questions for the team

1. Deadline and hackathon duration (hours remaining)?
2. Comfortable with TypeScript + Express + Postgres for everyone? (Recommended, since it is reused.)
3. ~~Approve recommendation B~~ - approved 2026-12-09.
4. Default strategy: FIELD_MERGE_LWW with FIELD_PRIORITY as second - agree?
5. Demo collection: tasks (title, status, priority, assignee) or contacts? Tasks shows field
   ownership naturally (manager owns `priority`).
6. Dev 4 is Huzefa. Who are Dev 1 and Dev 2? (Repo collaborators: `abubakkkar`, `Imbasit8600`.)
