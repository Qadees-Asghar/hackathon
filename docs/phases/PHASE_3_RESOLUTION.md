# Phase 3 - Conflict resolution, audit and history

Date: 2026-12-09. Branch: `feat/phase3-resolution`. PR: see [README](README.md).

## Goal

Finish requirements 3 (resolve conflicts), 4 (a clear strategy, plus a second one) and 6 (audit
history of updates and conflict outcomes). After this phase all six SyncGuard requirements are met.

## Delivered

- **Conflict engine** (`backend/src/modules/conflict/resolve.ts`): three-way field merge with
  FIELD_MERGE_LWW (default), FIELD_PRIORITY and REJECT; delete-wins rules. Pure function.
- **Per-field priority**: `serverSidePriorities()` in `sync.service.ts` walks the versions after
  the base to find who last wrote each field, so priority protects a field, not just the record.
- **Endpoints**: `GET /api/records/:id/history`, `GET /api/audit`, `GET /api/conflicts`
  (`backend/src/modules/audit/`).
- **Docs**: [../CONFLICT_RESOLUTION.md](../CONFLICT_RESOLUTION.md) (rules, worked example);
  contract v1.2.

## Verification

- 85 tests (23 unit, 62 integration) against real Postgres, all passing; typecheck, build and
  `npm audit --audit-level=high` pass.
- The demo flow from the contract runs end to end as a test (`resolution.test.ts`).
- 10 parallel stale edits to different fields: 1 applied, 9 merged, all 10 values present, v11.
- Mutation check: replacing per-field priority with "last writer only" makes the
  "judges each field by whoever wrote it" test fail.

## Decisions

- Collisions under LWW go to the later arrival at the server, never device timestamps.
- If the resolved data equals the server's, no new version is written (no empty versions).
- Delete always wins under merge strategies; the losing edit is never discarded (conflict row).
- Phase 2 tests that check REJECT behaviour now request `REJECT` explicitly.
- Audit and conflicts are visible to every authenticated client (all records are shared).

## Known limitations

- Merge is per top-level field; values are scalars by design, so no nested merging.
- Fixed during this phase: a client that resends a whole record (unchanged fields still at the base
  value) no longer overwrites newer server values; unchanged fields are recognised against the base.
- `GET /api/audit` pages backwards with `before` (timestamp); ties within one millisecond are
  ordered by id.

## Handoff

- **All six requirements are implemented.** Remaining work is presentation and extras (Phase 4+):
  Postman collection and cURL examples in the README (Huzefa), Swagger, a small demo UI (Dev 1),
  deployment, architecture diagram.
- Huzefa: add your examples to `docs/CONFLICT_RESOLUTION.md` (it now exists; rebase first).
  Every example there can be checked against `tests/integration/resolution.test.ts`.
- Demo script: the contract's section 3 is exactly the `demo flow` test; run it live with cURL.
- Gotcha: the default strategy is `FIELD_MERGE_LWW` (env `DEFAULT_STRATEGY`); pass `strategy`
  per push or per operation to demonstrate the others.
