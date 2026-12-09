# Deployment spike (Hozaifa)

> Findings from the early hello-world deployment trial in `deploy-spike/`. The current deployment
> guide is [DEPLOYMENT.md](DEPLOYMENT.md). How the findings were handled in the real backend:
> **P1** TypeORM attaches its own pool `error` handler, so a dropped idle connection does not crash the
> process; **P2** the Docker build stage installs dev dependencies; **P5** the engine uses only
> transaction-scoped locks and DEPLOYMENT.md asks for Neon's direct connection string; **P3/P4/P6**
> are in DEPLOYMENT.md under free-tier behaviour.

Status: SPIKE. The goal is to prove the pipeline (GitHub -> host -> Neon Postgres) before the real
backend exists. The spike app is in `deploy-spike/`. It is throwaway code and is not part of
`backend/`.

## 1. Verification status

| Step | Status |
|---|---|
| Spike app builds (`npm run build`) | Done locally, Node 24, TypeScript 7 |
| `GET /health` returns `{"status":"ok","db":"ok"}` against PostgreSQL 16 (Docker) | Done locally |
| `GET /health` returns 503 `{"status":"error","db":"unreachable"}` when the DB is stopped, and recovers when it restarts | Done locally |
| App exits with an error if `DATABASE_URL` is missing | Done locally |
| Neon project created and connected | NOT DONE. Needs a team Neon account |
| Deployed on Render | NOT DONE. Needs a team Render account |
| Live `/health` URL | NOT AVAILABLE YET |

Fill in the last three rows after the deploy is done, and add the live URL to section 6.

## 2. Architecture

```
GitHub repo (branch) --auto deploy--> Render web service (Node) --TLS--> Neon Postgres (pooled endpoint)
```

## 3. Environment variables

Names only. Values live in the host dashboard and in your local `.env`, never in the repo.

| Name | Required | Used by | Notes |
|---|---|---|---|
| `DATABASE_URL` | Yes | Spike app, later the backend | Neon connection string. Use the pooled one (hostname contains `-pooler`). Must include `sslmode=require` |
| `PORT` | Set by host | Spike app | Render and Railway inject it. Defaults to 3000 locally |

The real backend will add more variables (for example the default conflict strategy). Those will be
listed here once the backend env schema exists. They are TBD for now.

A template with placeholders is in `deploy-spike/.env.example`.

## 4. Step by step

### 4.1 Run locally

```bash
cd deploy-spike
npm ci
cp .env.example .env        # then edit DATABASE_URL; .env is git-ignored
npm run build
set -a; . ./.env; set +a    # the spike does not load .env by itself
npm start
curl http://localhost:3000/health
```

To test without Neon, start a disposable local Postgres:

```bash
docker run -d --rm --name spike-pg -e POSTGRES_PASSWORD=<local-password> -p 55432:5432 postgres:16-alpine
# DATABASE_URL=postgresql://postgres:<local-password>@localhost:55432/postgres
```

### 4.2 Create the Neon database

1. Sign in at https://neon.com and create a project (free plan). Pick the region closest to the
   Render region you will use, so the API and the database are near each other.
2. In the project, click **Connect**. Keep **Connection pooling** on. The hostname then has a
   `-pooler` suffix.
3. Copy the connection string. It already contains `sslmode=require`. Do not paste it into any
   file that is tracked by git.

### 4.3 Deploy on Render

1. Sign in at https://render.com with GitHub and give it access to `Qadees-Asghar/hackathon`.
2. **New > Web Service**, select the repo.
3. Settings:

| Setting | Value |
|---|---|
| Branch | The branch to deploy (spike: `docs/hozaifa-testing`; later `main`) |
| Root Directory | `deploy-spike` |
| Runtime | Node |
| Build Command | `npm ci --include=dev && npm run build` |
| Start Command | `npm start` |
| Instance Type | Free |
| Health Check Path | `/health` |

4. Under **Environment**, add `DATABASE_URL` with the Neon string. Do not set `PORT`; Render
   provides it.
5. Create the service, wait for the build, then open `https://<service-name>.onrender.com/health`.

### 4.4 Railway (alternative, not tried)

Railway works the same way: new project from the GitHub repo, set the root directory to
`deploy-spike`, use the same build and start commands, and add `DATABASE_URL` as a variable.
Railway also injects `PORT`. This path has not been tried.

## 5. Problems and notes

| # | Finding | Status / action |
|---|---|---|
| P1 | The first version of the spike crashed when the database connection dropped. The `pg` pool emits an `error` event for idle clients, and with no listener Node treats it as an unhandled error and exits. Neon scale-to-zero and DB restarts both trigger it | Found and fixed locally: `pool.on("error", ...)` in `deploy-spike/src/server.ts`. **The real backend needs the same handling.** TypeORM manages its own pool, so check how it surfaces this (TBD) |
| P2 | The build needs TypeScript, which is a devDependency. If `NODE_ENV=production` is set at build time, `npm ci` skips devDependencies and `tsc` is missing | The build command uses `npm ci --include=dev` |
| P3 | Render free web services spin down after 15 minutes without traffic, and the first request afterwards waits for a cold start ([Render docs](https://render.com/docs/your-first-deploy)) | Before the demo, open `/health` a minute ahead to wake the service. Keep the local Docker setup as a fallback |
| P4 | Neon free computes scale to zero after 5 minutes idle. The setting cannot be changed on the free plan, and the first connection afterwards adds a short cold start ([Neon guide](https://neon.com/guides/building-resilient-applications-with-postgres)) | Covered by P1. `connectionTimeoutMillis` is 5 s in the spike |
| P5 | Neon's pooled endpoint goes through PgBouncer in transaction mode ([Neon FAQ](https://neon.com/faqs/enable-disable-connection-pooling-neon)). Session-level state does not survive between transactions | Relevant to PLAN D4/D5: `pg_advisory_xact_lock` and `SELECT ... FOR UPDATE` are transaction-scoped and should be fine. Session-level `pg_advisory_lock` must not be used. Migrations should use the direct (non-pooler) connection string. Not tested yet |
| P6 | Any uptime pinger that hits `/health` runs `SELECT 1` and keeps the Neon compute awake, using free compute hours | Do not add an always-on pinger. Wake things up manually before the demo |
| P7 | The spike does not load `.env` by itself (no `dotenv` dependency) | Intentional for the spike. Locally, export the variables as in 4.1 |

Content from Render and Neon documentation was rephrased for compliance with licensing restrictions.

## 6. Live URL

TBD. Add `https://<service-name>.onrender.com/health` here after the Render deploy, with the date
it was checked.

## 7. Open questions

| # | Question |
|---|---|
| Q1 | Which accounts own the Neon project and the Render service (a shared team account or one member's)? Who else needs access? |
| Q2 | Will the real backend deploy from `main` only, or should Render preview deploys be enabled for PRs? |
| Q3 | Does the real backend run migrations at start-up or as a separate step? If at start-up, it needs the direct Neon connection string as a second variable (name TBD). |
| Q4 | Will the demo UI (Vite) be deployed too, for example as a Render static site? It would need the API base URL as a build-time variable. |
| Q5 | Should the deploy include a Dockerfile (PLAN section 1.5 copies one from the fork) instead of Render's native Node build? |
