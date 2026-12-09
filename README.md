# SyncGuard

Real-time data synchronization engine - Cloud Forge AI Hackathon '26 (UET Lahore).

Several clients (devices or services) create, update and delete records, sometimes while offline.
SyncGuard versions every record, detects when a client submits a change based on an outdated
version, resolves the conflict with a documented strategy, lets clients pull everything that changed
since their last sync, and keeps a full audit history of updates and conflict outcomes.

## Status

| Phase | Scope | State |
|---|---|---|
| 0 | Audit and plan | Done - [docs/PLAN.md](docs/PLAN.md) |
| 1 | Backend skeleton, schema, frozen API contract | Done |
| 2 | Clients + API keys, records CRUD, push/pull, change feed, conflict detection | Done |
| 3 | Resolution strategies (field merge, priority), audit and history endpoints | Done |
| 4 | Swagger UI, Postman collection, cURL examples, demo script | Done |
| 5 | Deployment readiness (Render + Neon), see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Done, not deployed yet |
| 6-7 | Demo UI (frontend/), final polish | In progress |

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
- [docs/CONFLICT_RESOLUTION.md](docs/CONFLICT_RESOLUTION.md) - conflict detection and resolution rules
- [docs/DATABASE.md](docs/DATABASE.md) - schema and concurrency mechanisms

## Team rules (short)

- Never commit to `main`; work on a feature branch and open a PR.
- Stay inside the folders you own (PLAN.md section 7).
- Schema changes go in a new migration, agreed with the team first.
- Never commit `.env` or credentials.

## Credits

Backend skeleton (error handling, validation middleware, data source, Dockerfile, CI layout) adapted
from [vc-vishva/collab-doc-editor](https://github.com/vc-vishva/collab-doc-editor).
