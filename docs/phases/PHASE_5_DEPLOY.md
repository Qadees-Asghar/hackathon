# Phase 5 - Deployment readiness

Date: 2026-12-09. Branch: `feat/phase5-deploy`.

## Goal

A live URL for judges: Neon Postgres + Render Docker service, set up from the repo in about 15 minutes.

## Delivered

- `render.yaml`: Render blueprint (Docker, free plan, health check, env vars; DATABASE_URL entered as a secret).
- `docs/DEPLOYMENT.md`: Neon + Render steps, env var table, free-tier behaviour, local rehearsal, rollback.
- Production fixes in the app:
  - `TRUST_PROXY`: correct client IPs behind Render's load balancer (rate limiting was per-proxy before).
  - `DB_SSL`: `true` now verifies the certificate (Neon has valid certs); `no-verify` for self-signed.
  - `/` redirects to the Swagger UI, so the bare service URL is useful.
- Dockerfile: runs as the non-root `node` user, HEALTHCHECK, telemetry postinstall disabled
  (`SCARF_ANALYTICS=false`), migrations run via the local TypeORM CLI (no `npx` lookup).

## Verification

- `npm run verify`: all tests pass incl. 2 new deployment tests (redirect, health); audit passes.
- Docker image build + run against an empty database: pending at PR time (slow network); see PR comments.

## Known limitations

- Render free tier sleeps after 15 minutes idle; first request takes up to a minute. Wake it before the demo.
- Accounts on Neon and Render must be created by a team member; nothing is deployed yet.

## Handoff

- Follow `docs/DEPLOYMENT.md` (about 15 minutes). Put the live URL in the README status table.
- After deploying: `scripts/demo.sh https://<service>.onrender.com/api` and run the Postman collection with `baseUrl` set to it.
