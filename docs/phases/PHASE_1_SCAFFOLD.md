# Phase 1 - Skeleton, schema, frozen contract

Date: 2026-12-09. PR: [#2](https://github.com/Qadees-Asghar/hackathon/pull/2) (merged, CI green).

## Goal

A running backend, the final database schema, and an API contract the whole team can build against.

## Delivered

- Express + TypeScript + TypeORM backend, `GET /api/health`.
- Schema v1 migration: `clients`, `records`, `record_versions`, `operations`, `conflicts`,
  sequence `record_change_seq`.
- Frozen API contract: [../API_CONTRACT.md](../API_CONTRACT.md). Schema doc: [../DATABASE.md](../DATABASE.md).
- docker-compose Postgres (dev `syncguard` + test `syncguard_test`), Dockerfile, CI workflow.

## Files

| Area | Path |
|---|---|
| Config, env validation | `backend/src/config/` |
| Errors, response envelope | `backend/src/common/`, `backend/src/middlewares/error-handler.ts` |
| Entities | `backend/src/entities/` |
| Migration | `backend/src/migrations/1765300000000-InitialSchema.ts` |
| CI | `.github/workflows/ci.yml` |

## Verification

- `npm run verify` (typecheck, 7 tests, build) passed locally; CI passed on the PR.
- Server started against a fresh database; health returned ok.

## Decisions

- Zod upgraded 3 -> 4 to clear a high-severity advisory.
- Postgres 17 image locally and in CI (works with the 16+ requirement).
- `.gitattributes` forces LF line endings for mixed Windows/Mac teams.

## Known limitations

- 3 moderate `npm audit` advisories via TypeORM's `glob`; fixing needs TypeORM 1.x. Not blocking (CI gate is `high`).

## Handoff

- Port 5432 busy on your machine? `SYNCGUARD_DB_PORT=5433 docker compose up -d` and `DB_PORT=5433` in `backend/.env`.
- Schema changes: new migration only, agreed with the team.
