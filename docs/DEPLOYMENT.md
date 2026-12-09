# Deployment

Target: **Neon** (free Postgres) + **Render** (free Docker web service). Both have free tiers with
no card. Total setup: about 15 minutes.

```
Judge / Postman / frontend --HTTPS--> Render (Docker: migrations, then API) --TLS--> Neon Postgres
```

## 1. Database on Neon

1. Sign up at https://neon.tech, create a project (region close to the Render region, e.g. AWS Frankfurt or Singapore).
2. Dashboard -> **Connection Details**: choose the **direct** connection (not "Pooled"), copy the
   connection string. It looks like
   `postgresql://<user>:<password>@ep-xxxx.<region>.aws.neon.tech/neondb?sslmode=require`.
   Direct, because the engine uses transaction-scoped advisory locks and migrations.
3. Keep it secret: it goes only into Render's environment, never into the repo.

## 2. API on Render

1. Sign up at https://render.com with GitHub and allow access to `Qadees-Asghar/hackathon`.
2. **New -> Blueprint**, pick the repo. Render reads `render.yaml` and proposes `syncguard-api`.
3. When asked for `DATABASE_URL`, paste the Neon string. Apply.
4. First deploy: Render builds `backend/Dockerfile`; the container runs migrations, then starts.
   Watch the logs for `Database connected` and `SyncGuard listening`.
5. The service URL is `https://syncguard-api-xxxx.onrender.com`.

Every merge to `main` redeploys automatically. Pull requests do not deploy.

## 3. Check it

```bash
API=https://syncguard-api-xxxx.onrender.com/api
curl -s $API/health                 # {"success":true,"data":{"status":"ok","db":"ok",...}}
scripts/demo.sh "$API"             # full two-device scenario against the live server
```

Opening the bare service URL redirects to the Swagger UI. In Postman, set the collection variable
`baseUrl` to `$API` and run the collection.

## Environment variables

| Variable | Value on Render | Notes |
|---|---|---|
| `DATABASE_URL` | Neon direct connection string | secret, dashboard only |
| `DB_SSL` | `true` | verified TLS; `no-verify` only for self-signed certs |
| `TRUST_PROXY` | `1` | Render's load balancer; correct client IPs for rate limiting |
| `NODE_ENV` | `production` | hides internal error messages |
| `PORT` | set by Render | the app reads it |
| `CORS_ORIGIN` | `http://localhost:5173` plus the frontend URL | comma-separated |
| `ADMIN_TOKEN` | unset for the demo | set it to require `X-Admin-Token` on `POST /api/clients` |
| `RATE_LIMIT_MAX` | `300` per minute per IP | |

## Free-tier behaviour

- Render free services sleep after 15 minutes without traffic; the first request then takes up to a
  minute. Before a demo, open `/api/health` once to wake it.
- Neon free projects suspend compute when idle and resume on the first query (a second or two).

## Rehearsal without the cloud

The same image runs locally against the docker-compose database:

```bash
cd backend
docker build -t syncguard-api .
docker run --rm -p 4100:4000 -e DB_HOST=host.docker.internal -e DB_PORT=5432 \
  -e DB_NAME=syncguard -e TRUST_PROXY=1 syncguard-api
curl -s http://localhost:4100/api/health
```

## Rollback

Render dashboard -> the service -> **Events** -> pick the last good deploy -> **Rollback**. Migrations
are additive; there is only the initial one so far.
