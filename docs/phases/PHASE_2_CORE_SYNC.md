# Phase 2 - Clients, records, push/pull, conflict detection

Date: 2026-12-09. PR: [#3](https://github.com/Qadees-Asghar/hackathon/pull/3) (merged, CI green).

## Goal

Requirements 1 (client updates), 2 (version tracking and client sync state), 5 (sync API), and the
detection half of 3.

## Delivered

| Endpoint | Purpose |
|---|---|
| `POST /api/clients`, `GET /api/clients/me` | Register a device (API key shown once); its sync state |
| `GET /api/records`, `GET /api/records/:id` | Read current records |
| `POST/PUT/DELETE /api/records[/:id]` | Single operations, `Idempotency-Key` header |
| `POST /api/sync/push` | Ordered batch of offline operations, per-op outcome |
| `GET /api/sync/pull` | Changes since the client's last sync point, paged, stored per client |

## How the engine works (`backend/src/modules/sync/sync.service.ts`)

Per operation, one transaction:

1. `pg_advisory_xact_lock` - serialises writers, so `change_seq` commits in order (pull never skips)
   and duplicate detection has no race.
2. Same `(client, operationId)` seen before -> return the stored response as `duplicate`.
3. `SELECT ... FOR UPDATE` the record, compare `baseVersion`:
   equal -> apply; lower -> conflict engine; higher -> `invalid VERSION_AHEAD`.
4. Write record, `record_versions` snapshot, `operations` audit row, and `conflicts` row together.

The conflict engine is `backend/src/modules/conflict/resolve.ts`, a pure function. In Phase 2 it
resolves everything as REJECT.

## Verification

- 51 integration tests against real Postgres, all passing locally and in CI.
- Real parallel requests: 20 stale updates on one base (1 applied, 19 rejected and recorded);
  10-way retry storm (applied once); 30 parallel creates with a concurrent puller (all seen).
- Mutation check: removing the advisory lock makes the retry-storm test fail. The "never skips"
  test is timing-dependent and did not catch it alone.

## Decisions

- Update is a patch (only changed fields). Delete is a tombstone; repeat delete is a no-op.
- Create on an existing id goes through the conflict path with base 0.
- Collection-filtered pull does not move the stored cursor (contract v1.1).
- Clients/records modules (planned for Dev 2) were built here because nobody had started them.

## Known limitations

- Global write lock = writes are serialised. Fine at hackathon scale; documented trade-off.
- Duplicate submissions are not logged as a second audit row (unique key); the original row stands.

## Handoff

- Phase 3 only changes `resolve.ts` (plus new read endpoints); the response shape is fixed.
- Frontend (Dev 1) and Postman/tests (Huzefa) can use every endpoint marked Implemented in the contract.
- Test helpers: `backend/tests/helpers/api.ts` (`registerClient`, `push`, `pull`, `createTask`).
