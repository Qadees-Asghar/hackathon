# SyncGuard.

Real-time data synchronization engine - Cloud Forge AI Hackathon '26 (UET Lahore).

Several clients (devices or services) create, update and delete records, sometimes while offline.
SyncGuard versions every record, detects when a client submits a change based on an outdated
version, resolves the conflict with a documented strategy, lets clients pull everything that changed
since their last sync, and keeps a full audit history of updates and conflict outcomes.

**Live (Vercel + Neon):** API https://syncguard-api.vercel.app/api | two-device demo https://syncguard-api.vercel.app/demo/ | Swagger https://syncguard-api.vercel.app/api/docs

First request after idle may take a few seconds while the serverless function and Neon wake up.

## Team Dedsec

| Member | GitHub |
|---|---|
| Abu Bakar (team leader) | [@abubakkkar](https://github.com/abubakkkar) |
| Qadees Asghar | [@Qadees-Asghar](https://github.com/Qadees-Asghar) |
| Muhammad Hozaifa Ali | [@hozaifa-ali](https://github.com/hozaifa-ali) |
| Abdul Basit | [@Imbasit8600](https://github.com/Imbasit8600) |

## How SyncGuard meets the challenge

| # | Requirement | How | Where (code / proof) |
|---|---|---|---|
| 1 | Create, update, delete from multiple clients | Clients register and get an API key; each operation is tagged with its client. Offline batches via `POST /sync/push`, single ops via `/records` | `modules/clients`, `modules/sync/sync.service.ts`; `tests/integration/records.test.ts` |
| 2 | Version per record + client sync state | Integer `version` per record (+1 per change), full snapshot per version; per-client `lastPullCursor`, `lastPushAt`, `changesBehind` | `GET /clients/me`, `GET /records/:id/history`; `tests/integration/clients.test.ts` |
| 3 | Detect changes based on the same older version | Each write locks the row and compares `baseVersion` with the current version inside one transaction | `sync.service.ts` (`decide`); 20 parallel stale writers in `tests/integration/sync.test.ts` |
| 4 | Clear conflict strategy | Default **FIELD_MERGE_LWW**: three-way field merge, same-field collision goes to the later arrival at the server (no device clocks). Second: **FIELD_PRIORITY** (per-field writer priority). Third: **REJECT** | `modules/conflict/resolve.ts` (pure); 21 unit tests; [docs/CONFLICT_RESOLUTION.md](docs/CONFLICT_RESOLUTION.md) |
| 5 | Sync API: changes since last sync point | `GET /sync/pull`: global change cursor, paging, tombstones; never skips a committed change (writes serialised by an advisory lock) | concurrent puller test in `sync.test.ts` |
| 6 | Audit history of updates and conflict outcomes | Every operation (any outcome) in `operations`; every conflict with base/server/incoming/result and per-field decisions in `conflicts` | `GET /audit`, `GET /conflicts`; `tests/integration/resolution.test.ts` |

Nice-to-haves: second (and third) strategy, idempotency keys (`operationId` / `Idempotency-Key`,
retry-safe), Swagger UI, Postman collection, 90 automated tests against real PostgreSQL, CI on every PR.

## Architecture

```mermaid
flowchart LR
  A[Laptop A] -- push/pull --> API
  B[Phone B] -- push/pull --> API
  subgraph API[SyncGuard API - Express + TypeScript]
    R[routes + Zod validation] --> S[sync engine<br/>1 transaction per op]
    S --> C[conflict engine<br/>pure three-way merge]
  end
  S -- advisory lock, SELECT FOR UPDATE --> DB[(PostgreSQL)]
  DB --- T1[records<br/>current state + change_seq]
  DB --- T2[record_versions<br/>every version]
  DB --- T3[operations<br/>audit + idempotency]
  DB --- T4[conflicts<br/>all three versions + decisions]
```

One operation = one transaction: lock, idempotency check, version compare, resolve, then write the
record, its version snapshot, the audit row and the conflict row together. Details:
[docs/DATABASE.md](docs/DATABASE.md), design decisions: [docs/PLAN.md](docs/PLAN.md).

## Status

| Phase | Scope | State |
|---|---|---|
| 0 | Audit and plan | Done - [docs/PLAN.md](docs/PLAN.md) |
| 1 | Backend skeleton, schema, frozen API contract | Done |
| 2 | Clients + API keys, records CRUD, push/pull, change feed, conflict detection | Done |
| 3 | Resolution strategies (field merge, priority), audit and history endpoints | Done |
| 4 | Swagger UI, Postman collection, cURL examples, demo script | Done |
| 5 | Deployment: live on Vercel + Neon (`backend/vercel.json`); Render blueprint kept as an alternative, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Done, live |
| 6 | Submission polish: requirement map, architecture | Done |
| 7 | Demo UI: React app in `frontend/` (Hozaifa) plus a no-build fallback at `/demo` | Done |

The API is specified in [docs/API_CONTRACT.md](docs/API_CONTRACT.md); conflict rules in
[docs/CONFLICT_RESOLUTION.md](docs/CONFLICT_RESOLUTION.md). Per-phase work logs and handoffs:
[docs/phases/](docs/phases/README.md).

## Stack

Node.js 22, TypeScript, Express, PostgreSQL, TypeORM (migrations only), Zod validation, Jest + Supertest.

## Quick start

Prerequisites: Node.js 22+, Docker Desktop.

```bash
docker compose up -d                 # Postgres with databases syncguard + syncguard_test
cd backend
cp .env.example .env
npm install
npm run migration:run                # create the schema
npm run dev                          # http://localhost:4000/api/health
```

Port 5432 already in use? Start Postgres on another port and point the backend at it:

```bash
SYNCGUARD_DB_PORT=5433 docker compose up -d    # then set DB_PORT=5433 in backend/.env
```

## Try it

With the server running:

| What | How |
|---|---|
| Sample/seed data | `node scripts/seed.mjs` (two clients, five sample tasks; pass a URL for a deployed API) |
| Full demo app (React, Hozaifa) | `cd frontend && npm ci && npm run dev`, open http://localhost:5173 (see [frontend/README.md](frontend/README.md)) |
| Two-device demo in the browser | open http://localhost:4000/demo (go offline on both, edit the same task, sync, read the conflict log) |
| Interactive API docs | open http://localhost:4000/api/docs (register a client, click Authorize, paste the key) |
| Full demo in the terminal | `scripts/demo.sh` (bash + curl + node): two devices, offline edits, conflict, convergence |
| Postman | import `postman/SyncGuard.postman_collection.json`, then Run collection (34 requests, all with tests) |
| cURL examples with sample data | [docs/API_EXAMPLES.md](docs/API_EXAMPLES.md) |

## Checks

```bash
cd backend
npm run verify       # typecheck + tests (needs the test database) + build
```

CI runs the same steps plus `npm audit --omit=dev --audit-level=high` on every pull request.

## Documentation

- [docs/PLAN.md](docs/PLAN.md) - audit of the starting repository, design decisions, roadmap, team split
- [docs/API_CONTRACT.md](docs/API_CONTRACT.md) - frozen API v1
- [docs/API_EXAMPLES.md](docs/API_EXAMPLES.md) - cURL examples with sample data
- [docs/CONFLICT_RESOLUTION.md](docs/CONFLICT_RESOLUTION.md) - conflict rules and 10 worked examples
- [docs/PRESENTATION.md](docs/PRESENTATION.md) - 5-minute demo script and answers to likely judge questions
- [docs/TESTING.md](docs/TESTING.md) - test scenario catalogue mapped to the six requirements
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) - deploy on Neon + Render; early trial notes in [docs/DEPLOYMENT_SPIKE.md](docs/DEPLOYMENT_SPIKE.md)
- [docs/DATABASE.md](docs/DATABASE.md) - schema and concurrency mechanisms

## Team rules (short)

- Never commit to `main`; work on a feature branch and open a PR.
- Stay inside the folders you own (PLAN.md section 7).
- Schema changes go in a new migration, agreed with the team first.
- Never commit `.env` or credentials.
