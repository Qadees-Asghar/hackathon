# Phase 0 - Audit and plan

Date: 2026-12-09. Commit: `af20887` (merged via PR #2).

## Goal

Decide whether the forked `collab-doc-editor` repo is a sound base for SyncGuard, and plan the build.

## Delivered

- Full audit of the fork against the six SyncGuard requirements, with file:line evidence.
- Recommendation **B (reuse selected components only)**, approved by Qadees.
- Architecture, schema draft, API draft, conflict strategy options, test plan, risks, team split.
- Huzefa assigned the first parallel stream (GitHub issue #1).

Full document: [../PLAN.md](../PLAN.md).

## Verification

Fork backend installed, typechecked and its 9 unit tests run (all passed). Bugs were confirmed by
reading source, not by README claims.

## Key findings that shaped the build

- Fork's LWW compared a device clock with the DB clock (unsafe) - we use server arrival order.
- Fork's change feed was per document - we use one global sequence.
- Fork's REST update had a check-then-act race - every write now goes through one locked transaction.
- No per-client sync state existed - `clients.last_pull_cursor` added.

## Decisions

- Build in `Qadees-Asghar/hackathon`, copy only the backend skeleton (credited in README).
- License: upstream has no LICENSE file; team decided to reuse with credit.
- Default strategy FIELD_MERGE_LWW, second FIELD_PRIORITY, optional REJECT.

## Handoff

Phase 1 freezes schema and contract; everything else waits on that.
