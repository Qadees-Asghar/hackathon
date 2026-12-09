# Phase 6 - Submission polish

Date: 2026-12-09. Branch: `feat/phase6-submission`.

## Delivered

- README: requirement-by-requirement map (how, code, test that proves it), architecture diagram
  (mermaid), nice-to-haves list, updated status.

## Verification

- Every path and test file named in the map exists on `main`; counts match the suite (90 tests, 21 unit).
- Docker rehearsal (Phase 5 image, closes that open item): on an empty database the container ran
  migrations, served `/api/health` 200, passed its HEALTHCHECK, redirected `/` to the docs, runs as
  `node` (not root), and `scripts/demo.sh` passed end to end against it.
- Corrected an earlier miscount: the unit suite has 21 tests, not 23 (Phase 3 doc fixed).

## Handoff: before submitting

1. Deploy (docs/DEPLOYMENT.md, about 15 minutes) and put the live URL in the README "Live demo" line.
2. Run the Postman collection once against the live URL.
3. Merge Hozaifa's frontend PR only when both CI checks are green.
4. Demo script for the presentation: `scripts/demo.sh <url>/api`, then show `/api/docs`,
   `GET /conflicts` and `GET /records/:id/history`.
5. Submit the repo URL: https://github.com/Qadees-Asghar/hackathon
